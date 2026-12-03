import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { fixture, request, channel, clientKey, completion, setupToken } from './helpers.js';
import { OpenRouterAdapter } from '../server/providers/openrouter/adapter.js';
import { WorkBuddyAdapter } from '../server/providers/workbuddy/adapter.js';
import { Store } from '../server/store.js';
import { MetricsWorker, requestRetention } from '../server/metrics-worker.js';
import { publishFrontend } from '../scripts/deploy-frontend.mjs';

const day = 86400000;
const chat = { model: 'openrouter/free', messages: [{ role: 'user', content: 'fixture prompt' }] };
const send = (app, headers, prefix = '', body = chat) => request(app, prefix + '/v1/chat/completions', { method: 'POST', headers, body });

test('首次本机设置需要终端初始化码，成功后沿用管理密码登录', async t => {
  const { app } = fixture(t);
  const password = 'fixture-admin-password';
  const session = await request(app, '/api/session');
  assert.equal(session.json.initialized, false);
  assert.equal(session.json.canSetup, true);
  const setup = body => request(app, '/api/setup', { method: 'POST', body });
  assert.equal((await setup({ password })).statusCode, 403);
  assert.equal((await setup({ password, setupToken })).statusCode, 200);
  assert.equal((await request(app, '/api/session')).json.canSetup, false);
  assert.equal((await request(app, '/api/login', { method: 'POST', body: { password } })).statusCode, 200);
});

test('上游明确限流不污染 Token 和费用限额；请求次数仍计入', async t => {
  let calls = 0;
  const adapter = new OpenRouterAdapter({ request: async () => ++calls === 1 ? new Response(null, { status: 429 }) : completion() });
  const { app, store } = fixture(t, { openrouter: adapter });
  const p = channel(store), { key, headers } = clientKey(store, p.id, { dailyTokens: 100, monthlyBudget: 1 });
  assert.equal((await send(app, headers)).statusCode, 429);
  assert.equal(store.database.usage(key.id).daily.unknownTokens, 0);
  assert.equal(store.database.usage(key.id).monthly.unknownCost, 0);
  assert.equal((await send(app, headers)).statusCode, 200);
  const usage = store.database.usage(key.id);
  assert.equal(usage.daily.requests, 2);
  assert.equal(usage.daily.tokens, 10);
  assert.equal(usage.monthly.cost, 0.0001);
});

test('WorkBuddy 429 分类为上游限流，仅保留安全错误码；同渠道另一模型仍可用', async t => {
  const { app, store, gateway, metrics } = fixture(t);
  const p = channel(store, 'workbuddy');
  const { headers } = clientKey(store, p.id);
  const models = [];
  const rejected = () => new Response(JSON.stringify({ code: 6004, message: 'fixture-private-upstream-detail' }), { status: 429 });
  gateway.adapters.workbuddy = new WorkBuddyAdapter({ request: async (_p, _endpoint, options) => {
    const model = JSON.parse(options.body).model;
    models.push(model);
    return model === 'deepseek-v4.1-flash' ? rejected() : completion();
  } }, store);
  const prefix = `/p/${p.slug}`;
  const response = await send(app, headers, prefix, { ...chat, model: 'deepseek-v4.1-flash' });
  assert.equal(response.statusCode, 429);
  assert.equal(response.json.error.type, 'rate_limit_exceeded');
  assert.match(response.json.error.message, /上游限流或额度受限.*6004/);
  assert.ok(!response.text.includes('fixture-private-upstream-detail'));
  const [record] = await metrics.read();
  assert.equal(record.errorCode, 'rate_limit_exceeded');
  assert.equal(record.attempts[0].upstreamReply.code, 6004);
  assert.ok(!JSON.stringify(record).includes('fixture-private-upstream-detail'));

  const login = await request(app, '/api/setup', { method: 'POST', body: { password: 'fixture-admin-password', setupToken } });
  const probes = await request(app, '/api/probes', { method: 'POST', headers: { cookie: login.headers['set-cookie'].split(';')[0] },
    body: { providerId: p.id, models: ['deepseek-v4.1-flash', 'hy4flash-free'] } });
  assert.equal(probes.statusCode, 200);
  assert.deepEqual(probes.json.records.map(r => [r.model, r.ok, r.status, r.errorCode]), [
    ['deepseek-v4.1-flash', false, 429, 'rate_limit_exceeded'], ['hy4flash-free', true, 200, null],
  ]);
  assert.deepEqual(models, ['deepseek-v4.1-flash', 'deepseek-v4.1-flash', 'hy4flash-free']);
});

test('OpenRouter 自动模型切换保留较早尝试的计费不确定性', async t => {
  let calls = 0;
  const adapter = new OpenRouterAdapter({ request: async () => ++calls === 1 ? new Response(null, { status: 503 }) : completion() });
  const { app, store } = fixture(t, { openrouter: adapter });
  const p = channel(store, 'openrouter', { fetchFreeModels: false, freeModels: ['candidate-a', 'candidate-b'] });
  const { headers, key } = clientKey(store, p.id, { monthlyBudget: 1 });
  const body = { ...chat, model: 'openrouter/auto' };
  assert.equal((await send(app, headers, '', body)).statusCode, 200);
  assert.equal(store.database.usage(key.id).monthly.cost, 0.0001);
  assert.equal(store.database.usage(key.id).monthly.unknownCost, 1);
  assert.equal((await send(app, headers, '', body)).statusCode, 429);
  assert.equal(calls, 2);
});

test('故障切换给每个渠道独立的总超时，首选超时仍可切换', async t => {
  const waits = new Map();
  const adapter = new OpenRouterAdapter({ request: async (provider, _endpoint, { signal }) => {
    const latency = waits.get(provider.id);
    if (latency === null) return new Response(null, { status: 429 });
    await delay(latency, undefined, { signal });
    return completion();
  } });
  const { app, store, metrics } = fixture(t, { openrouter: adapter });
  const first = channel(store, 'openrouter', { priority: 1, timeoutMs: 2000 });
  const second = channel(store, 'openrouter', { priority: 2, timeoutMs: 1000 });
  const { headers } = clientKey(store, first.id, { providerIds: [first.id, second.id] });
  waits.set(first.id, null); waits.set(second.id, 1600);
  assert.equal((await send(app, headers)).statusCode, 504);
  store.putProvider({ timeoutMs: 1000 }, first.id);
  waits.set(first.id, 1600); waits.set(second.id, 5);
  assert.equal((await send(app, headers)).statusCode, 200);
  const records = await metrics.read();
  assert.deepEqual(records.map(record => record.attempts.map(attempt => attempt.status)), [[429, 504], [504, 200]]);
});

test('WorkBuddy 并发续期不会覆盖管理员只改动的 Refresh Token', async t => {
  const { store } = fixture(t);
  const p = channel(store, 'workbuddy', { refreshToken: 'fixture-original' });
  let complete;
  const adapter = new WorkBuddyAdapter({ request: () => new Promise(resolve => { complete = resolve; }) }, store);
  const refresh = adapter.refresh(store.provider(p.id));
  store.putProvider({ refreshToken: 'fixture-replacement' }, p.id);
  complete(new Response(JSON.stringify({ data: { accessToken: 'fixture-stale-access', refreshToken: 'fixture-stale-refresh' } })));
  await assert.rejects(refresh, { code: 'credentials_changed' });
  assert.equal(store.provider(p.id).refreshToken, 'fixture-replacement');
  assert.equal(store.provider(p.id).accessToken, 'wb-secret');
});

test('恢复在提交前失败时保持旧配置和配额，提交后中断时启动补齐配置', t => {
  const { store, directory } = fixture(t);
  const p = channel(store);
  const { key } = clientKey(store, p.id);
  const updated = [{ ...store.provider(p.id), name: '恢复后渠道' }];
  const keys = structuredClone(store.state.keys);
  const usage = db => db.prepare('INSERT INTO counters(keyId,used) VALUES(?,7)').run(key.id);
  assert.throws(() => store.restoreConfiguration(updated, keys, db => { usage(db); throw new Error('before commit'); }), /before commit/);
  const before = new Store(directory);
  try {
    assert.equal(before.provider(p.id).name, p.name);
    assert.equal(before.database.counter(key.id).used, 0);
  } finally { before.close(); }

  const recover = store.recoverRestore.bind(store);
  let calls = 0;
  store.recoverRestore = () => { if (++calls === 2) throw new Error('after commit'); recover(); };
  assert.throws(() => store.restoreConfiguration(updated, keys, db => {
    db.prepare('UPDATE counters SET used=7 WHERE keyId=?').run(key.id);
  }), /after commit/);
  assert.equal(JSON.parse(fs.readFileSync(store.file, 'utf8')).providers[0].name, p.name);
  const after = new Store(directory);
  try {
    assert.equal(after.provider(p.id).name, updated[0].name);
    assert.equal(after.database.counter(key.id).used, 7);
    assert.equal(fs.existsSync(after.restoreFile), false);
  } finally { after.close(); }
});

test('后台统计线程清理到期请求，保留累计计数与周期配额', async t => {
  const { directory, metrics, store } = fixture(t);
  const p = channel(store), { key } = clientKey(store, p.id);
  store.database.reserve(store.state.keys[0]);
  metrics.append({ id: 'historical', ts: Date.now() - 91 * day, status: 401 });
  metrics.append({ id: 'recent', ts: Date.now() - day, status: 200, ok: true });
  assert.equal(requestRetention(), 90);
  assert.throws(() => requestRetention('0'));
  const worker = new MetricsWorker(directory);
  try {
    assert.equal((await worker.query('stats', new URLSearchParams('range=all'))).requests, 1);
    assert.deepEqual((await worker.query('list', new URLSearchParams('range=all'))).records.map(row => row.id), ['recent']);
    assert.equal(store.database.usage(key.id).used, 1);
    assert.equal(store.database.usage(key.id).monthly.requests, 1);
  } finally { await worker.close(); }
});

test('模型检测必须显式配置目标地址', () => {
  const env = { ...process.env, PROXY_TEST_API_KEY: 'dummy-key-not-for-network' };
  delete env.PROXY_TEST_BASE_URL;
  const noNetwork = 'data:text/javascript,globalThis.fetch%3D()%3D%3E%7Bthrow%20new%20Error(%22unexpected%20fetch%22)%7D';
  const result = spawnSync(process.execPath, ['--import', noNetwork, fileURLToPath(new URL('../scripts/probe-models.mjs', import.meta.url))], { encoding: 'utf8', env, timeout: 5000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /PROXY_TEST_BASE_URL/);
});

test('发布时原子切换入口，旧资源按退役时间保留并清理', t => {
  const { directory } = fixture(t);
  const root = fs.realpathSync(directory), output = path.join(root, 'dist');
  fs.mkdirSync(path.join(output, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(output, 'assets', 'legacy.js'), 'legacy');
  fs.writeFileSync(path.join(output, 'index.html'), '<script src="/assets/legacy.js"></script>');
  const publish = (now, good = true) => {
    const id = randomUUID(), stage = path.join(root, id);
    fs.mkdirSync(stage);
    fs.writeFileSync(path.join(stage, 'index.html'), good ? `<script src="/releases/${id}/entry.js"></script>` : 'invalid');
    fs.writeFileSync(path.join(stage, 'entry.js'), id);
    publishFrontend(root, stage, output, id, now);
    return id;
  };
  const now = Date.now();
  const first = publish(now - 60 * day), second = publish(now);
  assert.throws(() => publish(now, false), /入口/);
  assert.match(fs.readFileSync(path.join(output, 'index.html'), 'utf8'), new RegExp(second));
  assert.ok(fs.existsSync(path.join(output, 'assets', 'legacy.js')));
  assert.ok(fs.existsSync(path.join(output, 'releases', first, 'entry.js')));
  const third = publish(now + 8 * day);
  assert.ok(!fs.existsSync(path.join(output, 'releases', first)));
  assert.ok(fs.existsSync(path.join(output, 'releases', second, 'entry.js')));
  assert.match(fs.readFileSync(path.join(output, 'index.html'), 'utf8'), new RegExp(third));
});
