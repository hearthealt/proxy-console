import { requireThat } from '../../errors.js';

const officialBaseUrl = 'https://api.cloudflare.com/client/v4';
const accountIdPattern = /^[a-f0-9]{32}$/;
const tokenPattern = /^[\x21-\x7e]{1,2048}$/;

export function accountPath(p) {
  requireThat(p.baseUrl === officialBaseUrl, '请选择 Cloudflare 官方 API 入口');
  requireThat(typeof p.accountId === 'string' && accountIdPattern.test(p.accountId), '请先保存 32 位 Cloudflare Account ID');
  requireThat(typeof p.apiKey === 'string' && tokenPattern.test(p.apiKey), '请先保存有效的 Cloudflare API Token');
  return `/accounts/${p.accountId}/ai`;
}

export const cloudflare = {
  label: 'Cloudflare Workers AI',
  baseUrlOptions: [{ label: 'Cloudflare 官方 API', value: officialBaseUrl }],
  defaults: { baseUrl: officialBaseUrl, accountId: '', apiKey: '', models: [], timeoutMs: 120000, failover: false, freeQuotaOnly: false, dailyNeuronLimit: 10000 },
  allowEmptyModelDraft: true,
  secrets: ['apiKey'],
  textFields: ['accountId'],
  booleanFields: ['freeQuotaOnly'],
  numberFields: { dailyNeuronLimit: [100, 100000] },
  headerFields: ['apiKey'],
  capabilities: { discover: true, refresh: false, quota: true },
  validate(p, input, previous) {
    requireThat(p.baseUrl === officialBaseUrl, '请选择 Cloudflare 官方 API 入口');
    p.accountId = p.accountId.toLowerCase();
    if (p.accountId) requireThat(accountIdPattern.test(p.accountId), 'Cloudflare Account ID 必须是 32 位十六进制字符');
    if (p.apiKey) {
      requireThat(p.accountId, '请填写 API Token 对应的 Cloudflare Account ID');
      requireThat(tokenPattern.test(p.apiKey), 'Cloudflare API Token 不能包含空白或非 ASCII 字符');
    }
    if (previous?.apiKey && p.apiKey && p.accountId !== previous.accountId) {
      requireThat(typeof input.apiKey === 'string' && input.apiKey.trim(), '更换 Cloudflare Account ID 时请重新填写对应的 API Token');
    }
    if (p.enabled) accountPath(p);
  },
};
