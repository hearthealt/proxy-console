import { randomUUID } from 'node:crypto';
import { HttpError } from '../../errors.js';
import { abortable, openResponse } from '../../upstream.js';
import { upstreamFailure } from '../../upstream-errors.js';

const compatibilityMaxTokens = 2048;
const sameAccount = (a, b) => ['baseUrl', 'proxy', 'userId', 'uin'].every(field => a[field] === b[field]);
const sameCredentials = (a, b) => sameAccount(a, b) && a.accessToken === b.accessToken && a.refreshToken === b.refreshToken;
const staleRefresh = () => new HttpError(409, '渠道凭据已更改，请重新续期', 'credentials_changed');

function requestShape(payload) {
  // 只保留长度、计数和固定角色，不记录工具名、提示词或参数内容。
  const roles = { system: 0, user: 0, assistant: 0, tool: 0, other: 0 };
  let systemBytes = 0, lastRole;
  for (const message of payload.messages) {
    lastRole = Object.hasOwn(roles, message.role) ? message.role : 'other';
    roles[lastRole]++;
    if (lastRole === 'system' && typeof message.content === 'string') systemBytes += Buffer.byteLength(message.content);
  }
  return {
    bytes: Buffer.byteLength(JSON.stringify(payload)), systemBytes, roles, lastRole,
    toolCount: payload.tools?.length ?? 0, toolBytes: payload.tools ? Buffer.byteLength(JSON.stringify(payload.tools)) : 0,
    ...(Number.isSafeInteger(payload.max_tokens) ? { maxTokens: payload.max_tokens } : {}),
    hasToolChoice: payload.tool_choice !== undefined, hasParallelToolCalls: payload.parallel_tool_calls !== undefined,
  };
}

export class WorkBuddyAdapter {
  constructor(transport, store) { this.transport = transport; this.store = store; this.refreshing = new Map(); }
  headers(p) {
    const conversation = randomUUID(), message = randomUUID();
    return {
      'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${p.accessToken}`,
      'User-Agent': p.userAgent, 'X-Request-Id': message, 'X-Conversation-ID': conversation,
      'X-Conversation-Request-ID': conversation, 'X-Conversation-Message-ID': message, 'X-Session-ID': conversation,
      'X-Domain': new URL(p.baseUrl).hostname, 'X-User-Id': p.userId,
      'X-Userinfo': Buffer.from(JSON.stringify({ uin: p.uin || p.userId })).toString('base64'),
      'X-IDE-Type': 'WorkBuddy', 'X-IDE-Name': 'WorkBuddy', 'X-IDE-Version': p.clientVersion,
      'X-Client-Version': p.clientVersion, 'X-Client-Platform': process.platform,
      'X-Client-Product': 'workbuddy-ai', 'X-Product': 'SaaS', 'X-Agent-Intent': 'craft', 'X-Agent-Runtime': 'local-agent',
      ...(p.uin ? { 'X-Uin': p.uin } : {}),
    };
  }
  async refresh(p) {
    p = { ...p };
    const running = this.refreshing.get(p.id);
    if (running) {
      if (sameCredentials(p, running.credentials)) return running.task;
      throw staleRefresh();
    }
    if (!sameCredentials(p, this.store.provider(p.id))) throw staleRefresh();
    if (!p.refreshToken) throw new HttpError(401, 'WorkBuddy Token 失效，请更新凭据', 'authentication_error');
    const task = (async () => {
      // 刷新独立于单个客户端断开，避免并发重复使用 Refresh Token。
      const response = await this.transport.request(p, '/v2/plugin/auth/token/refresh', {
        method: 'POST', headers: {
          'Content-Type': 'application/json', 'X-Refresh-Token': p.refreshToken,
          'X-Auth-Refresh-Source': 'plugin', 'X-Domain': new URL(p.baseUrl).hostname, 'User-Agent': p.userAgent,
        }, body: '{}', signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) { await response.body?.cancel(); throw new HttpError(401, 'WorkBuddy Token 续期失败，请更新凭据', 'authentication_error'); }
      const json = await response.json();
      const d = json?.data?.data || json?.data;
      if (!d?.accessToken) throw new HttpError(401, 'WorkBuddy 续期响应无效', 'authentication_error');
      const current = this.store.provider(p.id);
      if (!sameCredentials(current, p)) throw staleRefresh();
      this.store.transaction(() => {
        current.accessToken = d.accessToken;
        if (d.refreshToken) current.refreshToken = d.refreshToken;
        if (d.expiresIn) current.expiresAt = Date.now() + Number(d.expiresIn) * 1000;
        current.updatedAt = Date.now();
        current.lastRefreshAt = Date.now(); current.lastRefreshOk = true; current.lastRefreshError = null;
      });
      return this.store.provider(p.id);
    })();
    this.refreshing.set(p.id, { credentials: p, task });
    try { return await task; }
    catch (error) {
      const current = this.store.state.providers.find(v => v.id === p.id);
      if (current && sameCredentials(current, p)) this.store.transaction(() => {
        current.lastRefreshAt = Date.now(); current.lastRefreshOk = false; current.lastRefreshError = error.code === 'authentication_error' ? '续期失败，请更新凭据' : '续期连接失败';
      });
      throw error;
    } finally { this.refreshing.delete(p.id); }
  }
  async chat(p, body, model, signal, { protocol } = {}) {
    const payload = { ...body, model, stream: true, messages: [...body.messages] };
    delete payload.stream_options;
    delete payload.n;
    if (protocol === 'anthropic') {
      // 这两个字段等同于省略；强制工具选择、并行限制和实际 stop 序列仍保留。
      if (payload.tool_choice === 'auto') delete payload.tool_choice;
      if (Array.isArray(payload.stop) && !payload.stop.length) delete payload.stop;
    }
    if (payload.messages[0]?.role !== 'system') payload.messages.unshift({ role: 'system', content: p.systemPrompt });
    if (payload.max_completion_tokens && !payload.max_tokens) {
      payload.max_tokens = payload.max_completion_tokens;
      delete payload.max_completion_tokens;
    }
    const send = (provider, data) => openResponse(provider, requestSignal => this.transport.request(provider, '/v2/chat/completions', {
      method: 'POST', headers: this.headers(provider), body: JSON.stringify(data), signal: requestSignal,
    }), signal);
    let provider = p, response = await send(provider, payload);
    if (response.status === 401) {
      try {
        await response.body?.cancel();
        signal.throwIfAborted();
        const current = this.store.provider(p.id);
        if (!current.enabled || !sameAccount(p, current)) throw staleRefresh();
        provider = current.accessToken !== p.accessToken ? current : await abortable(this.refresh(current), signal);
        if (!provider.enabled) throw staleRefresh();
        signal.throwIfAborted();
      } catch (error) {
        // 首次对话已经被拒绝；凭据续期不是生成请求。
        throw Object.assign(new HttpError(error.status || 502, error instanceof HttpError ? error.message : 'WorkBuddy 续期连接失败', error instanceof HttpError ? error.code : 'upstream_error'), { noGeneration: true });
      }
      response = await send(provider, payload);
    }
    const highLimit = Number.isFinite(payload.max_tokens) && payload.max_tokens > compatibilityMaxTokens;
    const laterSystem = payload.messages.slice(1).some(message => message.role === 'system');
    if (response.status !== 400 || protocol !== 'anthropic') return { response, model };

    // 仅在 WorkBuddy 明确拒绝且尚无输出时，按已知错误类别做一次 Claude 请求兼容重试。
    const rejection = await upstreamFailure(response, signal);
    const initialShape = requestShape(payload);
    const diagnostic = rejection.upstreamDiagnostic;
    const lowerLimit = highLimit && (!diagnostic || diagnostic === 'output_limit');
    const mergeSystem = laterSystem && (!diagnostic || diagnostic === 'message_roles') && payload.messages.every(message => message.role !== 'system' || typeof message.content === 'string');
    if (!lowerLimit && !mergeSystem) {
      rejection.upstreamMetadata = { upstreamRequestShape: initialShape };
      throw rejection;
    }
    const adjusted = { ...payload };
    const upstreamAdjustment = [];
    if (lowerLimit) {
      adjusted.max_tokens = compatibilityMaxTokens;
      upstreamAdjustment.push('lower_output_limit');
    }
    if (mergeSystem) {
      const content = payload.messages.filter(message => message.role === 'system').map(message => message.content).join('\n\n');
      adjusted.messages = [{ role: 'system', content }, ...payload.messages.filter(message => message.role !== 'system')];
      upstreamAdjustment.push('merge_system_messages');
    }
    const metadata = {
      upstreamAdjustment, ...(lowerLimit ? { upstreamMaxTokens: compatibilityMaxTokens } : {}),
      ...(diagnostic ? { initialUpstreamDiagnostic: diagnostic } : {}),
      initialUpstreamReply: rejection.upstreamReply, initialUpstreamRequestShape: initialShape, upstreamRequestShape: requestShape(adjusted),
    };
    signal.throwIfAborted();
    try { return { response: await send(provider, adjusted), model, metadata }; }
    catch (error) { error.upstreamMetadata = metadata; throw error; }
  }
}
