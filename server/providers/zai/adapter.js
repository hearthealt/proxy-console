import { HttpError, requireThat } from '../../errors.js';
import { abortable, openResponse } from '../../upstream.js';
import { selectCatalogModels, validateEndpoint } from './config.js';
import { isModelId, readCatalog } from '../catalog.js';

export class ZaiAdapter {
  constructor(transport) { this.transport = transport; }

  async models(p, signal) {
    validateEndpoint(p.baseUrl);
    requireThat(p.apiKey, '请先保存智谱 / Z.ai API Key');
    try {
      const response = await abortable(this.transport.request(p, '/models', {
        method: 'GET', headers: { Accept: 'application/json', Authorization: `Bearer ${p.apiKey}` }, signal,
      }), signal);
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        if ([404, 405, 501].includes(response.status)) throw new HttpError(422, '此入口未提供模型列表，请手动添加模型 ID', 'model_discovery_unsupported');
        if ([401, 403].includes(response.status)) throw new HttpError(502, `上游拒绝模型列表请求（HTTP ${response.status}），请核对入口和 API Key 权限`, 'upstream_error');
        throw new HttpError(502, `获取模型列表失败（HTTP ${response.status}）`, 'upstream_error');
      }
      const json = await readCatalog(response.body, signal);
      if (json?.error || !Array.isArray(json?.data)) throw new HttpError(502, '上游未返回可读取的模型列表，请手动添加模型 ID', 'upstream_error');
      const ids = new Set();
      for (const item of json.data) {
        if (isModelId(item?.id)) ids.add(item.id);
      }
      if (json.data.length && !ids.size) throw new HttpError(502, '上游模型列表未包含有效模型 ID', 'upstream_error');
      return selectCatalogModels(p.baseUrl, ids);
    } catch (error) {
      if (signal.aborted) throw new HttpError(504, '获取模型列表超时', 'upstream_timeout');
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, '无法连接上游获取模型列表', 'upstream_error');
    }
  }

  async chat(p, body, model, signal) {
    validateEndpoint(p.baseUrl);
    const { max_completion_tokens, ...payload } = body;
    const response = await openResponse(p, requestSignal => this.transport.request(p, '/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.apiKey}` },
      body: JSON.stringify({ ...payload, model, max_tokens: payload.max_tokens ?? max_completion_tokens }), signal: requestSignal,
    }), signal);
    return { response, model };
  }
}
