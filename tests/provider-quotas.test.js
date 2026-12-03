import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdapters } from '../server/providers/index.js';
import { calculateZaiCredits, isOffPeakBeijing } from '../server/provider-quotas.js';
import { Transport } from '../server/transport.js';
import { completion, fixture, request, setupToken, clientKey } from './helpers.js';

const cfAccount = '1234abcd'.repeat(4);
const cfToken = 'fixture-cf-quota-token';
const cfModel = '@cf/meta/llama-3.1-8b-instruct';
const domesticCoding = 'https://open.bigmodel.cn/api/coding/paas/v4';
const zaiKey = 'fixture-zai-coding-key';

async function adminHeaders(app) {
  const res = await request(app, '/api/setup', { method: 'POST', body: { password: 'fixture-quota-password', setupToken } });
  assert.equal(res.statusCode, 200);
  return { cookie: res.headers['set-cookie'].split(';')[0] };
}

test('Cloudflare 检测套餐与今日 Neurons 余量，权限不足时优雅降级为本地估算', async t => {
  const registered = {};
  const { app, store } = fixture(t, registered);
  const headers = await adminHeaders(app);

  let subStatus = 200;
  let subItems = [{ id: 'sub-1', state: 'Paid', price: 5, rate_plan: { id: 'workers_paid', public_name: 'Workers Paid', scope: 'workers' } }];
  let gqlStatus = 200;
  let gqlNeurons = 3420;

  const transport = new Transport(async (url, options) => {
    assert.equal(options.headers.Authorization, `Bearer ${cfToken}`);
    const parsed = new URL(url);
    if (parsed.pathname.endsWith('/subscriptions')) {
      if (subStatus !== 200) return Response.json({ success: false, errors: [{ message: 'forbidden' }] }, { status: subStatus });
      return Response.json({ success: true, result: subItems });
    }
    if (parsed.pathname.endsWith('/graphql')) {
      if (gqlStatus !== 200) return Response.json({ errors: [{ message: 'forbidden' }] }, { status: gqlStatus });
      return Response.json({
        data: { viewer: { accounts: [{ aiInferenceAdaptiveGroups: [{ sum: { totalNeurons: gqlNeurons } }] }] } },
      });
    }
    throw new Error('unexpected url: ' + url);
  });
  t.after(() => transport.close());
  Object.assign(registered, createAdapters(transport, store));

  const created = await request(app, '/api/providers', {
    method: 'POST',
    headers,
    body: { type: 'cloudflare', accountId: cfAccount, apiKey: cfToken, models: [{ id: 'cf-llama', upstream: cfModel }], enabled: true },
  });
  assert.equal(created.statusCode, 201);
  const id = created.json.id;

  // 未主动探测前，bootstrap 仅使用本地零网络开销估算
  const initialBoot = await request(app, '/api/bootstrap', { headers });
  const initialQuota = initialBoot.json.providers.find(p => p.id === id).quota;
  assert.equal(initialQuota.kind, 'cloudflare');
  assert.equal(initialQuota.plan, 'unknown');
  assert.equal(initialQuota.remainingNeurons, 10000);

  // 主动探测识别 Workers Paid 与 GraphQL Neurons
  const inspected = await request(app, `/api/providers/${id}/quota`, { method: 'POST', headers });
  assert.equal(inspected.statusCode, 200);
  assert.equal(inspected.json.quota.plan, 'paid');
  assert.equal(inspected.json.quota.planLabel, 'Workers Paid');
  assert.equal(inspected.json.quota.usedNeurons, 3420);
  assert.equal(inspected.json.quota.remainingNeurons, 6580);
  assert.equal(inspected.json.quota.source, 'cloudflare');
  assert.ok(!inspected.text.includes(cfToken));

  // 切换为免费订阅
  subItems = [{ id: 'sub-free', state: 'Provisioned', price: 0, rate_plan: { id: 'workers_free', public_name: 'Workers Free', scope: 'workers' } }];
  gqlNeurons = 1200;
  const freeCheck = await request(app, `/api/providers/${id}/quota`, { method: 'POST', headers });
  assert.equal(freeCheck.json.quota.plan, 'free');
  assert.equal(freeCheck.json.quota.planLabel, 'Workers Free');
  assert.equal(freeCheck.json.quota.remainingNeurons, 8800);

  // Token 缺少 Billing Read 和 Account Analytics Read 权限时优雅回退本地统计
  subStatus = 403;
  gqlStatus = 403;
  const limitedCheck = await request(app, `/api/providers/${id}/quota`, { method: 'POST', headers });
  assert.equal(limitedCheck.statusCode, 200);
  assert.equal(limitedCheck.json.quota.plan, 'permission_required');
  assert.equal(limitedCheck.json.quota.analyticsPermissionMissing, true);
  assert.equal(limitedCheck.json.quota.source, 'local');
});

test('Cloudflare 开启免费额度保护后达到阈值主动拦截，不污染客户端未知用量锁', async t => {
  const registered = {};
  const { app, store } = fixture(t, registered);
  let upstreamCalls = 0;
  const transport = new Transport(async () => {
    upstreamCalls++;
    return new Response(JSON.stringify({
      id: 'cf-1',
      model: cfModel,
      choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10000, completion_tokens: 10000, total_tokens: 20000 },
    }), { headers: { 'content-type': 'application/json' } });
  });
  t.after(() => transport.close());
  Object.assign(registered, createAdapters(transport, store));

  // llama-3.1-8b 约 10000/M 输入 + 17273/M 输出 => 每次请求约 273 Neurons，设保护阈值为 200 Neurons
  const saved = store.putProvider({
    type: 'cloudflare',
    accountId: cfAccount,
    apiKey: cfToken,
    enabled: true,
    freeQuotaOnly: true,
    dailyNeuronLimit: 200,
    models: [{ id: 'cf-safe', upstream: cfModel }],
  });
  const { headers, key } = clientKey(store, saved.id, { dailyTokens: 1000000 });

  // 第一次调用前已用 0 < 200，放行
  const first = await request(app, '/p/cloudflare/v1/chat/completions', {
    method: 'POST',
    headers,
    body: { model: 'cf-safe', messages: [{ role: 'user', content: 'hi' }] },
  });
  assert.equal(first.statusCode, 200);
  assert.equal(upstreamCalls, 1);

  // 第二次调用前已用 > 200，本地直接拦截，不发往 Cloudflare，且不锁定客户端密钥的 dailyTokens
  const second = await request(app, '/p/cloudflare/v1/chat/completions', {
    method: 'POST',
    headers,
    body: { model: 'cf-safe', messages: [{ role: 'user', content: 'hi again' }] },
  });
  assert.equal(second.statusCode, 429);
  assert.match(second.json.error.message, /免费额度保护/);
  assert.equal(upstreamCalls, 1);
  assert.equal(store.publicKey(store.state.keys.find(k => k.id === key.id)).usage.daily.unknownTokens, 0);
});

test('智谱 GLM Coding Plan 按分时折扣与缓存倍率核算 5 小时及 7 天窗口剩余积分', async t => {
  // 验证北京时间工作日 14:00–18:00 高峰原价 vs 其余闲时 5 折
  const wedPeak = Date.UTC(2026, 11, 2, 7, 0, 0); // 北京时间周三 15:00（高峰）
  const wedNight = Date.UTC(2026, 11, 2, 13, 0, 0); // 北京时间周三 21:00（闲时 5 折）
  const satAfternoon = Date.UTC(2026, 11, 5, 7, 0, 0); // 北京时间周六 15:00（周末闲时 5 折）

  assert.equal(isOffPeakBeijing(wedPeak), false);
  assert.equal(isOffPeakBeijing(wedNight), true);
  assert.equal(isOffPeakBeijing(satAfternoon), true);

  // glm-5.4: 输入 4.6, 缓存 1.1, 输出 16 (每 10,000 tokens)
  const sample = { model: 'glm-5.4', upstreamModel: 'glm-5.4', promptTokens: 20000, cachedTokens: 10000, completionTokens: 5000 };
  const peakCredits = calculateZaiCredits(sample, wedPeak);
  // (10000 * 4.6 + 10000 * 1.1 + 5000 * 16) / 10000 = 4.6 + 1.1 + 8 = 13.7
  assert.ok(Math.abs(peakCredits - 13.7) < 1e-6);
  assert.ok(Math.abs(calculateZaiCredits(sample, wedNight) - 6.85) < 1e-6);

  const registered = {};
  const { app, store, metrics } = fixture(t, registered);
  const headers = await adminHeaders(app);
  const transport = new Transport(async url => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'glm-5.4' }] });
    return completion();
  });
  t.after(() => transport.close());
  Object.assign(registered, createAdapters(transport, store));

  const created = await request(app, '/api/providers', {
    method: 'POST',
    headers,
    body: { type: 'zai', baseUrl: domesticCoding, apiKey: zaiKey, codingPlanTier: 'lite', enabled: true },
  });
  assert.equal(created.statusCode, 201);
  const id = created.json.id;

  const now = Date.now();
  metrics.append({
    id: 'zai-req-old',
    ts: now - 24 * 3600000,
    providerId: id,
    model: 'glm-5.4',
    upstreamModel: 'glm-5.4',
    status: 200,
    ok: true,
    promptTokens: 100000,
    cachedTokens: 0,
    completionTokens: 0,
  });
  metrics.append({
    id: 'zai-req-recent',
    ts: now - 3600000,
    providerId: id,
    model: 'glm-5.4',
    upstreamModel: 'glm-5.4',
    status: 200,
    ok: true,
    promptTokens: 50000,
    cachedTokens: 0,
    completionTokens: 10000,
  });

  const boot = await request(app, '/api/bootstrap', { headers });
  const p = boot.json.providers.find(x => x.id === id);
  assert.equal(p.quota.kind, 'zai_coding');
  assert.equal(p.quota.tier, 'lite');
  assert.equal(p.quota.limit5h, 2000);
  assert.equal(p.quota.limit7d, 10000);
  assert.ok(p.quota.used5h > 0);
  assert.ok(p.quota.used7d > p.quota.used5h);
  assert.equal(p.quota.remaining5h, Math.round((2000 - p.quota.used5h) * 100) / 100);
  assert.ok(p.quota.nextRecoveryAt > now);

  const verified = await request(app, `/api/providers/${id}/quota`, { method: 'POST', headers });
  assert.equal(verified.statusCode, 200);
  assert.equal(verified.json.quota.keyVerified, true);
});
