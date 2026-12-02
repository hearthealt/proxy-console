import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, request, channel, clientKey, completion, sse, FakeResponse } from './helpers.js';
import { sendJson } from '../server/app.js';

const body = { model: 'openrouter/free', messages: [{ role: 'user', content: '不应写入统计的私密消息' }] };
const adapter = () => ({ openrouter: { chat: async () => ({ response: completion(), model: 'upstream' }) } });

test('统一和渠道接口要求 API Key，管理会话不能代替客户端密钥', async t => {
  const { app, store } = fixture(t, adapter());
  const p = channel(store), key = clientKey(store, p.id);
  assert.equal((await request(app, '/v1/models')).statusCode, 401);
  assert.equal((await request(app, '/v1/models', { headers: key.headers })).json.data.length, 2);
  assert.equal((await request(app, `/p/${p.id}/v1/chat/completions`, { method: 'POST', body, headers: key.headers })).statusCode, 200);
  assert.equal((await request(app, `/p/${p.slug}/v1/chat/completions`, { method: 'POST', body, headers: key.headers })).statusCode, 200);
  assert.equal((await request(app, `/p/${p.slug}/v1/models`, { headers: key.headers })).json.data.length, 2);
  assert.equal((await request(app, '/api/v1/chat/completions', { method: 'POST', body, headers: key.headers })).statusCode, 200);
});

test('短地址保持渠道权限，停用即拒绝访问，改名后新地址生效', async t => {
  let called = 0;
  const { app, store } = fixture(t, { openrouter: { chat: async () => { called++; return { response: completion(), model: 'x' }; } } });
  const a = channel(store), b = channel(store), key = clientKey(store, a.id);
  const invoke = slug => request(app, `/p/${slug}/v1/chat/completions`, { method: 'POST', body, headers: key.headers });
  assert.equal((await invoke(a.slug)).statusCode, 200);
  assert.equal((await invoke(b.slug)).statusCode, 403);
  store.putProvider({ enabled: false }, a.id);
  assert.equal((await invoke(a.slug)).statusCode, 403);
  store.putProvider({ enabled: true, slug: 'or' }, a.id);
  assert.equal((await invoke(a.slug)).statusCode, 403);
  assert.equal((await invoke('or')).statusCode, 200);
  assert.equal((await invoke(a.id)).statusCode, 200);
  assert.equal(called, 3);
});

test('请求、Tokens 和费用被记录，对话和密钥不写入日志', async t => {
  const { app, store, metrics } = fixture(t, adapter());
  const p = channel(store), key = clientKey(store, p.id);
  const result = await request(app, '/v1/chat/completions', { method: 'POST', body, headers: key.headers });
  assert.equal(result.statusCode, 200);
  assert.equal(result.json.choices[0].message.content, '你好');
  const rows = await metrics.read();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].totalTokens, 10);
  assert.equal(rows[0].cost, .0001);
  assert.equal(rows[0].ok, true);
  assert.equal(JSON.stringify(rows).includes(body.messages[0].content), false);
  assert.equal(JSON.stringify(rows).includes(key.secret), false);
  assert.equal(store.state.keys[0].used, 1);
});

test('渠道停用、模型权限和密钥配额阻止请求转发', async t => {
  let called = 0;
  const { app, store } = fixture(t, { openrouter: { chat: async () => { called++; return { response: completion(), model: 'x' }; } } });
  const p = channel(store), key = clientKey(store, p.id, { requestLimit: 1 });
  const invoke = override => request(app, '/v1/chat/completions', { method: 'POST', body: { ...body, ...override }, headers: key.headers });
  assert.equal((await invoke({ model: 'not-configured' })).statusCode, 403);
  assert.equal(called, 0);
  store.putProvider({ enabled: false }, p.id);
  assert.equal((await invoke({})).statusCode, 403);
  store.putProvider({ enabled: true }, p.id);
  assert.equal((await invoke({})).statusCode, 200);
  assert.equal((await invoke({})).statusCode, 429);
  assert.equal(called, 1);
});

test('每分钟限制在上游调用前生效', async t => {
  const { app, store } = fixture(t, adapter());
  const p = channel(store), key = clientKey(store, p.id, { rpm: 1 });
  const invoke = () => request(app, '/v1/chat/completions', { method: 'POST', body, headers: key.headers });
  assert.equal((await invoke()).statusCode, 200);
  assert.equal((await invoke()).statusCode, 429);
});

test('重复模型按优先级路由，渠道地址可明确指定', async t => {
  const seen = [];
  const { app, store } = fixture(t, { openrouter: { chat: async p => { seen.push(p.name); return { response: completion(), model: 'x' }; } } });
  const low = channel(store, 'openrouter', { name: 'low', priority: 20 }), high = channel(store, 'openrouter', { name: 'high', priority: 1 });
  const key = clientKey(store, low.id, { providerIds: [low.id, high.id] });
  await request(app, '/v1/chat/completions', { method: 'POST', body, headers: key.headers });
  await request(app, `/p/${low.id}/v1/chat/completions`, { method: 'POST', body, headers: key.headers });
  assert.deepEqual(seen, ['high', 'low']);
});

test('流式响应原样转发，同时记录末尾 usage', async t => {
  const stream = 'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: '你好' } }] }) + '\n\ndata: ' + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } }) + '\n\ndata: [DONE]\n\n';
  const { app, store, metrics } = fixture(t, { openrouter: { chat: async () => ({ response: sse([stream]), model: 'm' }) } });
  const p = channel(store), key = clientKey(store, p.id);
  const response = await request(app, '/v1/chat/completions', { method: 'POST', body: { ...body, stream: true }, headers: key.headers });
  assert.equal(response.text, stream);
  assert.equal((await metrics.read())[0].totalTokens, 7);
  assert.equal((await metrics.read())[0].ok, true);
});

test('HTTP 200 内的流式业务错误和中断不能算成功', async t => {
  const responses = [sse(['data: {"error":{"message":"private upstream detail"}}\n\n']), sse(['data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'])];
  const { app, store, metrics } = fixture(t, { openrouter: { chat: async () => ({ response: responses.shift(), model: 'm' }) } });
  const p = channel(store), key = clientKey(store, p.id);
  for (let i = 0; i < 2; i++) {
    const response = await request(app, '/v1/chat/completions', { method: 'POST', body, headers: key.headers });
    assert.equal(response.statusCode, 502);
    assert.equal(response.text.includes('private upstream detail'), false);
  }
  assert.ok((await metrics.read()).every(r => !r.ok && r.status === 502));
});

test('客户端收到 DONE 后关闭属于成功，不再等待上游关闭', { timeout: 2000 }, async t => {
  let canceled = false;
  const raw = 'data: ' + JSON.stringify({ id: 'response-1', choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12, prompt_tokens_details: { cached_tokens: 6 } } }) + '\n\ndata: [DONE]\n\n';
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(raw)); }, cancel() { canceled = true; } });
  const { store, metrics, gateway } = fixture(t, { openrouter: { chat: async () => ({ response: new Response(stream, { headers: { 'content-type': 'text/event-stream' } }), model: 'm' }) } });
  const p = channel(store), client = clientKey(store, p.id);
  const response = new FakeResponse();
  const write = response.write.bind(response);
  response.write = chunk => { write(chunk); if (Buffer.from(chunk).toString().includes('[DONE]')) response.destroy(); return false; };
  await gateway.chat({ socket: { remoteAddress: '127.0.0.1' } }, response, { ...body, stream: true, max_tokens: 512 }, gateway.authenticate({ headers: client.headers }), undefined, sendJson);
  const rows = await metrics.read();
  assert.equal(canceled, true);
  assert.equal(rows[0].ok, true);
  assert.equal(rows[0].status, 200);
  assert.equal(rows[0].errorCode, undefined);
  assert.equal(rows[0].cachedTokens, 6);
  assert.equal(rows[0].finishReason, 'stop');
  assert.equal(rows[0].upstreamResponseId, 'response-1');
  assert.equal(rows[0].messageCount, 1);
  assert.equal(rows[0].maxTokens, 512);
});

test('客户端在 DONE 前中断记录 499，并保留已收到的缓存明细', async t => {
  const raw = 'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: 'partial' } }], usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11, prompt_tokens_details: { cached_tokens: 5 } } }) + '\n\n';
  const { store, metrics, gateway } = fixture(t, { openrouter: { chat: async () => ({ response: sse([raw]), model: 'm' }) } });
  const p = channel(store), client = clientKey(store, p.id);
  const response = new FakeResponse(), write = response.write.bind(response);
  response.write = chunk => { write(chunk); response.destroy(); return true; };
  await gateway.chat({ socket: { remoteAddress: '127.0.0.1' } }, response, { ...body, stream: true }, gateway.authenticate({ headers: client.headers }), undefined, sendJson);
  const rows = await metrics.read();
  assert.equal(rows[0].status, 499);
  assert.equal(rows[0].errorCode, 'client_disconnected');
  assert.equal(rows[0].ok, false);
  assert.equal(rows[0].cachedTokens, 5);
});

test('native Responses and Anthropic Messages endpoints translate to the shared chat gateway', async t => {
  const { app, store } = fixture(t, adapter());
  const p = channel(store), key = clientKey(store, p.id);
  const responses = await request(app, '/v1/responses', { method: 'POST', body: { model: 'openrouter/free', instructions: 'Be concise', input: 'hello' }, headers: key.headers });
  assert.equal(responses.statusCode, 200);
  assert.equal(responses.json.object, 'response');
  assert.equal(responses.json.output_text, '你好');
  const messages = await request(app, '/v1/messages', { method: 'POST', body: { model: 'openrouter/free', max_tokens: 32, messages: [{ role: 'user', content: 'hello' }] }, headers: { 'x-api-key': key.secret, 'anthropic-version': '2023-06-01' } });
  assert.equal(messages.statusCode, 200);
  assert.equal(messages.json.type, 'message');
  assert.equal(messages.json.content[0].text, '你好');
  assert.equal(messages.json.usage.input_tokens, 7);
});