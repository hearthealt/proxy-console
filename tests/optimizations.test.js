import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { setupToken, fixture, request, channel, clientKey, completion, sse, FakeResponse } from './helpers.js';
import { sendJson } from '../server/app.js';
import { Store } from '../server/store.js';
import { Metrics, summarize, aggregate } from '../server/metrics.js';
import { consumeSse } from '../server/completion.js';
import { OpenRouterAdapter } from '../server/providers/openrouter/adapter.js';
import { WorkBuddyAdapter } from '../server/providers/workbuddy/adapter.js';
import { encryptBackup, decryptBackup } from '../server/backups.js';
import { periods } from '../server/database.js';

const chat = { model: 'openrouter/free', messages: [{ role: 'user', content: 'fixture prompt' }] };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
async function admin(app) { const response = await request(app, '/api/setup', { method: 'POST', body: { password: 'test-password-123', setupToken } }); return { cookie: response.headers['set-cookie'].split(';')[0] }; }

test('读取请求体后重新鉴权，旧对象不能绕过停用、删除和权限修改', async t => {
  let calls = 0;
  const { store, gateway, metrics } = fixture(t, { openrouter: { chat: async () => { calls++; return { response: completion(), model: 'm' }; } } });
  const p = channel(store), client = clientKey(store, p.id), stale = gateway.authenticate({ headers: client.headers });
  store.putKey({ enabled: false }, client.key.id);
  const req = Readable.from([]); req.headers = client.headers; req.socket = { remoteAddress: '127.0.0.1' };
  let res = new FakeResponse(); await gateway.chat(req, res, chat, stale, undefined, sendJson);
  assert.equal(res.statusCode, 401); assert.equal(calls, 0);
  store.putKey({ enabled: true, modelAllowlist: ['other'] }, client.key.id);
  res = new FakeResponse(); await gateway.chat(req, res, chat, stale, undefined, sendJson);
  assert.equal(res.statusCode, 403); assert.equal(calls, 0);
  assert.equal((await metrics.read()).length, 2);
  assert.equal(store.publicKey(store.state.keys[0]).used, 0);
});

test('并发额度预约原子执行，调用不改写配置文件，重载计数不丢失', async t => {
  const gate = deferred(), entered = deferred(); let calls = 0;
  const { app, store, directory } = fixture(t, { openrouter: { chat: async () => { calls++; entered.resolve(); await gate.promise; return { response: completion(), model: 'm' }; } } });
  const p = channel(store), client = clientKey(store, p.id, { requestLimit: 1 });
  const before = fs.readFileSync(store.file, 'utf8');
  const first = request(app, '/v1/chat/completions', { method: 'POST', headers: client.headers, body: chat });
  await entered.promise;
  const second = await request(app, '/v1/chat/completions', { method: 'POST', headers: client.headers, body: chat });
  assert.equal(second.statusCode, 429); gate.resolve(); assert.equal((await first).statusCode, 200);
  assert.equal(calls, 1); assert.equal(fs.readFileSync(store.file, 'utf8'), before);
  const reloaded = new Store(directory); assert.equal(reloaded.publicKey(reloaded.state.keys[0]).used, 1); reloaded.close();
});

test('每日每月请求、Token、费用配额与并发限制生效', async t => {
  const gate = deferred(), entered = deferred();
  const { app, store } = fixture(t, { openrouter: { chat: async () => { entered.resolve(); await gate.promise; return { response: completion(), model: 'm' }; } } });
  const p = channel(store), client = clientKey(store, p.id, { concurrency: 1, dailyRequests: 3, monthlyTokens: 10 });
  const first = request(app, '/v1/chat/completions', { method: 'POST', headers: client.headers, body: chat }); await entered.promise;
  assert.equal((await request(app, '/v1/chat/completions', { method: 'POST', headers: client.headers, body: chat })).statusCode, 429);
  gate.resolve(); await first;
  assert.equal((await request(app, '/v1/chat/completions', { method: 'POST', headers: client.headers, body: chat })).statusCode, 429);
  const usage = store.publicKey(store.state.keys[0]).usage;
  assert.equal(usage.daily.requests, 1); assert.equal(usage.monthly.tokens, 10);
  store.putKey({ monthlyTokens: 0, dailyBudget: .0001 }, client.key.id);
  assert.equal((await request(app, '/v1/chat/completions', { method: 'POST', headers: client.headers, body: chat })).statusCode, 429);
  store.putKey({ dailyBudget: 0, dailyRequests: 1 }, client.key.id);
  assert.equal((await request(app, '/v1/chat/completions', { method: 'POST', headers: client.headers, body: chat })).statusCode, 429);
});

test('上游缺失费用后，费用限额密钥暂停后续调用', async t => {
  const { app, store } = fixture(t, { openrouter: { chat: async () => { const data = await completion().json(); delete data.usage.cost; return { response: new Response(JSON.stringify(data)), model: 'm' }; } } });
  const p = channel(store), client = clientKey(store, p.id, { monthlyBudget: 1 });
  assert.equal((await request(app, '/v1/chat/completions', { method: 'POST', body: chat, headers: client.headers })).statusCode, 200);
  const blocked = await request(app, '/v1/chat/completions', { method: 'POST', body: chat, headers: client.headers });
  assert.equal(blocked.statusCode, 429); assert.match(blocked.json.error.message, /费用未知/);
});

test('同模型按优先级故障切换、记录各次尝试并进入冷却，指定渠道不跨渠道切换', async t => {
  const seen = [];
  const { app, store, gateway, metrics } = fixture(t, { openrouter: { chat: async p => { seen.push(p.id); return { response: p.name === 'bad' ? new Response('', { status: 503 }) : completion(), model: 'm' }; } } });
  const a = channel(store, 'openrouter', { name: 'bad', failureThreshold: 1, priority: 0 }), b = channel(store, 'openrouter', { name: 'good', priority: 1 });
  const client = clientKey(store, a.id, { providerIds: [a.id, b.id] });
  assert.equal((await request(app, '/v1/chat/completions', { method: 'POST', body: chat, headers: client.headers })).statusCode, 200);
  assert.deepEqual(seen, [a.id, b.id]); assert.ok(gateway.channelHealth(a.id).openUntil > Date.now());
  assert.equal((await metrics.read())[0].attempts.length, 2);
  seen.length = 0;
  await request(app, '/v1/chat/completions', { method: 'POST', body: chat, headers: client.headers }); assert.deepEqual(seen, [b.id]);
  gateway.health.clear(); seen.length = 0;
  assert.equal((await request(app, '/p/' + a.slug + '/v1/chat/completions', { method: 'POST', body: chat, headers: client.headers })).statusCode, 503);
  assert.deepEqual(seen, [a.id]);
});

test('已输出内容后的中断不重试，避免重复回答', async t => {
  let calls = 0;
  const { app, store } = fixture(t, { openrouter: { chat: async () => { calls++; return { response: sse(['data: {"choices":[{"index":0,"delta":{"content":"partial"}}]}\n\n']), model: 'm' }; } } });
  const a = channel(store), b = channel(store), client = clientKey(store, a.id, { providerIds: [a.id, b.id] });
  const res = await request(app, '/v1/chat/completions', { method: 'POST', body: { ...chat, stream: true }, headers: client.headers });
  assert.equal(calls, 1); assert.match(res.text, /partial/); assert.match(res.text, /upstream_error/);
});

test('OpenRouter 网络失败和首字停滞可以切换，空闲超时覆盖正文', async t => {
  const { store } = fixture(t), saved = channel(store, 'openrouter', { freeModels: ['first', 'second'], fetchFreeModels: false }), p = { ...store.provider(saved.id), modelTimeoutMs: 20, idleTimeoutMs: 20 };
  let calls = 0;
  const network = new OpenRouterAdapter({ request: async () => { if (++calls === 1) throw new TypeError('mock network'); return completion(); } });
  assert.equal((await network.chat(p, {}, p.autoModelId, new AbortController().signal)).response.status, 200); assert.equal(calls, 2);
  calls = 0;
  const empty = new OpenRouterAdapter({ request: async () => ++calls === 1 ? new Response(new ReadableStream({ start() {} }), { headers: { 'content-type': 'text/event-stream' } }) : completion() });
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    assert.equal((await empty.chat(p, {}, p.autoModelId, new AbortController().signal)).response.status, 200); assert.equal(calls, 2);
    const idle = new OpenRouterAdapter({ request: async () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('data: {"choices":[{"index":0,"delta":{"content":"a"}}]}\n\n')); } }), { headers: { 'content-type': 'text/event-stream' } }) });
    const result = await idle.chat(p, {}, 'specific', new AbortController().signal);
    await assert.rejects(consumeSse(result.response.body, () => {}), { status: 504 });
  } finally { clearTimeout(keepAlive); }
});

test('SSE 多个 choice 必须全部结束，不能用其中一个的 finish_reason 掩盖中断', async () => {
  const response = sse(['data: {"choices":[{"index":0,"delta":{"content":"done"},"finish_reason":"stop"},{"index":1,"delta":{"content":"partial"}}]}\n\n']);
  await assert.rejects(consumeSse(response.body, () => {}), /中断/);
});

test('未知费用和缓存保留为空，499 单独统计，SQL 聚合与离线聚合一致', async t => {
  const { metrics } = fixture(t), now = Date.now();
  const rows = [
    { id: 'a', ts: now - 2, model: 'model-a', providerId: 'p', keyId: 'k', ok: true, status: 200, durationMs: 10, cost: null, cachedTokens: null },
    { id: 'b', ts: now - 1, model: 'model-a', providerId: 'p', keyId: 'k', ok: false, status: 499, errorCode: 'client_disconnected', durationMs: 30 },
  ];
  rows.forEach(r => metrics.append(r));
  const stats = metrics.stats(new URLSearchParams(), now), pure = aggregate(rows, now);
  for (const field of ['requests', 'errors', 'disconnected', 'successRate', 'cost', 'cachedTokens', 'avgDurationMs', 'p95DurationMs']) assert.equal(stats[field], pure[field], field);
  assert.equal(summarize(rows).cost, null); assert.equal(stats.errors, 0); assert.equal(stats.successRate, 1);
  assert.equal(metrics.list(new URLSearchParams('model=model-a&status=disconnected&minDuration=20')).total, 1);
  assert.equal(metrics.list(new URLSearchParams('from=' + now + '&to=' + (now + 1))).total, 0);
});

test('历史日志只迁移一次，并恢复旧累计计数和北京时间周期配额', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'station-migrate-'));
  let store, metrics;
  try {
    fs.writeFileSync(path.join(directory, 'state.json'), JSON.stringify({ version: 1, admin: null, providers: [], keys: [{ id: 'legacy', used: 17 }] }));
    const row = { id: 'legacy-record', ts: Date.now(), keyId: 'legacy', upstreamModel: 'm', model: 'm', totalTokens: 10, cost: 0, ok: true, durationMs: 5 };
    fs.writeFileSync(path.join(directory, 'usage.ndjson'), JSON.stringify(row) + '\n{broken');
    store = new Store(directory); metrics = new Metrics(directory);
    assert.equal(store.database.counter('legacy').used, 17); assert.equal(metrics.list(new URLSearchParams()).total, 1);
    assert.equal(store.database.usage('legacy').daily.tokens, 10); assert.equal(store.database.usage('legacy').monthly.cost, 0);
    metrics.close(); metrics = new Metrics(directory); assert.equal(metrics.list(new URLSearchParams()).total, 1);
    assert.deepEqual(periods(new Date('2026-11-30T16:00:00Z')), ['2026-12-01', '2026-12']);
  } finally { metrics?.close(); store?.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('鉴权失败和无效 JSON 被记录，CSV 按筛选导出且阻止公式执行', async t => {
  const { store, metrics, app } = fixture(t), p = channel(store), client = clientKey(store, p.id), headers = await admin(app);
  assert.equal((await request(app, '/v1/chat/completions', { method: 'POST', body: chat })).statusCode, 401);
  assert.equal((await request(app, '/v1/chat/completions', { method: 'POST', headers: client.headers, body: '{broken' })).statusCode, 400);
  assert.equal((await metrics.read()).length, 2);
  metrics.append({ id: 'csv', ts: Date.now(), keyName: '=1+1', model: 'special', ok: true, durationMs: 10 });
  const csv = await request(app, '/api/requests/export?model=special', { headers });
  assert.equal(csv.statusCode, 200); assert.match(csv.text, /'=1\+1/); assert.doesNotMatch(csv.text, /authentication_error/);
});

test('加密备份校验完整性，预览不写配置，恢复保留凭据、原密钥及已用额度', async t => {
  const { app, store } = fixture(t), p = channel(store), client = clientKey(store, p.id), headers = await admin(app);
  const envelope = (await request(app, '/api/backups/export', { method: 'POST', headers, body: { password: 'archive-password-123' } })).json;
  assert.equal(JSON.stringify(envelope).includes('upstream-secret'), false);
  assert.throws(() => decryptBackup(envelope, 'wrong-password-123'));
  const payload = decryptBackup(envelope, 'archive-password-123'); assert.equal(payload.providers[0].apiKey, 'upstream-secret');
  assert.equal(payload.admin, undefined);
  const tampered = { ...envelope, data: 'AAAA' }; assert.throws(() => decryptBackup(tampered, 'archive-password-123'));
  store.putProvider({ name: 'changed' }, p.id); store.database.reserve(store.state.keys[0]);
  const preview = await request(app, '/api/backups/preview', { method: 'POST', headers, body: { envelope, password: 'archive-password-123' } });
  assert.equal(preview.statusCode, 200); assert.equal(store.provider(p.id).name, 'changed'); assert.equal(preview.text.includes('upstream-secret'), false);
  const restored = await request(app, '/api/backups/restore', { method: 'POST', headers, body: { token: preview.json.token } });
  assert.equal(restored.statusCode, 200); assert.equal(store.provider(p.id).name, p.name); assert.equal(store.provider(p.id).apiKey, 'upstream-secret');
  assert.equal(store.publicKey(store.state.keys[0]).used, 1);
  assert.equal((await request(app, '/v1/models', { headers: client.headers })).statusCode, 200);
  assert.equal((await request(app, '/api/backups/restore', { method: 'POST', headers, body: { token: preview.json.token } })).statusCode, 400);
  const invalid = encryptBackup({ ...payload, providers: [{ ...payload.providers[0], baseUrl: 'file:///bad' }] }, 'archive-password-123');
  assert.equal((await request(app, '/api/backups/preview', { method: 'POST', headers, body: { envelope: invalid, password: 'archive-password-123' } })).statusCode, 400);
});

test('自动备份生成加密文件，可在不包含原代码的独立目录恢复', async t => {
  const { app, store } = fixture(t), p = channel(store), client = clientKey(store, p.id), headers = await admin(app);
  const result = await request(app, '/api/backups/settings', { method: 'POST', headers, body: { autoBackup: true, retention: 2, intervalHours: 1, password: 'auto-password-123' } });
  assert.equal(result.statusCode, 200); assert.equal(result.json.files.length, 1);
  const file = await request(app, '/api/backups/' + result.json.files[0].name, { headers });
  assert.equal(decryptBackup(file.json, 'auto-password-123').providers[0].id, p.id);
  assert.equal(JSON.stringify(store.state).includes('auto-password-123'), false);
  const clean = fixture(t), cleanHeaders = await admin(clean.app);
  const preview = await request(clean.app, '/api/backups/preview', { method: 'POST', headers: cleanHeaders, body: { envelope: file.json, password: 'auto-password-123' } });
  assert.equal(preview.statusCode, 200);
  assert.equal((await request(clean.app, '/api/backups/restore', { method: 'POST', headers: cleanHeaders, body: { token: preview.json.token } })).statusCode, 200);
  assert.equal(clean.store.provider(p.id).apiKey, 'upstream-secret');
  assert.equal((await request(clean.app, '/v1/models', { headers: client.headers })).statusCode, 200);
});

test('修改密码撤销旧会话，单个会话也可撤销', async t => {
  const { app } = fixture(t), headers = await admin(app);
  const other = await request(app, '/api/login', { method: 'POST', body: { password: 'test-password-123' } });
  const otherHeaders = { cookie: other.headers['set-cookie'].split(';')[0] };
  const account = await request(app, '/api/account', { headers }); assert.equal(account.json.sessions.length, 2);
  const otherId = account.json.sessions.find(s => !s.current).id;
  await request(app, '/api/account/revoke', { method: 'POST', headers, body: { id: otherId } });
  assert.equal((await request(app, '/api/bootstrap', { headers: otherHeaders })).statusCode, 401);
  assert.equal((await request(app, '/api/account/password', { method: 'POST', headers, body: { currentPassword: 'wrong', password: 'new-password-123' } })).statusCode, 400);
  const changed = await request(app, '/api/account/password', { method: 'POST', headers, body: { currentPassword: 'test-password-123', password: 'new-password-123' } });
  assert.equal(changed.statusCode, 200); assert.equal((await request(app, '/api/bootstrap', { headers })).statusCode, 401);
  assert.equal((await request(app, '/api/login', { method: 'POST', body: { password: 'new-password-123' } })).statusCode, 200);
});

test('模型单测和批测持久化状态与延迟，在线调试沿用密钥权限及配额', async t => {
  const { app, store, metrics } = fixture(t, { openrouter: { chat: async (_p, body) => ({ response: completion(), model: body.model }) } });
  const p = channel(store), client = clientKey(store, p.id, { requestLimit: 1 }), headers = await admin(app);
  const probe = await request(app, '/api/probes', { method: 'POST', headers, body: { providerId: p.id, models: [p.models[0].id] } });
  assert.equal(probe.statusCode, 200); assert.equal(probe.json.records[0].ok, true); assert.equal(metrics.probes().length, 1);
  assert.equal(store.publicKey(store.state.keys[0]).used, 0);
  const body = { ...chat, keyId: client.key.id, max_tokens: 2048, stream: true };
  const debug = await request(app, '/api/playground', { method: 'POST', headers, body }); assert.equal(debug.statusCode, 200); assert.match(debug.text, /DONE/);
  assert.equal((await request(app, '/api/playground', { method: 'POST', headers, body })).statusCode, 429);
});

test('续期结果脱敏展示，失败不会覆盖管理员更新过的凭据', async t => {
  const { store } = fixture(t), p = channel(store, 'workbuddy', { refreshToken: 'refresh' });
  const adapter = new WorkBuddyAdapter({ request: async () => new Response('', { status: 401 }) }, store);
  await assert.rejects(adapter.refresh(structuredClone(store.provider(p.id))));
  assert.equal(store.provider(p.id).lastRefreshOk, false); assert.ok(store.provider(p.id).lastRefreshAt);
});
