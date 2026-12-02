import { EventEmitter, once } from 'node:events';
import { HttpError, requireThat } from './errors.js';
import { hashPassword, verifyPassword, sessionId } from './security.js';
import { Backups, encryptBackup } from './backups.js';

class ProbeResponse extends EventEmitter {
  constructor() { super(); this.destroyed = false; this.writableEnded = false; this.headersSent = false; }
  writeHead() { this.headersSent = true; }
  write() { this.headersSent = true; return true; }
  end() { this.writableEnded = true; }
}
const csv = value => {
  let text = value == null ? '' : String(value);
  if (/^[\s]*[=+@-]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
};

export function management({ store, metrics, gateway, adapters, sessions, login, readBody, sendJson }) {
  const backups = new Backups(store);
  let probing = false;
  const handler = async (req, res, url) => {
    const route = url.pathname;
    if (req.method === 'GET' && route === '/api/account') {
      return sendJson(res, 200, { sessions: [...sessions].filter(([, v]) => v.expires > Date.now()).map(([id, v]) => ({ id, ...v, current: id === sessionId(req) })) });
    }
    if (req.method === 'POST' && route === '/api/account/password') {
      const body = await readBody(req);
      const current = store.state.admin;
      requireThat(typeof body.password === 'string' && body.password.length >= 10 && body.password.length <= 256, '新密码需要 10–256 位');
      requireThat(await verifyPassword(body.currentPassword, current), '当前密码错误', 400);
      const replacement = await hashPassword(body.password);
      if (!(sessions.get(sessionId(req))?.expires > Date.now())) throw new HttpError(401, '登录已失效，请重新登录', 'authentication_required');
      requireThat(current.hash === store.state.admin?.hash, '管理密码已更改，请重试', 409);
      store.transaction(() => { store.state.admin = replacement; });
      sessions.clear(); login(req, res);
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'POST' && route === '/api/account/revoke') {
      const body = await readBody(req);
      if (body.id) { requireThat(body.id !== sessionId(req), '当前会话请使用退出登录'); sessions.delete(body.id); }
      else for (const id of sessions.keys()) if (id !== sessionId(req)) sessions.delete(id);
      return sendJson(res, 200, { ok: true });
    }
    if (route === '/api/backups' && req.method === 'GET') { backups.maybeAutomatic(); return sendJson(res, 200, backups.settings()); }
    if (route === '/api/backups/settings' && req.method === 'POST') return sendJson(res, 200, backups.configure(await readBody(req)));
    if (route === '/api/backups/export' && req.method === 'POST') {
      const { password } = await readBody(req);
      return sendJson(res, 200, encryptBackup(backups.payload(), password));
    }
    if (route === '/api/backups/preview' && req.method === 'POST') {
      const { envelope, password } = await readBody(req, 16 * 1024 * 1024);
      return sendJson(res, 200, backups.preview(envelope, password, sessionId(req)));
    }
    if (route === '/api/backups/restore' && req.method === 'POST') {
      const { token } = await readBody(req);
      requireThat(![...gateway.active.values()].some(n => n > 0) && !probing && ![...Object.values(adapters)].some(adapter => adapter.refreshing?.size), '请等待进行中的请求或续期结束后恢复', 409);
      return sendJson(res, 200, backups.restore(token, sessionId(req)));
    }
    if (route.startsWith('/api/backups/backup-') && req.method === 'GET') return sendJson(res, 200, backups.download(route.slice('/api/backups/'.length)));
    if (route === '/api/probes' && req.method === 'GET') return sendJson(res, 200, { records: metrics.probes(), running: probing });
    if (route === '/api/probes' && req.method === 'POST') {
      requireThat(!probing, '已有模型检测进行中', 409);
      const body = await readBody(req), p = store.provider(body.providerId);
      requireThat(p.enabled, '请先启用渠道');
      const models = body.models || p.models.map(m => m.id);
      requireThat(Array.isArray(models) && models.length > 0 && models.length <= 50 && models.every(m => p.models.some(v => v.id === m)) && new Set(models).size === models.length, '请选择 1–50 个模型');
      requireThat(!probing, '已有模型检测进行中', 409);
      probing = true;
      const controller = new AbortController();
      const disconnect = () => { if (!res.writableEnded) controller.abort(); };
      res.on('close', disconnect);
      try {
        const records = [];
        // 顺序检测，避免免费渠道瞬时并发触发限流。每个结果立即持久化。
        for (const model of models) {
          if (controller.signal.aborted) break;
          const sink = new ProbeResponse(), cancel = () => { sink.destroyed = true; sink.emit('close'); };
          controller.signal.addEventListener('abort', cancel, { once: true });
          try {
            const record = await gateway.chat(req, sink, { model, messages: [{ role: 'user', content: 'Reply OK.' }], stream: true, max_tokens: 512 }, { id: null, name: '模型检测', enabled: true, providerIds: [p.id] }, p.id, sendJson, { bypassQuota: true, source: 'probe', timeoutMs: 30000 });
            const result = { providerId: p.id, model, ts: record.ts, ok: record.ok, status: record.status, firstTokenMs: record.firstTokenMs, durationMs: record.durationMs, errorCode: record.errorCode || null, upstreamModel: record.upstreamModel };
            metrics.probe(result); records.push(result);
          } finally { controller.signal.removeEventListener('abort', cancel); }
        }
        return sendJson(res, 200, { records });
      } finally { probing = false; res.off('close', disconnect); }
    }
    if (route === '/api/playground' && req.method === 'POST') {
      const body = await readBody(req), key = store.state.keys.find(k => k.id === body.keyId);
      requireThat(key, '请选择有效的密钥');
      requireThat(Number.isInteger(body.max_tokens) && body.max_tokens > 0 && body.max_tokens <= 32768, '输出上限需要 1–32768');
      return await gateway.chat(req, res, { model: body.model, messages: body.messages, stream: body.stream === true, max_tokens: body.max_tokens }, key, body.providerId || undefined, sendJson, { source: 'playground' });
    }
    if (route === '/api/requests/export' && req.method === 'GET') {
      const fields = ['ts', 'id', 'source', 'providerName', 'keyName', 'model', 'upstreamModel', 'status', 'errorCode', 'durationMs', 'firstTokenMs', 'promptTokens', 'completionTokens', 'cachedTokens', 'cacheWriteTokens', 'reasoningTokens', 'totalTokens', 'cost', 'client'];
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="requests.csv"', 'Cache-Control': 'no-store' });
      res.write('\uFEFF' + fields.map(csv).join(',') + '\r\n');
      const controller = new AbortController(), disconnect = () => controller.abort();
      res.on('close', disconnect);
      try {
        let count = 0;
        for (const record of metrics.export(url.searchParams)) {
          if (res.destroyed || controller.signal.aborted) break;
          if (!res.write(fields.map(f => csv(record[f])).join(',') + '\r\n')) await once(res, 'drain', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]) });
          if (++count % 250 === 0) await new Promise(resolve => setImmediate(resolve));
        }
        if (!res.destroyed) res.end();
      } finally { res.off('close', disconnect); }
      return;
    }
    return false;
  };
  return { handler, backups };
}
