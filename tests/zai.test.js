import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdapters } from '../server/providers/index.js';
import { Transport } from '../server/transport.js';
import { completion, fixture, request, setupToken, clientKey, sse } from './helpers.js';

const domestic = 'https://open.bigmodel.cn/api/paas/v4';
const domesticCoding = 'https://open.bigmodel.cn/api/coding/paas/v4';
const coding = 'https://api.z.ai/api/coding/paas/v4';
const upstreamKey = 'fixture-zai-upstream-key';

test('智谱 / Z.ai 渠道发布官方入口，管理接口保留但不回显 API Key', async t => {
  const { app, store } = fixture(t);
  const setup = await request(app, '/api/setup', { method: 'POST', body: { password: 'fixture-password', setupToken } });
  assert.equal(setup.statusCode, 200);
  const headers = { cookie: setup.headers['set-cookie'].split(';')[0] };
  const bootstrap = await request(app, '/api/bootstrap', { headers });
  const type = bootstrap.json.types.find(type => type.type === 'zai');
  assert.ok(type);
  assert.equal(type.defaults.baseUrl, domestic);
  assert.deepEqual(type.baseUrlOptions.map(option => option.value), [
    domestic, domesticCoding, 'https://api.z.ai/api/paas/v4', coding,
  ]);
  const create = body => request(app, '/api/providers', { method: 'POST', headers, body: { type: 'zai', ...body } });
  assert.equal((await create({ enabled: true })).statusCode, 400);
  assert.equal((await create({ apiKey: 'invalid key' })).statusCode, 400);
  assert.equal((await create({ baseUrl: 'https://other.example/v4', apiKey: upstreamKey })).statusCode, 400);
  const created = await create({ apiKey: upstreamKey });
  assert.equal(created.statusCode, 201);
  const { id, slug, apiKeySet } = created.json;
  assert.equal(slug, 'zai');
  assert.equal(apiKeySet, true);
  assert.ok(!created.text.includes(upstreamKey));
  const patch = body => request(app, `/api/providers/${id}`, { method: 'PATCH', headers, body });
  const updated = await patch({ apiKey: '', enabled: true });
  assert.equal(updated.statusCode, 200);
  assert.equal(store.provider(id).apiKey, upstreamKey);
  assert.equal((await patch({ baseUrl: domesticCoding, apiKey: '' })).statusCode, 200);
  assert.equal((await patch({ baseUrl: coding, apiKey: '' })).statusCode, 400);
  const moved = await patch({ baseUrl: coding, apiKey: 'fixture-international-key' });
  assert.equal(moved.statusCode, 200);
  assert.ok(!moved.text.includes('fixture-international-key'));
  assert.ok(!(await request(app, '/api/bootstrap', { headers })).text.includes('fixture-international-key'));
});

test('智谱 / Z.ai 转发模型映射、非流式和流式，沿用客户端授权', async t => {
  const adapters = {}, calls = [];
  const { app, store } = fixture(t, adapters);
  const transport = new Transport(async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, options, body });
    if (!body.stream) return completion();
    return sse([
      'data: {"model":"glm-5.2","choices":[{"index":0,"delta":{"content":"OK"},"finish_reason":null}]}\n\n',
      'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":2,"completion_tokens":1,"total_tokens":3}}\n\n',
      'data: [DONE]\n\n',
    ]);
  });
  t.after(() => transport.close());
  Object.assign(adapters, createAdapters(transport, store));
  const saved = store.putProvider({ type: 'zai', enabled: true, apiKey: upstreamKey, baseUrl: coding, models: [{ id: 'glm', upstream: 'glm-5.2' }] });
  const headers = clientKey(store, saved.id).headers;
  const models = await request(app, '/p/zai/v1/models', { headers });
  assert.deepEqual(models.json.data.map(m => m.id), ['glm']);
  const body = { model: 'glm', messages: [{ role: 'user', content: 'test' }], max_completion_tokens: 32 };
  const route = '/p/zai/v1/chat/completions';
  assert.equal((await request(app, route, { method: 'POST', headers: { authorization: `Bearer ${upstreamKey}` }, body })).statusCode, 401);
  const result = await request(app, route, { method: 'POST', headers, body });
  assert.equal(result.statusCode, 200);
  assert.equal(result.json.choices[0].message.content, '你好');
  const stream = await request(app, '/v1/chat/completions', { method: 'POST', headers, body: { ...body, stream: true, max_tokens: 16 } });
  assert.equal(stream.statusCode, 200);
  assert.match(stream.headers['content-type'], /^text\/event-stream/);
  assert.match(stream.text, /"content":"OK"/);
  assert.match(stream.text, /data: \[DONE\]/);
  assert.equal(calls.length, 2);
  for (const { url, options, body } of calls) {
    assert.equal(url, coding + '/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer ' + upstreamKey);
    assert.equal(options.redirect, 'error');
    assert.equal(body.model, 'glm-5.2');
    assert.equal(body.max_completion_tokens, undefined);
  }
  assert.equal(calls[0].body.max_tokens, 32);
  assert.equal(calls[1].body.max_tokens, 16);
  await assert.rejects(adapters.zai.chat({ ...store.provider(saved.id), baseUrl: 'https://other.example/v4' }, body, 'glm-5.2', new AbortController().signal), /官方 API 入口/);
  assert.equal(calls.length, 2);
});

test('智谱 / Z.ai 管理员可从保存的入口读取模型列表，不发送对话或修改配置', async t => {
  const adapters = {}, calls = [];
  const { app, store } = fixture(t, adapters);
  let reply = () => Response.json({ data: [{ id: 'glm-5.2' }, { id: 'glm-5.2' }, { id: 'glm-5' }, { id: 'bad value' }, null] });
  const transport = new Transport(async (url, options) => {
    calls.push({ url, options });
    return reply();
  });
  t.after(() => transport.close());
  Object.assign(adapters, createAdapters(transport, store));
  const saved = store.putProvider({ type: 'zai', apiKey: upstreamKey, baseUrl: coding, models: [{ id: 'alias', upstream: 'glm-5.2' }] });
  const route = `/api/providers/${saved.id}/models`;
  assert.equal((await request(app, route, { method: 'POST' })).statusCode, 401);
  assert.equal(calls.length, 0);
  const setup = await request(app, '/api/setup', { method: 'POST', body: { password: 'fixture-catalog-password', setupToken } });
  assert.equal(setup.statusCode, 200);
  const headers = { cookie: setup.headers['set-cookie'].split(';')[0] };
  const getModels = (path = route) => request(app, path, { method: 'POST', headers });
  const result = await getModels();
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.json, { models: ['glm-5.2', 'glm-5'] });
  assert.deepEqual(store.provider(saved.id).models, [{ id: 'alias', upstream: 'glm-5.2' }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, coding + '/models');
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer ' + upstreamKey);
  assert.equal(calls[0].options.body, undefined);
  assert.equal(calls[0].options.redirect, 'error');
  const draft = store.putProvider({ type: 'zai' });
  assert.equal((await getModels(`/api/providers/${draft.id}/models`)).statusCode, 400);
  assert.equal(calls.length, 1);

  reply = () => new Response(upstreamKey, { status: 404 });
  const missing = await getModels();
  assert.equal(missing.statusCode, 422);
  assert.equal(missing.json.error.type, 'model_discovery_unsupported');
  assert.match(missing.json.error.message, /手动添加/);
  assert.ok(!missing.text.includes(upstreamKey));
  reply = () => new Response(upstreamKey, { status: 401 });
  const authFailure = await getModels();
  assert.equal(authFailure.statusCode, 502);
  assert.match(authFailure.json.error.message, /核对入口和 API Key/);
  assert.ok(!authFailure.text.includes(upstreamKey));
  reply = () => new Response('not a catalog');
  assert.equal((await getModels()).statusCode, 502);
  reply = () => new Response(' '.repeat(1024 * 1024 + 1));
  assert.match((await getModels()).json.error.message, /模型列表过大/);
  reply = () => Response.json({ data: [] });
  assert.deepEqual((await getModels()).json, { models: [] });
});

test('国内 Coding Plan 只列出上游目录中的官方套餐模型，不影响其他入口或手工映射', async t => {
  const { store } = fixture(t);
  const broadCatalog = ['glm-4.5', 'glm-4.5-air', 'glm-4.6', 'glm-4.7', 'glm-5', 'glm-5-turbo', 'glm-5.1', 'glm-5.2', 'glm-5.3', 'glm-5.3-flash', 'glm-5.3-flashx', 'glm-5.3-flashx-legal', 'glm-5.4'];
  let returned = broadCatalog;
  const transport = new Transport(async () => Response.json({ data: returned.map(id => ({ id })) }));
  t.after(() => transport.close());
  const { zai } = createAdapters(transport, store);
  const saved = store.putProvider({ type: 'zai', apiKey: upstreamKey, baseUrl: domesticCoding });
  const p = store.provider(saved.id);
  assert.deepEqual(p.models, [{ id: 'glm-5.4', upstream: 'glm-5.4' }]);
  assert.deepEqual(await zai.models(p, AbortSignal.timeout(1000)), ['glm-5.4', 'glm-5.3', 'glm-5.3-flash']);
  for (const baseUrl of [domestic, coding]) assert.deepEqual(await zai.models({ ...p, baseUrl }, AbortSignal.timeout(1000)), broadCatalog);
  returned = ['glm-4.5', 'glm-5.3-flash'];
  assert.deepEqual(await zai.models(p, AbortSignal.timeout(1000)), ['glm-5.3-flash']);
  const models = [{ id: 'custom', upstream: 'glm-5.2' }];
  const custom = store.putProvider({ type: 'zai', apiKey: upstreamKey, baseUrl: domesticCoding, models });
  assert.deepEqual(store.provider(custom.id).models, models);
});
