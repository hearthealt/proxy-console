import { requireThat } from '../../errors.js';

export const openrouter = {
  label: 'OpenRouter',
  defaults: {
    baseUrl: 'https://openrouter.ai/api/v1', timeoutMs: 60000,
    models: [{ id: 'openrouter/free', upstream: 'openrouter/free' }, { id: 'openrouter/auto', upstream: 'openrouter/auto' }],
    apiKey: '', referer: '', title: '', autoModelId: 'openrouter/auto',
    freeModels: ['openrouter/free'], fetchFreeModels: true, trackLatency: true, modelTimeoutMs: 10000,
  },
  secrets: ['apiKey'],
  textFields: ['referer', 'title', 'autoModelId'],
  headerFields: ['apiKey', 'title'],
  booleanFields: ['fetchFreeModels', 'trackLatency'],
  numberFields: { modelTimeoutMs: [500, 300000] },
  capabilities: { discover: true, refresh: false },
  validate(p, input) {
    if (Object.hasOwn(input, 'freeModels')) p.freeModels = input.freeModels;
    requireThat(Array.isArray(p.freeModels) && p.freeModels.length <= 500 && p.freeModels.every(m => typeof m === 'string' && m.length > 0 && m.length <= 200 && !/\s/.test(m)), '自动候选模型无效');
    p.freeModels = [...new Set(p.freeModels)];
    requireThat(p.autoModelId && !/\s/.test(p.autoModelId), '自动模型 ID 无效');
    if (p.enabled) requireThat(p.apiKey, '启用前请填写 OpenRouter API Key');
  },
};
