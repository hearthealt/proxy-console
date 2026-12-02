import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { setupToken, fixture, request, channel, clientKey, completion, sse, FakeResponse } from './helpers.js';
import { consumeSse } from '../server/completion.js';
import { OpenRouterAdapter } from '../server/providers/openrouter/adapter.js';
import { decryptBackup } from '../server/backups.js';

const body = { model: 'openrouter/free', messages: [{ role: 'user', content: 'private fixture' }] };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
async function admin(app) {
  const response = await request(app, '/api/setup', { method: 'POST', body: { password: 'test-password-123', setupToken } });
  return { cookie: response.headers['set-cookie'].split(';')[0] };
}
function delayedRequest(url, headers, gate, started, value) {
  const req = Readable.from((async function* () { started.resolve(); await gate.promise; yield Buffer.from(JSON.stringify(value)); })());
  Object.assign(req, { url, method: 'POST', headers: { host: 'localhost:8790', 'content-type': 'application/json', ...headers }, socket: { remoteAddress: '127.0.0.1' } });
  return req;
}

test('轮换立即使旧密钥失效，权限、累计计数和配额保持不变', async t => {
  const { store, app, gateway } = fixture(t), p = channel(store), client = clientKey(store, p.id, { dailyRequests: 10 });
  store.database.reserve(store.state.keys[0]);
  const old = gateway.authenticate({ headers: client.headers }), before = store.publicKey(old), headers = await admin(app);
  assert.equal((await request(app, '/api/keys/' + client.key.id + '/rotate', { method: 'POST' })).statusCode, 401);
  const result = await request(app, '/api/keys/' + client.key.id + '/rotate', { method: 'POST', headers });
  assert.equal(result.statusCode, 200); assert.ok(result.json.secret); assert.notEqual(result.json.secret, client.secret);
  assert.equal(result.json.key.used, before.used); assert.deepEqual(result.json.key.usage, JSON.parse(JSON.stringify(before.usage)));
  assert.deepEqual(result.json.key.providerIds, before.providerIds); assert.equal(result.json.key.dailyRequests, 10);
  assert.throws(() => gateway.authenticate({ headers: client.headers }), { status: 401 });
  assert.throws(() => gateway.validateKey(old), { status: 401 });
  assert.equal(gateway.authenticate({ headers: { authorization: 'Bearer ' + result.json.secret } }).id, before.id);
  assert.equal(JSON.stringify(store.state).includes(result.json.secret), false);
});

test('过期密钥可修改名称和停用，不能设置一个新的过去到期时间', t => {
  const { store } = fixture(t), p = channel(store), client = clientKey(store, p.id);
  store.state.keys[0].expiresAt = Date.now() - 10000;
  const expiresAt = store.state.keys[0].expiresAt;
  assert.equal(store.putKey({ name: 'renamed', expiresAt }, client.key.id).key.name, 'renamed');
  assert.equal(store.putKey({ enabled: false, expiresAt }, client.key.id).key.enabled, false);
  assert.throws(() => store.putKey({ expiresAt: expiresAt - 1 }, client.key.id), { status: 400 });
});

test('只含 DONE 或未完成 choice 的流不能成功，自动模型可切换空结果', async t => {
  for (const text of ['data: [DONE]\n\n', 'data: null\n\n', 'data: {"choices":[{"index":0,"delta":{"content":"partial"}}]}\n\ndata: [DONE]\n\n']) {
    await assert.rejects(consumeSse(sse([text]).body, () => {}), { status: 502 });
  }
  const { store } = fixture(t), p = channel(store, 'openrouter', { freeModels: ['first', 'second'], fetchFreeModels: false });
  let calls = 0;
  const adapter = new OpenRouterAdapter({ request: async () => ++calls === 1 ? sse(['data: [DONE]\n\n']) : completion() });
  assert.equal((await adapter.chat(store.provider(p.id), {}, 'openrouter/auto', new AbortController().signal)).response.status, 200);
  assert.equal(calls, 2);
});

test('模型目录并发共享一次请求，单个客户端取消不影响其他调用', async t => {
  const { store } = fixture(t), saved = channel(store), p = store.provider(saved.id), gate = deferred(); let calls = 0;
  const adapter = new OpenRouterAdapter({ request: async () => { calls++; await gate.promise; return new Response(JSON.stringify({ data: [{ id: 'free', pricing: { prompt: '0', completion: '0' } }, { id: 'blank', pricing: { prompt: '', completion: '' } }] })); } });
  const controller = new AbortController();
  const first = adapter.models(p, controller.signal), second = adapter.models(p, new AbortController().signal);
  controller.abort(); await assert.rejects(first); gate.resolve();
  assert.deepEqual(await second, ['openrouter/free', 'free']); assert.equal(calls, 1);
});

test('上传期间撤销的管理会话不能写入配置', async t => {
  const { app, store } = fixture(t), headers = await admin(app), gate = deferred(), started = deferred();
  const req = delayedRequest('/api/providers', headers, gate, started, { type: 'openrouter', name: 'blocked' }), res = new FakeResponse();
  const pending = app(req, res); await started.promise;
  await request(app, '/api/logout', { method: 'POST', headers }); gate.resolve(); await pending;
  assert.equal(res.statusCode, 401); assert.equal(res.json.error.type, 'authentication_required'); assert.equal(store.state.providers.length, 0);
});

test('两个同时上传的检测请求只能有一个进入上游', async t => {
  const upstream = deferred(), entered = deferred(); let calls = 0;
  const { app, store } = fixture(t, { openrouter: { chat: async () => { calls++; entered.resolve(); await upstream.promise; return { response: completion(), model: 'm' }; } } });
  const p = channel(store), headers = await admin(app), gate = deferred(), startedA = deferred(), startedB = deferred();
  const probeBody = { providerId: p.id, models: [p.models[0].id] };
  const a = new FakeResponse(), b = new FakeResponse();
  const tasks = [app(delayedRequest('/api/probes', headers, gate, startedA, probeBody), a), app(delayedRequest('/api/probes', headers, gate, startedB, probeBody), b)];
  await Promise.all([startedA.promise, startedB.promise]); gate.resolve(); await entered.promise; upstream.resolve(); await Promise.all(tasks);
  assert.equal(calls, 1); assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 409]);
});

test('恢复前重新检查进行中的请求，不以上传之前的状态为准', async t => {
  const { app, store, gateway } = fixture(t), p = channel(store), client = clientKey(store, p.id), headers = await admin(app);
  const envelope = (await request(app, '/api/backups/export', { method: 'POST', headers, body: { password: 'backup-password-123' } })).json;
  const preview = (await request(app, '/api/backups/preview', { method: 'POST', headers, body: { envelope, password: 'backup-password-123' } })).json;
  const gate = deferred(), started = deferred(), res = new FakeResponse();
  const task = app(delayedRequest('/api/backups/restore', headers, gate, started, { token: preview.token }), res); await started.promise;
  gateway.active.set(client.key.id, 1); gate.resolve(); await task; gateway.active.clear();
  assert.equal(res.statusCode, 409);
});

test('恢复快照包含预览后的改动，自动备份不嵌套事务且不恢复旧密钥原文', async t => {
  const { app, store, gateway } = fixture(t), p = channel(store), client = clientKey(store, p.id), headers = await admin(app), password = 'backup-password-123';
  const envelope = (await request(app, '/api/backups/export', { method: 'POST', headers, body: { password } })).json;
  await request(app, '/api/backups/settings', { method: 'POST', headers, body: { autoBackup: true, password } });
  const preview = (await request(app, '/api/backups/preview', { method: 'POST', headers, body: { envelope, password } })).json;
  store.putProvider({ name: 'changed after preview' }, p.id);
  const rotated = store.rotateKey(client.key.id);
  const result = await request(app, '/api/backups/restore', { method: 'POST', headers, body: { token: preview.token } }); assert.equal(result.statusCode, 200);
  const backup = (await request(app, '/api/backups', { headers })).json;
  assert.equal(backup.lastError, null);
  const snapshots = await Promise.all(backup.files.map(async f => decryptBackup((await request(app, '/api/backups/' + f.name, { headers })).json, password)));
  assert.ok(snapshots.some(s => s.providers[0].name === 'changed after preview'));
  assert.throws(() => gateway.authenticate({ headers: client.headers }), { status: 401 });
  assert.equal(gateway.authenticate({ headers: { authorization: 'Bearer ' + rotated.secret } }).id, client.key.id);
});

test('响应请求 ID 与日志一致，来源筛选和 CSV 导出使用同一条件', async t => {
  const { app, store, metrics } = fixture(t, { openrouter: { chat: async () => ({ response: completion(), model: 'm' }) } });
  const p = channel(store), client = clientKey(store, p.id), headers = await admin(app);
  const response = await request(app, '/v1/chat/completions', { method: 'POST', headers: client.headers, body });
  const id = response.headers['x-request-id']; assert.ok(id); assert.equal(response.headers['access-control-expose-headers'], 'X-Request-Id');
  assert.equal(metrics.list(new URLSearchParams('id=' + id)).records[0].id, id);
  metrics.append({ id: 'play', ts: Date.now(), ok: true, source: 'playground', model: 'm', durationMs: 10 });
  assert.equal(metrics.list(new URLSearchParams('source=playground')).total, 1);
  assert.equal(metrics.stats(new URLSearchParams('source=client')).requests, 1);
  const csv = await request(app, '/api/requests/export?source=playground', { headers }); assert.match(csv.text, /"play"/); assert.doesNotMatch(csv.text, new RegExp(id));
});

test('历史时间窗口和超过 90 天的趋势图保留所选记录', async t => {
  const { metrics } = fixture(t), now = Date.now(), end = now - 200 * 86400000;
  metrics.append({ id: 'historical', ts: end - 1000, ok: true, durationMs: 4, model: 'm' });
  let stats = metrics.stats(new URLSearchParams({ from: String(end - 86400000), to: String(end) }), now);
  assert.equal(stats.buckets.reduce((sum, b) => sum + b.requests, 0), 1);
  stats = metrics.stats(new URLSearchParams('range=all'), now);
  assert.equal(stats.requests, 1); assert.equal(stats.buckets.reduce((sum, b) => sum + b.requests, 0), 1);
});

test('流式 CSV 分页后没有重复和遗漏，导出时允许写入用量', async t => {
  const { metrics } = fixture(t), now = Date.now();
  for (let i = 0; i < 560; i++) metrics.append({ id: 'row-' + String(i).padStart(4, '0'), ts: now - i, ok: true });
  const ids = [];
  for (const row of metrics.export(new URLSearchParams())) {
    ids.push(row.id);
    if (ids.length === 250) metrics.append({ id: 'later', ts: now + 1000, ok: true });
  }
  assert.equal(ids.length, 560); assert.equal(new Set(ids).size, 560);
});

test('管理会话失效与客户端密钥失效使用不同错误类型', async t => {
  const { app, store } = fixture(t), p = channel(store), client = clientKey(store, p.id), headers = await admin(app);
  store.putKey({ enabled: false }, client.key.id);
  const response = await request(app, '/api/playground', { method: 'POST', headers, body: { ...body, keyId: client.key.id, max_tokens: 100 } });
  assert.equal(response.statusCode, 401); assert.notEqual(response.json.error.type, 'authentication_required');
  assert.equal((await request(app, '/api/bootstrap')).json.error.type, 'authentication_required');
});
