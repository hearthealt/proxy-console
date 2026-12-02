import { HttpError } from './errors.js';

export const retryable = status => [401, 403, 404, 408, 429, 500, 502, 503, 504].includes(status);

export function abortable(promise, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(promise).then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}

// 先确认首段有效结果，再把缓存与后续流交给网关，切换渠道不会重复输出。
export async function openResponse(provider, send, signal, candidateTimeout) {
  const controller = new AbortController(), combined = AbortSignal.any([signal, controller.signal]);
  let timer, reader;
  const timeout = (ms, message) => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new HttpError(504, message, 'upstream_timeout')), ms);
    timer.unref?.();
  };
  const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', cancel); };
  const cancel = () => { cleanup(); reader?.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    timeout(Math.min(provider.headerTimeoutMs || 15000, candidateTimeout || Infinity), '上游连接或响应头超时');
    const response = await abortable(send(combined), combined);
    clearTimeout(timer);
    if (!response.ok || !response.body) { cleanup(); return response; }
    reader = response.body.getReader();
    const firstDeadline = Date.now() + Math.min(provider.firstTokenTimeoutMs || 60000, candidateTimeout || Infinity);
    const sse = (response.headers.get('content-type') || '').includes('text/event-stream');
    const chunks = [], decoder = new TextDecoder();
    let buffer = '', size = 0, ready = false, ended = false;
    const choices = new Map();
    while (!ready) {
      timeout(Math.max(1, Math.min(firstDeadline - Date.now(), provider.idleTimeoutMs || 30000)), '上游首字或正文等待超时');
      const item = await abortable(reader.read(), combined);
      if (item.done) { ended = true; break; }
      chunks.push(item.value); size += item.value.byteLength;
      if (size > (sse ? 8 : 32) * 1024 * 1024) throw new HttpError(502, '上游首段响应过大', 'upstream_error');
      if (!sse) continue;
      buffer += decoder.decode(item.value, { stream: true }); buffer = buffer.replace(/\r\n/g, '\n');
      let end;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        const data = block.split('\n').filter(v => v.startsWith('data:')).map(v => v.slice(5).trimStart()).join('\n').trim();
        if (!data) continue;
        if (data === '[DONE]') {
          if (!choices.size || [...choices.values()].some(finished => !finished)) throw new HttpError(502, '上游未返回完整结果', 'upstream_error');
          ready = true; break;
        }
        let json; try { json = JSON.parse(data); } catch { throw new HttpError(502, '上游流式数据格式无效', 'upstream_error'); }
        if (!json || typeof json !== 'object' || Array.isArray(json) || (json.choices !== undefined && (!Array.isArray(json.choices) || json.choices.some(c => !c || typeof c !== 'object')))) throw new HttpError(502, '上游流式事件无效', 'upstream_error');
        if (json.error || (json.code != null && Number(json.code) !== 0 && !json.choices)) throw new HttpError(502, '上游返回业务错误', 'upstream_error');
        for (const c of json.choices || []) choices.set(c.index ?? 0, Boolean(c.finish_reason) || choices.get(c.index ?? 0) || false);
        if (json.choices?.some(c => c.finish_reason || c.delta?.content || c.delta?.reasoning_content || c.delta?.tool_calls?.length)) ready = true;
      }
    }
    clearTimeout(timer);
    if (!sse) {
      cleanup(); reader.releaseLock();
      const responseBody = Buffer.concat(chunks);
      let json; try { json = JSON.parse(responseBody.toString('utf8')); } catch { throw new HttpError(502, '上游响应格式无效', 'upstream_error'); }
      if (!json || json.error || (json.code != null && Number(json.code) !== 0) || !Array.isArray(json.choices) || !json.choices.length || json.choices.some(c => !c || !c.message || typeof c.message !== 'object')) throw new HttpError(502, '上游返回无效的对话结果', 'upstream_error');
      return new Response(responseBody, { status: response.status, headers: response.headers });
    }
    if (!ready) throw new HttpError(502, '上游流式响应中断', 'upstream_error');
    let index = 0;
    const stream = new ReadableStream({
      async pull(output) {
        try {
          combined.throwIfAborted();
          if (index < chunks.length) { output.enqueue(chunks[index++]); return; }
          if (ended) { cleanup(); output.close(); return; }
          timeout(provider.idleTimeoutMs || 30000, '上游流式响应空闲超时');
          const item = await abortable(reader.read(), combined);
          clearTimeout(timer);
          if (item.done) { cleanup(); reader.releaseLock(); output.close(); }
          else output.enqueue(item.value);
        } catch (error) { cleanup(); reader.cancel().catch(() => {}); output.error(error); }
      },
      cancel() { cleanup(); return reader.cancel().catch(() => {}); },
    });
    return new Response(stream, { status: response.status, headers: response.headers });
  } catch (error) {
    cleanup(); controller.abort(); reader?.cancel().catch(() => {});
    if (signal.aborted) throw signal.reason;
    throw error;
  }
}
