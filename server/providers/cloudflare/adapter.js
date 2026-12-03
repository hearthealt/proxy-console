import { HttpError } from '../../errors.js';
import { abortable, openResponse } from '../../upstream.js';
import { upstreamFailure } from '../../upstream-errors.js';
import { isModelId, readCatalog } from '../catalog.js';
import { accountPath } from './config.js';

const pageSize = 50, catalogLimit = 500, pageLimit = 10;
const textTask = 'Text Generation';

function modelEndpoint(path, page) {
  const query = new URLSearchParams({ task: textTask, page: String(page), per_page: String(pageSize) });
  return `${path}/models/search?${query}`;
}

export class CloudflareAdapter {
  constructor(transport) { this.transport = transport; this.lastCatalogItems = []; }

  async models(p, signal) {
    const path = accountPath(p), ids = new Set(), rawItems = [];
    try {
      for (let page = 1; page <= pageLimit && ids.size < catalogLimit; page++) {
        signal.throwIfAborted();
        const response = await abortable(this.transport.request(p, modelEndpoint(path, page), {
          method: 'GET', headers: { Accept: 'application/json', Authorization: `Bearer ${p.apiKey}` }, signal,
        }), signal);
        if (!response.ok) {
          void response.body?.cancel().catch(() => {});
          if ([401, 403].includes(response.status)) throw new HttpError(502, 'Cloudflare 拒绝模型目录请求，请核对 Account ID 和 API Token 权限', 'upstream_error');
          throw new HttpError(502, `获取 Cloudflare 模型目录失败（HTTP ${response.status}）`, 'upstream_error');
        }
        const json = await readCatalog(response.body, signal);
        if (json?.success !== true || !Array.isArray(json.result)) throw new HttpError(502, 'Cloudflare 未返回有效的模型目录', 'upstream_error');
        const items = json.result;
        for (const item of items) {
          if (isModelId(item?.name) && item?.task?.name === textTask) {
            ids.add(item.name);
            rawItems.push(item);
          }
        }
        const info = json.result_info;
        const totalPages = info?.total_pages;
        const totalCount = info?.total_count;
        const perPage = Number.isSafeInteger(info?.per_page) && info.per_page > 0 ? info.per_page : pageSize;
        if (!items.length || (Number.isSafeInteger(totalPages) ? page >= totalPages
          : Number.isSafeInteger(totalCount) ? page * perPage >= totalCount : items.length < perPage)) break;
      }
      this.lastCatalogItems = rawItems;
      return [...ids].slice(0, catalogLimit);
    } catch (error) {
      if (signal.aborted) throw new HttpError(504, '获取 Cloudflare 模型目录超时', 'upstream_timeout');
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, '无法连接 Cloudflare 获取模型目录', 'upstream_error');
    }
  }

  async chat(p, body, model, signal) {
    const path = accountPath(p);
    const { max_completion_tokens, ...payload } = body;
    const response = await openResponse(p, requestSignal => this.transport.request(p, `${path}/v1/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.apiKey}` },
      body: JSON.stringify({ ...payload, model, max_tokens: payload.max_tokens ?? max_completion_tokens }), signal: requestSignal,
    }), signal);
    if (response.status === 403 || response.status === 429) {
      const error = await upstreamFailure(response, signal, { inspectBody: true });
      if (response.status === 429 && error.upstreamReply?.code === 3036) {
        error.message = 'Cloudflare Workers AI 今日免费额度已用完，配额在 00:00 UTC 重置';
      } else if (response.status === 403 && error.upstreamReply?.code === 5035) {
        error.message = '该 Cloudflare 模型需要付费，Workers Free 请换用支持免费额度的模型';
      }
      throw error;
    }
    return { response, model };
  }
}
