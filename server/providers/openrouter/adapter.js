import { HttpError } from '../../errors.js';
import { abortable, openResponse, retryable } from '../../upstream.js';
import { rejectedBeforeGeneration } from '../../upstream-errors.js';

export class OpenRouterAdapter {
  constructor(transport) { this.transport = transport; this.catalog = new Map(); this.latencies = new Map(); this.loading = new Map(); }
  async models(p, signal, force = false) {
    const cache = this.catalog.get(p.id);
    if (!force && cache && cache.version === p.updatedAt && Date.now() - cache.ts < 3600000) return cache.models;
    const key = p.id + ':' + p.updatedAt;
    if (!this.loading.has(key)) {
      const task = this.loadModels(p, AbortSignal.timeout(15000));
      this.loading.set(key, task);
      task.then(() => this.loading.delete(key), () => this.loading.delete(key));
    }
    return await abortable(this.loading.get(key), signal);
  }
  async loadModels(p, signal) {
    const response = await this.transport.request(p, '/models', {
      headers: { Authorization: `Bearer ${p.apiKey}` }, signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    if (!response.ok) { await response.body?.cancel(); throw new HttpError(502, `获取 OpenRouter 模型失败（HTTP ${response.status}）`, 'upstream_error'); }
    const json = await response.json();
    const models = (Array.isArray(json.data) ? json.data : []).filter(m => typeof m.id === 'string' && (
      m.id.endsWith(':free') || (m.pricing?.prompt != null && m.pricing?.completion != null && String(m.pricing.prompt).trim() !== '' && String(m.pricing.completion).trim() !== '' && Number(m.pricing.prompt) === 0 && Number(m.pricing.completion) === 0)
    )).map(m => m.id);
    const result = [...new Set(['openrouter/free', ...models])];
    this.catalog.set(p.id, { models: result, ts: Date.now(), version: p.updatedAt });
    return result;
  }
  latency(p, model, value) {
    const key = p.id + ':' + model, samples = this.latencies.get(key) || [];
    samples.push(value);
    this.latencies.set(key, samples.slice(-20));
  }
  async chat(p, body, model, signal, { unreported } = {}) {
    const auto = model === p.autoModelId;
    let models = p.freeModels.length ? [...p.freeModels] : ['openrouter/free'];
    if (auto && p.fetchFreeModels) {
      try { models = await this.models(p, signal); }
      catch {
        if (signal.aborted) throw Object.assign(new HttpError(504, '等待模型目录超时', 'upstream_timeout'), { noGeneration: true });
        // 拉取失败时使用配置的候选模型。
      }
    }
    if (!auto) models = [model];
    if (auto && p.trackLatency) models.sort((a, b) => {
      const average = m => {
        const values = this.latencies.get(p.id + ':' + m);
        return values?.length ? values.reduce((a, b) => a + b, 0) / values.length : p.modelTimeoutMs / 2;
      };
      return average(a) - average(b);
    });
    for (let i = 0; i < models.length; i++) {
      signal.throwIfAborted();
      const chosen = models[i], started = Date.now();
      try {
        const response = await openResponse(p, requestSignal => this.transport.request(p, '/chat/completions', {
          method: 'POST', headers: {
            'Content-Type': 'application/json', Authorization: `Bearer ${p.apiKey}`,
            ...(p.referer ? { 'HTTP-Referer': p.referer } : {}), ...(p.title ? { 'X-OpenRouter-Title': p.title } : {}),
          }, body: JSON.stringify({ ...body, model: chosen }), signal: requestSignal,
        }), signal, auto ? p.modelTimeoutMs : undefined);
        if (p.trackLatency) this.latency(p, chosen, Date.now() - started);
        // 尚未输出正文时才可切换模型。
        if (auto && retryable(response.status) && i < models.length - 1) {
          if (!rejectedBeforeGeneration(response.status)) unreported?.();
          await response.body?.cancel().catch(() => {});
          if (p.trackLatency) this.latency(p, chosen, p.modelTimeoutMs * 2);
          continue;
        }
        return { response, model: chosen };
      } catch (error) {
        signal.throwIfAborted();
        if (p.trackLatency) this.latency(p, chosen, p.modelTimeoutMs * 2);
        if (!auto || i === models.length - 1 || (error.status && !retryable(error.status))) throw error;
        if (!error.noGeneration) unreported?.();
      }
    }
    throw new HttpError(504, '没有可用的候选模型', 'upstream_timeout');
  }
}
