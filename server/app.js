import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { HttpError, requireThat } from './errors.js';
import { hashPassword, verifyPassword, verifySetupToken, isLoopback, sessionCookie, sessionToken } from './security.js';
import { AdminSessions } from './admin-sessions.js';
import { providerDefaults, publicProvider } from './store.js';
import { definitions } from './providers/config.js';
import { management } from './management.js';
import { estimateInputTokens, nativeError, nativeRequest } from './native-protocols.js';

export function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req, limit = 2 * 1024 * 1024) {
  requireThat((req.headers['content-type'] || '').toLowerCase().startsWith('application/json'), '请使用 application/json', 415);
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    requireThat(size <= limit, '请求体超过大小限制', 413);
    chunks.push(chunk);
  }
  let json;
  try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'JSON 格式无效'); }
  requireThat(json && typeof json === 'object' && !Array.isArray(json), '请求体必须是 JSON 对象');
  return json;
}

export function createApp({ store, metrics, gateway, adapters, dist, setupToken, sessionTtlHours, queryMetrics = (method, params) => metrics[method](params) }) {
  const sessions = new AdminSessions(store, sessionTtlHours), failures = new Map();
  let verifying = 0, settingUp = false;
  const canSetup = req => Boolean(setupToken && isLoopback(req.socket?.remoteAddress));
  const login = (req, res) => {
    const token = sessions.create((req.socket?.remoteAddress || '').replace(/^::ffff:/, ''));
    res.setHeader('Set-Cookie', sessionCookie(token, sessions.maxAge, Boolean(req.socket?.encrypted)));
  };
  const readAdminBody = async (req, limit) => {
    const token = sessionToken(req), body = await readBody(req, limit);
    // 上传配置期间退出或撤销的会话，不能在上传结束后继续修改配置。
    if (token !== sessionToken(req) || !sessions.find(req)) throw new HttpError(401, '登录已失效，请重新登录', 'authentication_required');
    return body;
  };
  const extras = management({ store, metrics, gateway, adapters, sessions, login, readBody: readAdminBody, sendJson });
  return async (req, res) => {
    req.proxyRequestId = randomUUID();
    res.setHeader('X-Request-Id', req.proxyRequestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    try {
      const url = new URL(req.url, 'http://localhost'), pathname = url.pathname;
      // 兼容 Claude Code 使用了带 /v1 的 Base URL 后重复拼接 /v1。
      const nativeRoute = pathname.match(/^(?:\/p\/([a-zA-Z0-9-]+))?\/(?:api\/)?v1\/(responses|(?:v1\/)?messages(?:\/count_tokens)?)\/?$/);
      if (nativeRoute) {
        const protocol = nativeRoute[2] === 'responses' ? 'responses' : 'anthropic';
        const count = nativeRoute[2].endsWith('/count_tokens');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, x-api-key, anthropic-version, anthropic-beta');
        res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, request-id');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        if (protocol === 'anthropic') res.setHeader('request-id', req.proxyRequestId);
        if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
        let key; const started = Date.now();
        try {
          if (req.method !== 'POST') {
            res.setHeader('Allow', 'POST, OPTIONS');
            throw new HttpError(405, 'Request method not allowed');
          }
          key = gateway.authenticate(req);
          const { chat, native } = nativeRequest(await readBody(req, 16 * 1024 * 1024), protocol, { count });
          if (count) {
            gateway.authorizeModel(gateway.validateKey(key), chat.model, nativeRoute[1]);
            return sendJson(res, 200, { input_tokens: estimateInputTokens(chat) });
          }
          return await gateway.chat(req, res, chat, key, nativeRoute[1], sendJson, { native });
        } catch (error) {
          gateway.logEarly(req, error, key, started, protocol);
          if (res.headersSent || res.destroyed) throw error;
          return sendJson(res, error.status || 500, nativeError(protocol, error.status || 500, error instanceof HttpError ? error.message : '请求处理失败', error.code || 'server_error', req.proxyRequestId));
        }
      }
      const route = pathname.match(/^(?:\/p\/([a-zA-Z0-9-]+))?\/(?:api\/)?v1\/(models|chat\/completions)$/);
      if (route) {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
        let key; const started = Date.now();
        try {
          key = gateway.authenticate(req);
          if (req.method === 'GET' && route[2] === 'models') return sendJson(res, 200, gateway.models(key, route[1]));
          if (req.method === 'POST' && route[2] === 'chat/completions') {
            const body = await readBody(req, 16 * 1024 * 1024);
            return await gateway.chat(req, res, body, key, route[1], sendJson);
          }
        } catch (error) { if (route[2] === 'chat/completions') gateway.logEarly(req, error, key, started); throw error; }
        throw new HttpError(405, '请求方法不支持');
      }
      if (pathname.startsWith('/api/')) {
        // 管理接口与客户端接口分别鉴权，禁止跨站请求改写管理配置。
        const origin = req.headers.origin;
        requireThat(!origin || new URL(origin).host === req.headers.host, '管理接口不接受跨站请求', 403);
        requireThat(req.headers['sec-fetch-site'] !== 'cross-site', '管理接口不接受跨站请求', 403);
        if (req.method === 'GET' && pathname === '/api/session') return sendJson(res, 200, { initialized: Boolean(store.state.admin), authenticated: Boolean(sessions.find(req)), canSetup: canSetup(req) });
        if (req.method === 'POST' && (pathname === '/api/setup' || pathname === '/api/login')) {
          const ip = req.socket?.remoteAddress || 'unknown';
          const body = await readBody(req, 4096);
          requireThat(typeof body.password === 'string' && body.password.length <= 256, '请输入有效密码');
          if (pathname === '/api/setup') {
            requireThat(!store.state.admin && !settingUp, '管理员密码已设置或正在设置', 409);
            requireThat(canSetup(req), '首次设置请在本机打开页面', 403);
            requireThat(verifySetupToken(body.setupToken, setupToken), '初始化码不正确，请查看本机服务终端', 403);
            requireThat(body.password.length >= 10, '密码至少 10 位');
            settingUp = true;
            try {
              const admin = await hashPassword(body.password);
              store.transaction(() => { store.state.admin = admin; });
              setupToken = undefined;
            } finally { settingUp = false; }
          } else {
            const now = Date.now(), admin = store.state.admin;
            for (const [address, entry] of failures) if (entry.until <= now) failures.delete(address);
            const attempt = failures.get(ip) || { count: 0, until: now + 900000 };
            requireThat(attempt.count < 10, '登录尝试过多，请 15 分钟后重试', 429);
            requireThat(verifying < 8, '登录请求过多，请稍后重试', 429);
            attempt.count++;
            failures.set(ip, attempt);
            verifying++;
            try {
              requireThat(await verifyPassword(body.password, admin) && admin.hash === store.state.admin?.hash, '密码错误', 401);
              if (failures.get(ip) === attempt) failures.delete(ip);
            } finally { verifying--; }
          }
          login(req, res);
          return sendJson(res, 200, { ok: true });
        }
        const currentSession = sessions.find(req);
        if (!currentSession) throw new HttpError(401, '请先登录', 'authentication_required');
        if (await extras.handler(req, res, url) !== false) return;
        if (req.method === 'POST' && pathname === '/api/logout') {
          sessions.revoke(currentSession.id);
          res.setHeader('Set-Cookie', sessionCookie('', 0, Boolean(req.socket?.encrypted)));
          return sendJson(res, 200, { ok: true });
        }
        if (req.method === 'GET' && pathname === '/api/bootstrap') return sendJson(res, 200, {
          providers: store.state.providers.map(p => {
            const quota = gateway.quotas?.summary(p);
            return { ...publicProvider(p), health: gateway.channelHealth(p.id), ...(quota ? { quota } : {}) };
          }),
          keys: store.state.keys.map(k => ({ ...store.publicKey(k), active: gateway.active.get(k.id) || 0 })),
          types: Object.entries(definitions).map(([type, d]) => ({ type, label: d.label, capabilities: d.capabilities, baseUrlOptions: d.baseUrlOptions, defaults: publicProvider(providerDefaults(type)) })),
        });
        if (req.method === 'POST' && pathname === '/api/providers') return sendJson(res, 201, store.putProvider(await readAdminBody(req)));
        const providerRoute = pathname.match(/^\/api\/providers\/([a-zA-Z0-9-]+)(?:\/(models|refresh|reset|quota))?$/);
        if (providerRoute) {
          const p = store.provider(providerRoute[1]);
          if (req.method === 'POST' && providerRoute[2] === 'models') {
            requireThat(definitions[p.type].capabilities.discover && adapters[p.type]?.models, '该渠道不支持拉取模型');
            const models = await adapters[p.type].models(structuredClone(p), AbortSignal.timeout(20000), true);
            if (p.type === 'cloudflare' && adapters.cloudflare?.lastCatalogItems) gateway.quotas?.learnCloudflarePricing(adapters.cloudflare.lastCatalogItems);
            return sendJson(res, 200, { models });
          }
          if (req.method === 'POST' && providerRoute[2] === 'quota') {
            requireThat(definitions[p.type].capabilities.quota && gateway.quotas, '该渠道不支持套餐与配额检测');
            const quota = await gateway.quotas.inspect(structuredClone(p), adapters, AbortSignal.timeout(15000));
            return sendJson(res, 200, { quota });
          }
          if (req.method === 'POST' && providerRoute[2] === 'refresh') {
            requireThat(definitions[p.type].capabilities.refresh && adapters[p.type]?.refresh, '该渠道不支持续期');
            await adapters[p.type].refresh(structuredClone(p));
            return sendJson(res, 200, publicProvider(store.provider(p.id)));
          }
          if (req.method === 'POST' && providerRoute[2] === 'reset') { gateway.health.delete(p.id); return sendJson(res, 200, { ok: true }); }
          if (req.method === 'PATCH' && !providerRoute[2]) return sendJson(res, 200, store.putProvider(await readAdminBody(req), p.id));
          if (req.method === 'DELETE' && !providerRoute[2]) {
            requireThat(!p.enabled, '请先停用渠道', 409);
            store.transaction(() => {
              store.state.providers = store.state.providers.filter(v => v.id !== p.id);
              for (const k of store.state.keys) { k.providerIds = k.providerIds.filter(id => id !== p.id); if (!k.providerIds.length) k.enabled = false; }
            });
            return sendJson(res, 200, { ok: true });
          }
        }
        if (req.method === 'POST' && pathname === '/api/keys') return sendJson(res, 201, store.putKey(await readAdminBody(req)));
        const keyRoute = pathname.match(/^\/api\/keys\/([a-zA-Z0-9-]+)(?:\/(rotate))?$/);
        if (keyRoute) {
          if (req.method === 'POST' && keyRoute[2] === 'rotate') return sendJson(res, 200, store.rotateKey(keyRoute[1]));
          if (req.method === 'PATCH' && !keyRoute[2]) return sendJson(res, 200, store.putKey(await readAdminBody(req), keyRoute[1]));
          if (req.method === 'DELETE' && !keyRoute[2]) {
            requireThat(store.state.keys.some(k => k.id === keyRoute[1]), '密钥不存在', 404);
            store.transaction(() => { store.state.keys = store.state.keys.filter(k => k.id !== keyRoute[1]); });
            return sendJson(res, 200, { ok: true });
          }
        }
        if (req.method === 'GET' && (pathname === '/api/stats' || pathname === '/api/requests')) {
          const result = await queryMetrics(pathname === '/api/stats' ? 'stats' : 'list', url.searchParams);
          if (!res.destroyed) return sendJson(res, 200, result);
          return;
        }
        throw new HttpError(404, '接口不存在');
      }
      requireThat(req.method === 'GET' || req.method === 'HEAD', '请求方法不支持', 405);
      const relative = decodeURIComponent(pathname).replace(/^\/+/, '');
      let file = path.resolve(dist, relative || 'index.html');
      requireThat(file.startsWith(path.resolve(dist) + path.sep), '文件路径无效', 403);
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        requireThat(!path.extname(relative), '文件不存在', 404);
        file = path.join(dist, 'index.html');
      }
      requireThat(fs.existsSync(file), '前端尚未构建，请先执行 npm run build', 503);
      const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': path.extname(file) === '.html' ? 'no-cache' : 'public, max-age=3600' });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    } catch (error) {
      if (!res.headersSent && !res.destroyed) sendJson(res, error.status || 500, { error: { message: error instanceof HttpError ? error.message : '操作失败，请检查数据目录权限或配置', type: error.code || 'server_error' } });
      else if (!res.writableEnded) res.end();
    }
  };
}
