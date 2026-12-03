import { requireThat } from '../../errors.js';

const domesticCodingUrl = 'https://open.bigmodel.cn/api/coding/paas/v4';
// 该入口返回通用目录。国内 Coding Plan 的套餐模型以官方概览为准（2026-12-02）。
// https://docs.bigmodel.cn/cn/coding-plan/overview
const domesticCodingModels = ['glm-5.4', 'glm-5.3', 'glm-5.3-flash'];

const baseUrlOptions = [
  { label: '智谱开放平台', value: 'https://open.bigmodel.cn/api/paas/v4' },
  { label: '智谱 GLM Coding Plan', value: domesticCodingUrl, defaultModel: domesticCodingModels[0] },
  { label: 'Z.ai 开放平台', value: 'https://api.z.ai/api/paas/v4' },
  { label: 'Z.ai Coding Plan', value: 'https://api.z.ai/api/coding/paas/v4' },
];

export function validateEndpoint(baseUrl) {
  requireThat(baseUrlOptions.some(option => option.value === baseUrl), '请选择智谱 / Z.ai 官方 API 入口');
}

export function selectCatalogModels(baseUrl, ids) {
  return baseUrl === domesticCodingUrl ? domesticCodingModels.filter(id => ids.has(id)) : [...ids].slice(0, 500);
}

export const zai = {
  label: '智谱 / Z.ai',
  baseUrlOptions,
  defaults: {
    baseUrl: baseUrlOptions[0].value, apiKey: '', codingPlanTier: '', timeoutMs: 300000,
    models: [{ id: 'glm-5.2', upstream: 'glm-5.2' }],
  },
  secrets: ['apiKey'],
  textFields: ['codingPlanTier'],
  headerFields: ['apiKey'],
  capabilities: { discover: true, refresh: false, quota: true },
  validate(p, input, previous) {
    validateEndpoint(p.baseUrl);
    requireThat(['', 'lite', 'pro', 'max'].includes(p.codingPlanTier || ''), '请选择有效的 Coding Plan 套餐规格');
    const defaultModel = baseUrlOptions.find(option => option.value === p.baseUrl)?.defaultModel;
    if (!previous && !Object.hasOwn(input, 'models') && defaultModel) p.models = [{ id: defaultModel, upstream: defaultModel }];
    if (p.enabled) requireThat(p.apiKey, '启用前请填写智谱 / Z.ai API Key');
    if (p.apiKey) requireThat(/^[\x21-\x7e]+$/.test(p.apiKey), '智谱 / Z.ai API Key 不能包含空白或非 ASCII 字符');
    if (previous?.apiKey && p.apiKey && new URL(previous.baseUrl).hostname !== new URL(p.baseUrl).hostname) {
      requireThat(typeof input.apiKey === 'string' && input.apiKey.trim(), '切换智谱 / Z.ai 平台时请重新填写对应的 API Key');
    }
  },
};
