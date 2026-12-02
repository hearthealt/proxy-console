import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupToken, fixture, request, channel, clientKey } from './helpers.js';
import { normalizeProvider, publicProvider, Store } from '../server/store.js';
import { aggregate, filterRecords } from '../server/metrics.js';

test('管理接口要求独立会话，首次设置仅允许本机', async t => {
  const { app } = fixture(t);
  assert.equal((await request(app, '/api/bootstrap')).statusCode, 401);
  assert.equal((await request(app, '/api/setup', { method: 'POST', body: { password: 'test-password-123', setupToken }, address: '192.168.1.2' })).statusCode, 403);
  const setup = await request(app, '/api/setup', { method: 'POST', body: { password: 'test-password-123', setupToken } });
  assert.equal(setup.statusCode, 200);
  assert.match(setup.headers['set-cookie'], /HttpOnly; SameSite=Strict/);
  const cookie = setup.headers['set-cookie'].split(';')[0];
  assert.equal((await request(app, '/api/bootstrap', { headers: { cookie } })).statusCode, 200);
  assert.equal((await request(app, '/api/setup', { method: 'POST', body: { password: 'another-password', setupToken } })).statusCode, 409);
  await request(app, '/api/logout', { method: 'POST', headers: { cookie } });
  assert.equal((await request(app, '/api/bootstrap', { headers: { cookie } })).statusCode, 401);
  assert.equal((await request(app, '/api/login', { method: 'POST', body: { password: 'wrong' } })).statusCode, 401);
  assert.equal((await request(app, '/api/login', { method: 'POST', body: { password: 'test-password-123' } })).statusCode, 200);
});

test('跨站管理请求和无效请求体被拒绝', async t => {
  const { app } = fixture(t);
  assert.equal((await request(app, '/api/setup', { method: 'POST', headers: { origin: 'https://other.example' }, body: { password: 'test-password-123', setupToken } })).statusCode, 403);
  assert.equal((await request(app, '/api/setup', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })).statusCode, 415);
  assert.equal((await request(app, '/api/setup', { method: 'POST', body: 'broken' })).statusCode, 400);
});

test('登录失败达到上限后限流', async t => {
  const { app } = fixture(t);
  await request(app, '/api/setup', { method: 'POST', body: { password: 'test-password-123', setupToken } });
  for (let i = 0; i < 10; i++) assert.equal((await request(app, '/api/login', { method: 'POST', body: { password: 'wrong' } })).statusCode, 401);
  assert.equal((await request(app, '/api/login', { method: 'POST', body: { password: 'test-password-123' } })).statusCode, 429);
});

test('渠道凭据脱敏，空字段保留原凭据，配置持久化', t => {
  const { store, directory } = fixture(t);
  const p = channel(store, 'workbuddy', { refreshToken: 'refresh-secret', proxy: 'http://user:password@localhost:7890' });
  assert.equal(p.accessToken, undefined);
  assert.equal(p.accessTokenSet, true);
  assert.equal(p.proxy.includes('password'), false);
  store.putProvider({ name: '新名称', accessToken: '' }, p.id);
  assert.equal(store.provider(p.id).accessToken, 'wb-secret');
  const reloaded = new Store(directory);
  assert.equal(reloaded.provider(p.id).name, '新名称');
  reloaded.close();
  assert.equal(publicProvider(store.provider(p.id)).refreshToken, undefined);
});

test('无效渠道、模型、凭据与换行请求头不能保存', () => {
  assert.throws(() => normalizeProvider({ type: 'other' }));
  assert.throws(() => normalizeProvider({ type: 'workbuddy', enabled: true }));
  assert.throws(() => normalizeProvider({ type: 'openrouter', baseUrl: 'file:///tmp/config' }));
  assert.throws(() => normalizeProvider({ type: 'openrouter', apiKey: 'first\r\nsecond' }));
  assert.throws(() => normalizeProvider({ type: 'openrouter', models: [{ id: 'same', upstream: 'a' }, { id: 'same', upstream: 'b' }] }));
  assert.throws(() => normalizeProvider({ type: 'openrouter', timeoutMs: -1 }));
});

test('生成的密钥仅保存哈希，停用、过期、渠道权限生效', t => {
  const { store, gateway } = fixture(t);
  const p = channel(store), other = channel(store, 'workbuddy');
  const { secret, key, headers } = clientKey(store, p.id);
  assert.equal(store.state.keys[0].hash.includes(secret), false);
  assert.equal(store.publicKey(store.state.keys[0]).hash, undefined);
  assert.equal(gateway.authenticate({ headers }).id, key.id);
  assert.equal(gateway.providers(store.state.keys[0], other.id).length, 0);
  store.putKey({ enabled: false }, key.id);
  assert.throws(() => gateway.authenticate({ headers }), { status: 401 });
  store.putKey({ enabled: true }, key.id);
  store.state.keys[0].expiresAt = Date.now() - 1;
  assert.throws(() => gateway.authenticate({ headers }), { status: 401 });
});

test('渠道数据不依赖旧目录，重载时迁移短地址并保留凭据和权限', t => {
  const { store, directory } = fixture(t);
  const first = channel(store, 'workbuddy'), second = channel(store, 'workbuddy'), third = channel(store, 'openrouter');
  clientKey(store, first.id);
  for (const p of store.state.providers) delete p.slug;
  store.save();
  const before = structuredClone(store.state);
  const loaded = new Store(directory);
  assert.deepEqual(loaded.state.providers.map(p => p.slug), ['workbuddy', 'workbuddy-2', 'openrouter']);
  assert.deepEqual(loaded.state.providers.map(({ slug, ...p }) => p), before.providers);
  assert.deepEqual(loaded.state.keys, before.keys);
  assert.deepEqual(loaded.state.providers.map(p => p.id), [first.id, second.id, third.id]);
  const reloaded = new Store(directory);
  assert.deepEqual(reloaded.state, loaded.state);
  assert.ok(fs.existsSync(path.join(directory, 'state.json')));
  loaded.close(); reloaded.close();
});

test('短地址自动避开重名，可编辑且拒绝冲突或非法字符', t => {
  const { store } = fixture(t);
  const a = channel(store), b = channel(store);
  assert.equal(a.slug, 'openrouter');
  assert.equal(b.slug, 'openrouter-2');
  assert.equal(store.putProvider({ slug: 'or' }, a.id).slug, 'or');
  assert.equal(store.putProvider({ name: '修改名称' }, a.id).slug, 'or');
  assert.equal(store.putProvider({ slug: '' }, a.id).slug, 'or');
  assert.throws(() => store.putProvider({ slug: 'or' }, b.id), { status: 409 });
  assert.throws(() => store.putProvider({ slug: 'Bad Path/../' }, a.id), { status: 400 });
  assert.throws(() => store.putProvider({ slug: 'x'.repeat(33) }, a.id), { status: 400 });
  assert.equal(store.provider(a.id).slug, 'or');
});

test('已登录的管理界面可保存短地址，旧目录导入接口已移除', async t => {
  const { app, store } = fixture(t);
  const p = channel(store);
  const setup = await request(app, '/api/setup', { method: 'POST', body: { password: 'test-password-123', setupToken } });
  const headers = { cookie: setup.headers['set-cookie'].split(';')[0] };
  assert.equal((await request(app, '/api/import', { method: 'POST', headers })).statusCode, 404);
  const edited = await request(app, '/api/providers/' + p.id, { method: 'PATCH', body: { slug: 'or' }, headers });
  assert.equal(edited.statusCode, 200);
  assert.equal(edited.json.slug, 'or');
  assert.equal(edited.json.apiKey, undefined);
});

test('统计按时间、渠道、密钥和结果筛选，正确区分输入输出与延迟', () => {
  const now = Date.now();
  const records = [
    { ts: now - 100, providerId: 'a', keyId: 'k', model: 'm', ok: true, durationMs: 100, firstTokenMs: 20, promptTokens: 7, completionTokens: 3, totalTokens: 10 },
    { ts: now - 200, providerId: 'b', keyId: 'k', model: 'm', ok: false, durationMs: 300, firstTokenMs: null },
    { ts: now - 3 * 86400000, providerId: 'a', keyId: 'old', model: 'm', ok: true, durationMs: 200 },
  ];
  const selected = filterRecords(records, new URLSearchParams('range=24h'), now), stats = aggregate(selected, now);
  assert.equal(stats.requests, 2);
  assert.equal(stats.successRate, .5);
  assert.equal(stats.avgDurationMs, 200);
  assert.equal(stats.avgFirstTokenMs, 20);
  assert.equal(stats.promptTokens, 7);
  assert.equal(stats.completionTokens, 3);
  assert.equal(stats.buckets.reduce((n, b) => n + b.requests, 0), 2);
  assert.equal(filterRecords(records, new URLSearchParams('providerId=a&keyId=k&status=success'), now).length, 1);
});
