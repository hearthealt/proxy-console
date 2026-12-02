import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { Gateway } from '../server/gateway.js';
import { Metrics } from '../server/metrics.js';
import { Store } from '../server/store.js';
import { hashKey, hashPassword } from '../server/security.js';
import { fixture, request, setupToken } from './helpers.js';

const password = 'session-fixture-password';
const cookie = response => ({ cookie: response.headers['set-cookie'].split(';')[0] });
const initialize = app => request(app, '/api/setup', { method: 'POST', body: { password, setupToken } });
const signIn = (app, value = password) => request(app, '/api/login', { method: 'POST', body: { password: value } });
const account = (app, headers) => request(app, '/api/account', { headers });
const state = async (app, headers) => (await request(app, '/api/session', { headers })).json.authenticated;

async function restarted(directory, run, sessionTtlHours) {
  const store = new Store(directory), metrics = new Metrics(directory), adapters = {};
  try {
    const app = createApp({ store, metrics, gateway: new Gateway(store, metrics, adapters), adapters,
      dist: path.join(directory, 'dist'), sessionTtlHours });
    return await run(app, store);
  } finally { metrics.close(); store.close(); }
}

test('登录会话跨服务重建保留固定到期时间，Cookie 和服务端时长一致', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { app, store, directory } = fixture(t);
  const signup = await initialize(app);
  assert.equal(signup.statusCode, 200);
  assert.match(signup.headers['set-cookie'], /HttpOnly; SameSite=Strict; Path=\/; Max-Age=604800/);
  const headers = cookie(signup), rawToken = headers.cookie.slice('pc_session='.length);
  const expires = now + 604800000;
  const stored = store.database.db.prepare('SELECT * FROM admin_sessions').get();
  assert.equal(stored.tokenHash, hashKey(rawToken));
  assert.notEqual(stored.id, rawToken);
  assert.ok(!JSON.stringify(stored).includes(rawToken));

  now += 86400000;
  await restarted(directory, async next => {
    assert.equal(await state(next, headers), true);
    assert.equal((await request(next, '/api/bootstrap', { headers })).statusCode, 200);
    const listed = await account(next, headers);
    assert.deepEqual(listed.json.sessions, [{ id: stored.id, createdAt: stored.createdAt, expires, client: '127.0.0.1', current: true }]);
    assert.equal(listed.headers['set-cookie'], undefined);
    const shorter = await signIn(next);
    assert.match(shorter.headers['set-cookie'], /Max-Age=7200(?:;|$)/);
    const shorterHeaders = cookie(shorter);
    assert.equal((await account(next, shorterHeaders)).json.sessions.find(s => s.current).expires, now + 7200000);
    now += 7200000;
    assert.equal(await state(next, shorterHeaders), false);
    assert.equal(await state(next, headers), true);
  }, '2');

  now = expires - 1;
  await restarted(directory, async next => {
    assert.equal(await state(next, headers), true);
    now++;
    assert.equal(await state(next, headers), false);
    assert.equal((await request(next, '/api/bootstrap', { headers })).json.error.type, 'authentication_required');
  });
  await restarted(directory, async (next, reopened) => {
    assert.equal(await state(next, headers), false);
    assert.equal(reopened.database.db.prepare('SELECT COUNT(*) AS size FROM admin_sessions').get().size, 0);
  });
});

test('会话列表不返回 Cookie，单个撤销、退出其他会话及退出登录均跨重启生效', async t => {
  const { app, directory } = fixture(t);
  const first = cookie(await initialize(app)), second = cookie(await signIn(app)), third = cookie(await signIn(app));
  const revoke = (app, body) => request(app, '/api/account/revoke', { method: 'POST', headers: first, body });

  await restarted(directory, async next => {
    const listing = await account(next, first);
    assert.equal(listing.json.sessions.length, 3);
    for (const [key, headers] of [first, second, third].entries()) {
      const entry = (await account(next, headers)).json.sessions.find(s => s.current);
      assert.ok(entry);
      assert.ok(!listing.text.includes(headers.cookie.slice('pc_session='.length)));
      assert.equal(await state(next, { cookie: `pc_session=${entry.id}` }), false);
      if (key === 0) assert.equal((await revoke(next, { id: entry.id })).statusCode, 400);
      if (key === 1) assert.equal((await revoke(next, { id: entry.id })).statusCode, 200);
    }
  });
  await restarted(directory, async next => {
    assert.equal(await state(next, second), false);
    assert.equal(await state(next, third), true);
    assert.equal((await revoke(next, {})).statusCode, 200);
  });
  await restarted(directory, async next => {
    assert.equal(await state(next, third), false);
    assert.equal(await state(next, first), true);
    const logout = await request(next, '/api/logout', { method: 'POST', headers: first });
    assert.equal(logout.statusCode, 200);
    assert.match(logout.headers['set-cookie'], /Max-Age=0(?:;|$)/);
  });
  await restarted(directory, async next => assert.equal(await state(next, first), false));
});

test('在线修改或离线重置管理员密码后，旧的持久化会话不可恢复', async t => {
  const { app, directory } = fixture(t);
  const first = cookie(await initialize(app)), other = cookie(await signIn(app));
  const changed = await request(app, '/api/account/password', {
    method: 'POST', headers: first, body: { currentPassword: password, password: 'session-updated-password' },
  });
  assert.equal(changed.statusCode, 200);
  const replacement = cookie(changed);
  await restarted(directory, async next => {
    assert.equal(await state(next, first), false);
    assert.equal(await state(next, other), false);
    assert.equal(await state(next, replacement), true);
  });

  const resetPassword = 'offline-reset-password';
  fs.writeFileSync(path.join(directory, 'admin-reset.json'), JSON.stringify({ version: 1, admin: await hashPassword(resetPassword) }));
  await restarted(directory, async next => {
    assert.equal(await state(next, replacement), false);
    assert.equal((await signIn(next, resetPassword)).statusCode, 200);
  });
});
