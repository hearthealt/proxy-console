import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/utils/route-preview.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { previewRoute } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

const now = 1800000000000;
const account = (id, priority, overrides = {}) => ({ id, name: id, enabled: true, priority, failover: true, models: [{ id: 'shared-model', upstream: `${id}/upstream` }], ...overrides });
const key = (providers, overrides = {}) => ({ enabled: true, providerIds: providers.map(p => p.id), ...overrides });

test('路由预览按优先级排序并保持同级保存顺序，在前序渠道关闭故障切换后停止', () => {
  const accounts = [account('saved-first', 20, { failover: false }), account('saved-second', 20), account('preferred', 10)];
  const rows = previewRoute(accounts, key(accounts), 'shared-model', '', now);
  assert.deepEqual(rows.map(({ id, status, reason }) => [id, status, reason]), [
    ['preferred', '首选', undefined], ['saved-first', '候补', undefined], ['saved-second', '排除', '前序渠道未开启故障切换'],
  ]);
  assert.equal(rows[0].upstream, 'preferred/upstream');
  assert.deepEqual(accounts.map(p => p.id), ['saved-first', 'saved-second', 'preferred'], '不改变已保存的渠道顺序');
});

test('路由预览区分渠道权限、停用和冷却，候补不超过网关的单次尝试上限', () => {
  const accounts = [account('disabled', 0, { enabled: false }), account('unassigned', 1), account('cooling', 2, { health: { openUntil: now + 1000 } }),
    ...Array.from({ length: 6 }, (_, i) => account(`ready-${i}`, 3 + i))];
  const selection = key(accounts.filter(p => p.id !== 'unassigned'));
  const rows = previewRoute(accounts, selection, 'shared-model', '', now);
  assert.deepEqual(rows.slice(0, 3).map(r => r.reason), ['渠道已停用', '密钥未授权此渠道', '熔断冷却中']);
  assert.deepEqual(rows.slice(3).map(r => r.status), ['首选', '候补', '候补', '候补', '候补', '排除']);
  assert.equal(rows.at(-1).reason, '超出单次尝试上限（5 个）');
  assert.equal(previewRoute(accounts, selection, 'shared-model', '', now + 1000).find(r => r.id === 'cooling').status, '首选');
});

test('路由预览尊重密钥启停、到期与模型白名单，独立入口只检查指定渠道', () => {
  const accounts = [account('first', 10), account('second', 20), account('unmapped', 5, { models: [] })];
  const route = (overrides, endpoint = '') => previewRoute(accounts, key(accounts, overrides), 'shared-model', endpoint, now);
  for (const [overrides, reason] of [[{ enabled: false }, '密钥已停用'], [{ expiresAt: now }, '密钥已过期'], [{ modelAllowlist: ['other'] }, '不在模型白名单']]) {
    const rows = route(overrides);
    assert.equal(rows.length, 2);
    assert.ok(rows.every(r => r.status === '排除' && r.reason === reason));
  }
  assert.deepEqual(route({}, 'second').map(r => [r.id, r.status]), [['second', '首选']]);
  assert.equal(route({}, 'unmapped')[0].reason, '渠道未配置此模型');
});
