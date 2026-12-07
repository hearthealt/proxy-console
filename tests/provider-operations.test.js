import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/utils/provider-operations.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { providerAttention, providerDisableImpact } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));

const now = 1800000000000;
const mapped = id => ({ id, upstream: `upstream/${id}` });
const account = (id, models, overrides = {}) => ({ id, enabled: true, models: models.map(mapped), ...overrides });
const client = (id, providerIds, overrides = {}) => ({ id, name: `密钥 ${id}`, prefix: `sk-fixture…${id}`, enabled: true, providerIds, ...overrides });

test('待处理只纳入启用渠道的当前冷却与明确续期失败，不将凭据到期或偶发失败当告警', () => {
  const p = account('workbuddy', [], {
    expiresAt: now - 1,
    health: { failures: 3, openUntil: now + 1000, lastError: 'upstream_timeout' },
    lastRefreshOk: false, lastRefreshAt: now - 1000, lastRefreshError: '续期连接失败',
  });
  assert.deepEqual(providerAttention(p, now), [
    { kind: 'cooldown', until: now + 1000, error: 'upstream_timeout' },
    { kind: 'renewal', at: now - 1000, error: '续期连接失败' },
  ]);
  assert.deepEqual(providerAttention({ ...p, enabled: false }, now), []);
  assert.deepEqual(providerAttention({ ...p, lastRefreshOk: true }, now + 1000), []);
});

test('Cloudflare 待处理使用实际免费保护线，旧配额跨重置时间后不告警', () => {
  const quota = { kind: 'cloudflare', freeQuotaOnly: true, dailyLimit: 3000, freeLimit: 10000, usedNeurons: 3000, remainingNeurons: 7000, source: 'cloudflare', resetAt: now + 2000 };
  const attention = (changes, time = now) => providerAttention(account('cf', [], { quota: { ...quota, ...changes } }), time);
  assert.deepEqual(attention(), [{ kind: 'quota', scope: 'guard', remaining: 0, limit: 3000, source: 'cloudflare' }]);
  assert.deepEqual(attention({ freeQuotaOnly: false }), []);
  assert.deepEqual(attention({}, quota.resetAt), []);
  assert.deepEqual(attention({ freeQuotaOnly: false, remainingNeurons: 2000, source: 'local' }), [{ kind: 'quota', scope: 'free', remaining: 2000, limit: 10000, source: 'local' }]);
  assert.deepEqual(attention({ freeQuotaOnly: false, remainingNeurons: 2001 }), []);
  assert.deepEqual(attention({ dailyLimit: 12000, usedNeurons: 9000 }), [{ kind: 'quota', scope: 'guard', remaining: 1000, limit: 10000, source: 'cloudflare' }]);
});

test('智谱只对已知剩余积分预警，未知限额或过去的限流不当作额度耗尽', () => {
  const quota = { kind: 'zai_coding', limit5h: 100, remaining5h: null, limit7d: null, remaining7d: 0, rateLimitedAt: now - 1000 };
  const attention = changes => providerAttention(account('zai', [], { quota: { ...quota, ...changes } }), now);
  assert.deepEqual(attention(), []);
  assert.deepEqual(attention({ remaining5h: 11, remaining7d: 0, limit7d: 500 }), [
    { kind: 'quota', scope: '5h', remaining: 11, limit: 100, source: 'local' },
    { kind: 'quota', scope: '7d', remaining: 0, limit: 500, source: 'local' },
  ]);
});

test('停用影响按密钥与对外模型区分无候补、候补全冷却和有候补，优先显示高风险', () => {
  const target = account('primary', ['ready', 'cooling', 'only', 'only']);
  const providers = [target,
    account('hot', ['ready', 'cooling'], { health: { openUntil: now + 500 } }),
    account('ready', ['ready']),
    account('stopped', ['only'], { enabled: false }),
    account('unauthorized', ['only']),
    account('alias', [], { models: [{ id: 'other-id', upstream: mapped('only').upstream }] }),
  ];
  const keys = [
    client('general', ['primary', 'hot', 'ready', 'stopped', 'alias']),
    client('scoped', ['primary'], { modelAllowlist: ['ready'] }),
    client('expired', ['primary'], { expiresAt: now }),
    client('disabled', ['primary'], { enabled: false }),
    client('not-authorized', ['ready']),
    client('non-matching', ['primary'], { modelAllowlist: ['other-model'] }),
  ];
  const impact = providerDisableImpact(target, providers, keys, now);
  assert.deepEqual(impact.map(row => [row.keyPrefix, row.model, row.status]), [
    ['sk-fixture…general', 'only', 'lost'],
    ['sk-fixture…scoped', 'ready', 'lost'],
    ['sk-fixture…general', 'cooling', 'cooling'],
    ['sk-fixture…general', 'ready', 'backup'],
  ]);
  assert.equal(new Set(impact.map(row => row.id)).size, impact.length);
  assert.equal(providerDisableImpact(target, providers, keys, now + 500).find(row => row.model === 'cooling').status, 'backup');
  assert.deepEqual(providerDisableImpact({ ...target, enabled: false }, providers, keys, now), []);
});
