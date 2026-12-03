import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { HttpError, requireThat } from './errors.js';
import { hashKey } from './security.js';
import { consumeSse, createCompletion, usageFields } from './completion.js';
import { retryable } from './upstream.js';
import { upstreamFailure } from './upstream-errors.js';
import { nativeError, nativeResponse } from './native-protocols.js';
import { createNativeStream } from './native-stream.js';
import { ProviderQuotas } from './provider-quotas.js';

export class Gateway {
  constructor(store, metrics, adapters) { this.store = store; this.metrics = metrics; this.adapters = adapters; this.rate = new Map(); this.active = new Map(); this.health = new Map(); this.quotas = new ProviderQuotas(metrics?.db); }
  authenticate(req) {
    const secret = (req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i)?.[1] || req.headers['x-api-key'];
    const key = secret ? this.store.state.keys.find(k => k.hash === hashKey(secret)) : null;
    return this.validateKey(key);
  }
  validateKey(key) {
    const current = key && this.store.state.keys.find(k => k.id === key.id && k.hash === key.hash);
    requireThat(current && current.enabled && (!current.expiresAt || current.expiresAt > Date.now()), 'API Key 无效、已停用或已过期', 401);
    return current;
  }
  providers(key, providerAddress) {
    return this.store.state.providers.filter(p => p.enabled && key.providerIds.includes(p.id) && (!providerAddress || p.slug === providerAddress || p.id === providerAddress)).sort((a, b) => a.priority - b.priority);
  }
  authorizeModel(key, model, providerId) {
    requireThat(typeof model === 'string' && model.length > 0 && model.length <= 200 && !/\s/.test(model), '请提供有效的 model');
    requireThat(!key.modelAllowlist?.length || key.modelAllowlist.includes(model), '密钥没有此模型的访问权限', 403);
    const candidates = this.providers(key, providerId).filter(p => p.models.some(m => m.id === model));
    requireThat(candidates.length, '模型未配置、渠道已停用或密钥没有访问权限', 403);
    return candidates;
  }
  models(key, providerId) {
    key = this.validateKey(key);
    const all = this.providers(key, providerId).flatMap(p => p.models.filter(m => !key.modelAllowlist?.length || key.modelAllowlist.includes(m.id)).map(m => ({ id: m.id, object: 'model', created: 0, owned_by: p.type })));
    return { object: 'list', data: [...new Map(all.map(m => [m.id, m])).values()] };
  }
  reserve(key) {
    key = this.validateKey(key);
    const now = Date.now();
    if (this.rate.size > 10000) for (const [id, item] of this.rate) if (now - item.ts >= 60000) this.rate.delete(id);
    let window = this.rate.get(key.id);
    if (!window || now - window.ts >= 60000) window = { ts: now, used: 0 };
    requireThat(!key.rpm || window.used < key.rpm, '请求过于频繁，请稍后重试', 429);
    const metered = key.dailyTokens || key.monthlyTokens || key.dailyBudget || key.monthlyBudget;
    const concurrency = metered ? Math.min(key.concurrency || 1, 1) : key.concurrency;
    requireThat(!concurrency || (this.active.get(key.id) || 0) < concurrency, '该密钥并发请求已达上限', 429);
    const spans = this.store.database.reserve(key);
    Object.assign(key, this.store.database.counter(key.id));
    this.active.set(key.id, (this.active.get(key.id) || 0) + 1);
    window.used++;
    this.rate.set(key.id, window);
    return spans;
  }
  channelHealth(id) { return this.health.get(id) || { failures: 0, openUntil: 0, lastError: null }; }
  mark(provider, error) {
    if (!error) { this.health.set(provider.id, { failures: 0, openUntil: 0, lastError: null }); return; }
    // 上游拒绝具体请求的参数或格式，不代表渠道不可用。
    if (error.code === 'upstream_error' && [400, 413, 415, 422].includes(error.status)) return;
    const failures = this.channelHealth(provider.id).failures + 1;
    this.health.set(provider.id, { failures, openUntil: failures >= provider.failureThreshold ? Date.now() + provider.cooldownMs : 0, lastError: error.code || 'upstream_error' });
  }
  logEarly(req, error, key, ts = Date.now(), protocol = 'chat_completions') {
    try { this.metrics.append({ id: req.proxyRequestId || randomUUID(), ts, source: 'client', protocol, keyId: key?.id, keyName: key?.name, model: '', stream: false, status: error.status || 400, ok: false, errorCode: error.status === 401 ? 'authentication_error' : error.code || 'invalid_request_error', durationMs: Date.now() - ts, client: (req.socket?.remoteAddress || '').replace(/^::ffff:/, ''), ...usageFields() }); }
    catch { console.error('请求统计写入失败'); }
  }
  async chat(req, res, body, key, providerId, sendJson, options = {}) {
    const record = { id: options.source === 'probe' ? randomUUID() : req.proxyRequestId || randomUUID(), ts: Date.now(), keyId: key.id, keyName: key.name, model: typeof body.model === 'string' ? body.model.slice(0, 200) : '', stream: body.stream === true, client: (req.socket?.remoteAddress || '').replace(/^::ffff:/, ''), firstTokenMs: null,
      messageCount: Array.isArray(body.messages) ? body.messages.length : null,
      maxTokens: Number.isFinite(body.max_completion_tokens ?? body.max_tokens) ? (body.max_completion_tokens ?? body.max_tokens) : null,
      temperature: Number.isFinite(body.temperature) ? body.temperature : null,
    };
    record.source = options.source || 'client'; record.attempts = [];
    record.protocol = options.native?.protocol || 'chat_completions';
    res.setHeader?.('X-Request-Id', record.id);
    const controller = new AbortController();
    let streamDone = false, usage, spans, selected;
    const disconnect = () => { if (!res.writableEnded && !streamDone) controller.abort(); };
    res.on('close', disconnect);
    let signal = controller.signal;
    const native = options.native;
    const nativeStream = body.stream && native ? createNativeStream(native) : null;
    const beginSse = () => res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
    const writeSse = async chunk => {
      if (!chunk || (res.destroyed && streamDone)) return;
      signal.throwIfAborted();
      if (!res.headersSent) beginSse();
      // 最终事件写入后即可结束；客户端收到结束事件后断开属于正常完成。
      if (!res.write(chunk) && !streamDone) await once(res, 'drain', { signal });
    };
    const finishNativeSse = async json => {
      const tail = nativeStream.finish(json);
      signal.throwIfAborted();
      streamDone = true;
      await writeSse(tail);
      if (!res.destroyed) res.end();
    };
    try {
      if (!options.bypassQuota) key = this.validateKey(key);
      Object.assign(record, { keyId: key.id, keyName: key.name });
      requireThat(Array.isArray(body.messages) && body.messages.length > 0 && body.messages.length <= 10000 && body.messages.every(m => m && typeof m === 'object' && typeof m.role === 'string'), 'messages 必须为非空消息数组');
      requireThat(body.stream === undefined || typeof body.stream === 'boolean', 'stream 必须是布尔值');
      const candidates = this.authorizeModel(key, body.model, providerId);
      const available = candidates.filter(p => options.source === 'probe' || this.channelHealth(p.id).openUntil <= Date.now());
      requireThat(available.length, '渠道正在冷却，请稍后重试', 503);
      if (!options.bypassQuota) spans = this.reserve(key);
      const overall = AbortSignal.any([controller.signal, AbortSignal.timeout(options.timeoutMs ?? 900000)]);
      const unreported = () => { record.unreportedAttempt = true; };
      let result;
      for (let i = 0; i < Math.min(available.length, 5); i++) {
        signal = overall;
        overall.throwIfAborted();
        const provider = structuredClone(available[i]), mapped = provider.models.find(m => m.id === body.model).upstream, started = Date.now();
        const attempt = new AbortController();
        signal = AbortSignal.any([overall, attempt.signal, AbortSignal.timeout(provider.timeoutMs)]);
        selected = provider;
        Object.assign(record, { providerId: provider.id, providerName: provider.name, providerType: provider.type, upstreamModel: mapped });
        let metadata;
        try {
          if (provider.type === 'cloudflare' && provider.freeQuotaOnly) this.quotas.enforceCloudflareFreeLimit(provider);
          result = await this.adapters[provider.type].chat(provider, body, mapped, signal, { protocol: record.protocol, unreported });
          metadata = result.metadata;
          if (!result.response.ok) throw await upstreamFailure(result.response, signal);
          record.upstreamStarted = true;
          record.attempts.push({ providerId: provider.id, providerName: provider.name, status: 200, durationMs: Date.now() - started, ...metadata });
          break;
        } catch (error) {
          const timeout = signal.aborted && !controller.signal.aborted;
          if (!error.noGeneration) unreported();
          if (timeout) error = Object.assign(new HttpError(504, '上游请求超时', 'upstream_timeout'), { upstreamMetadata: error.upstreamMetadata });
          attempt.abort();
          signal = overall;
          record.attempts.push({ providerId: provider.id, providerName: provider.name, status: error.status || 502, errorCode: error.code || 'upstream_error', durationMs: Date.now() - started,
            ...metadata, ...error.upstreamMetadata, ...(error.upstreamDiagnostic ? { upstreamDiagnostic: error.upstreamDiagnostic } : {}),
            ...(error.upstreamReply ? { upstreamReply: error.upstreamReply } : {}) });
          if (!controller.signal.aborted && options.source !== 'probe') this.mark(provider, error);
          if (overall.aborted || !provider.failover || providerId || i === Math.min(available.length, 5) - 1 || (error.status && !retryable(error.status))) throw error;
        }
      }
      record.upstreamModel = result.model;
      const upstream = result.response;

      const contentType = upstream.headers.get('content-type') || '';
      if (contentType.includes('text/event-stream')) {
        const completion = !body.stream || nativeStream ? createCompletion(result.model) : null;
        if (body.stream && !nativeStream) beginSse();
        await consumeSse(upstream.body, json => {
          if (json.usage) usage = json.usage;
          if (typeof json.id === 'string') record.upstreamResponseId = json.id.slice(0, 200);
          if (typeof json.choices?.[0]?.finish_reason === 'string') record.finishReason = json.choices[0].finish_reason.slice(0, 80);
          if (json.model) record.upstreamModel = json.model;
          if (record.firstTokenMs == null && json.choices?.some(c => c.delta?.content || c.delta?.reasoning_content || c.delta?.tool_calls?.length)) record.firstTokenMs = Date.now() - record.ts;
          completion?.accept(json);
          nativeStream?.accept(json);
        }, body.stream ? chunk => writeSse(nativeStream ? nativeStream.take() : chunk) : undefined, () => { if (!nativeStream) streamDone = true; });
        if (nativeStream) await finishNativeSse(completion.result());
        else if (body.stream) { if (!res.destroyed) res.end(); }
        else {
          const json = completion.result();
          sendJson(res, 200, native ? nativeResponse(json, native) : json);
        }
      } else {
        const json = await upstream.json();
        if (json.error || (json.code != null && Number(json.code) !== 0) || !Array.isArray(json.choices) || !json.choices.length) throw new HttpError(502, '上游返回无效的对话结果', 'upstream_error');
        usage = json.usage;
        record.finishReason = typeof json.choices[0].finish_reason === 'string' ? json.choices[0].finish_reason.slice(0, 80) : null;
        if (typeof json.id === 'string') record.upstreamResponseId = json.id.slice(0, 200);
        record.upstreamModel = json.model || result.model;
        if (json.choices.some(c => c.message?.content || c.message?.reasoning_content || c.message?.tool_calls?.length)) record.firstTokenMs = Date.now() - record.ts;
        if (nativeStream) await finishNativeSse(json);
        else if (body.stream) {
          beginSse();
          const choices = json.choices.map(c => ({ index: c.index, delta: c.message, finish_reason: c.finish_reason }));
          res.end(`data: ${JSON.stringify({ ...json, object: 'chat.completion.chunk', choices })}\n\ndata: [DONE]\n\n`);
        } else sendJson(res, 200, native ? nativeResponse(json, native) : json);
      }
      Object.assign(record, { status: 200, ok: true });
      if (options.source !== 'probe') this.mark(selected);
    } catch (error) {
      const status = controller.signal.aborted ? 499 : signal.aborted ? 504 : error.status || 502;
      const code = status === 499 ? 'client_disconnected' : status === 504 ? 'upstream_timeout' : error.code || 'upstream_error';
      const message = status === 499 ? '客户端已断开' : status === 504 ? '上游请求超时' : error instanceof HttpError ? error.message : '上游连接失败，请检查渠道配置';
      Object.assign(record, { status, ok: false, errorCode: code });
      if (selected && options.source !== 'probe' && !record.attempts.at(-1)?.errorCode && status !== 499) this.mark(selected, error);
      if (!res.destroyed && !res.writableEnded) {
        if (!res.headersSent) sendJson(res, status === 499 ? 502 : status, nativeError(native?.protocol, status, message, code, record.id));
        else if (nativeStream) res.end(nativeStream.fail(status, message, code));
        else res.end(`data: ${JSON.stringify({ error: { message, type: code } })}\n\ndata: [DONE]\n\n`);
      }
    } finally {
      controller.abort();
      res.off('close', disconnect);
      record.durationMs = Date.now() - record.ts;
      // 中断时仍保留已经收到的用量；上游没返回的字段保持未知。
      Object.assign(record, usageFields(usage));
      if (spans) {
        const count = this.active.get(key.id) || 1;
        if (count > 1) this.active.set(key.id, count - 1);
        else this.active.delete(key.id);
        try { this.store.database.transaction(() => this.store.database.settle(key.id, spans, record)); } catch { console.error('配额用量写入失败'); }
      }
      // 仅记录请求元数据，不记录对话、Token 凭据或上游错误原文。
      try { this.metrics.append(record); } catch { console.error('请求统计写入失败，请检查数据目录权限和磁盘空间'); }
    }
    return record;
  }
}
