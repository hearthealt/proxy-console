import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkBuddyAdapter } from '../server/providers/workbuddy/adapter.js';
import { OpenRouterAdapter } from '../server/providers/openrouter/adapter.js';
import { consumeSse, createCompletion } from '../server/completion.js';
import { fixture, channel, sse, completion } from './helpers.js';

test('WorkBuddy 补齐客户端请求头、system 消息并强制上游流式', async t => {
  const { store } = fixture(t);
  const saved = channel(store, 'workbuddy', { uin: '123' }), p = structuredClone(store.provider(saved.id));
  let options;
  const adapter = new WorkBuddyAdapter({ request: async (_p, endpoint, opts) => { assert.equal(endpoint, '/v2/chat/completions'); options = opts; return completion(); } }, store);
  await adapter.chat(p, { messages: [{ role: 'user', content: '你好' }], stream: false, max_completion_tokens: 5 }, 'mapped', new AbortController().signal);
  const sent = JSON.parse(options.body);
  assert.equal(sent.stream, true);
  assert.equal(sent.model, 'mapped');
  assert.equal(sent.messages[0].role, 'system');
  assert.equal(sent.max_tokens, 5);
  assert.equal(options.headers['X-User-Id'], 'user-test');
  assert.equal(JSON.parse(Buffer.from(options.headers['X-Userinfo'], 'base64').toString()).uin, '123');
});

test('WorkBuddy 401 自动续期并持久化，只重试一次', async t => {
  const { store } = fixture(t);
  const saved = channel(store, 'workbuddy', { refreshToken: 'old-refresh' }), p = structuredClone(store.provider(saved.id));
  let calls = 0, refreshed = 0;
  const transport = { request: async (provider, endpoint) => {
    if (endpoint.includes('refresh')) { refreshed++; return new Response(JSON.stringify({ data: { accessToken: 'new-access', refreshToken: 'new-refresh', expiresIn: 3600 } })); }
    calls++;
    return provider.accessToken === 'new-access' ? completion() : new Response('', { status: 401 });
  } };
  const adapter = new WorkBuddyAdapter(transport, store);
  const result = await adapter.chat(p, { messages: [{ role: 'user', content: 'x' }] }, 'mapped', new AbortController().signal);
  assert.equal(result.response.status, 200);
  assert.equal(refreshed, 1);
  assert.equal(calls, 2);
  assert.equal(store.provider(p.id).refreshToken, 'new-refresh');
});

test('WorkBuddy 并发请求共用同一次续期', async t => {
  const { store } = fixture(t);
  const saved = channel(store, 'workbuddy', { refreshToken: 'refresh' }), p = structuredClone(store.provider(saved.id));
  let refreshed = 0;
  const adapter = new WorkBuddyAdapter({ request: async () => { refreshed++; await new Promise(resolve => setTimeout(resolve, 5)); return new Response(JSON.stringify({ data: { accessToken: 'new' } })); } }, store);
  await Promise.all([adapter.refresh(p), adapter.refresh(p), adapter.refresh(p)]);
  assert.equal(refreshed, 1);
});

test('OpenRouter 自动模型在失败后切换，指定模型不切换', async t => {
  const { store } = fixture(t);
  const saved = channel(store, 'openrouter', { fetchFreeModels: false, freeModels: ['first', 'second'] }), p = store.provider(saved.id);
  const seen = [];
  const adapter = new OpenRouterAdapter({ request: async (_p, _endpoint, options) => {
    const body = JSON.parse(options.body); seen.push(body.model);
    return body.model === 'first' ? new Response('', { status: 503 }) : completion();
  } });
  const result = await adapter.chat(p, { messages: [] }, 'openrouter/auto', new AbortController().signal);
  assert.equal(result.response.status, 200);
  assert.deepEqual(seen, ['first', 'second']);
  seen.length = 0;
  assert.equal((await adapter.chat(p, {}, 'first', new AbortController().signal)).response.status, 503);
  assert.deepEqual(seen, ['first']);
});

test('OpenRouter 模型目录只选免费模型并缓存', async t => {
  const { store } = fixture(t);
  const saved = channel(store), p = store.provider(saved.id);
  let called = 0;
  const adapter = new OpenRouterAdapter({ request: async () => { called++; return new Response(JSON.stringify({ data: [
    { id: 'free:free' }, { id: 'zero', pricing: { prompt: '0', completion: '0' } }, { id: 'paid', pricing: { prompt: '0.1', completion: '0.2' } }, { id: 'missing' },
  ] })); } });
  assert.deepEqual(await adapter.models(p, new AbortController().signal), ['openrouter/free', 'free:free', 'zero']);
  await adapter.models(p, new AbortController().signal);
  assert.equal(called, 1);
});

test('SSE 聚合保留跨字节中文、推理和工具调用碎片', async () => {
  const events = [
    { choices: [{ index: 0, delta: { reasoning_content: '推理', content: '你好', tool_calls: [{ index: 0, id: 'call-1', function: { name: 'weather', arguments: '{"city":' } }] } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"上海"}' } }] }, finish_reason: 'tool_calls' }], usage: { total_tokens: 12 } },
  ];
  const encoded = new TextEncoder().encode(events.map(e => 'data: ' + JSON.stringify(e) + '\r\n\r\n').join('') + 'data: [DONE]\r\n\r\n');
  const chunks = Array.from(encoded, (_, i) => encoded.slice(i, i + 1));
  const result = createCompletion('m');
  await consumeSse(sse(chunks).body, event => result.accept(event));
  const json = result.result();
  assert.equal(json.choices[0].message.content, '你好');
  assert.equal(json.choices[0].message.reasoning_content, '推理');
  assert.equal(json.choices[0].message.tool_calls[0].function.arguments, '{"city":"上海"}');
  assert.equal(json.usage.total_tokens, 12);
});
