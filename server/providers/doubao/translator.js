import { HttpError } from '../../errors.js';

const encoder = new TextEncoder();
const riskCodes = new Set([710022002, 710022004]);
const terminal = new Set(['stop', 'length', 'content_filter', 'safety', 'recitation', 'tool_calls', 'function_call']);
const sse = value => encoder.encode(`data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`);

function completionChunk(model, delta = {}, finishReason = null) {
  return {
    id: 'chatcmpl-doubao', object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
}

export function doubaoError(input = {}) {
  const event = typeof input.event === 'string' ? input.event : '';
  const rawCode = input.error_code ?? input.code;
  const code = Number(rawCode);
  if (event === 'gateway-error') return { status: 401, code: 'authentication_error', message: '豆包登录态已失效，请更新桌面版 Cookie' };
  if (riskCodes.has(code)) return { status: 429, code: 'rate_limit_exceeded', message: `豆包风控或频率限制（错误码 ${code}）` };
  if (code === 710012001) return { status: 401, code: 'authentication_error', message: '豆包登录态已过期，请更新桌面版 Cookie' };
  if (code === 710022003) return { status: 503, code: 'upstream_error', message: '豆包服务暂时不可用，请稍后重试' };
  const safeCode = rawCode != null && /^\d{1,20}$/.test(String(rawCode)) ? String(rawCode) : '未知';
  return { status: 502, code: 'upstream_error', message: `豆包上游返回错误（错误码 ${safeCode}）` };
}

function errorFor(input) {
  const info = doubaoError(input);
  return new HttpError(info.status, info.message, info.code);
}

function addText(target, field, text) {
  if (typeof text === 'string' && text) target[field] = (target[field] || '') + text;
}

function visitBlock(block, state, output) {
  if (!block || typeof block !== 'object') return;
  if (block.block_type === 10040) {
    const text = block.content?.text_block?.text;
    if (typeof text === 'string' && text) addText(output, 'reasoning_content', text);
    if (block.is_finish === true || block.is_finish === 1) state.thinking = false;
    else if (block.is_finish === false || block.is_finish === 0) state.thinking = true;
    // 没有结束标记时，用成对的空块界定思考区间。
    else if (block.is_finish == null && !text) state.thinking = !state.thinking;
    return;
  }
  if (block.block_type === 10000) addText(output, state.thinking ? 'reasoning_content' : 'content', block.content?.text_block?.text);
}
function visitContent(value, state, output, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 6) return;
  if (Array.isArray(value.content_block)) {
    for (const block of value.content_block) visitBlock(block, state, output);
  }
  if (typeof value.text === 'string') addText(output, state.thinking ? 'reasoning_content' : 'content', value.text);
}

export function textDelta(json, state = { thinking: false }) {
  const output = {};
  if (typeof json.text === 'string' && json.text) addText(output, state.thinking ? 'reasoning_content' : 'content', json.text);
  visitContent(json.content, state, output);
  for (const event of Array.isArray(json.events) ? json.events : []) {
    if (/^(STREAM_)?ERROR$/i.test(event?.event_type || event?.event || '')) throw errorFor(event);
  }
  for (const patch of Array.isArray(json.patch_op) ? json.patch_op : []) {
    const value = patch?.patch_value;
    visitContent(value, state, output);
    visitContent(patch, state, output);
    for (const raw of [value?.content, patch?.content]) {
      if (typeof raw !== 'string' || !raw.trim()) continue;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') visitContent(parsed, state, output);
      } catch { /* 非文本增量忽略。 */ }
    }
  }
  if (json.data && typeof json.data === 'object') visitContent(json.data, state, output);
  return output;
}

function terminalReason(value) {
  if (!value) return null;
  const reason = typeof value === 'object'
    ? value.finish_reason ?? value.reason ?? value.stop_reason ?? value.message_status ?? value.status
    : value;
  if (reason === 2 || reason === '2' || reason === 'stop' || reason === 'completed') return 'stop';
  if (reason === 1 || reason === '1' || reason === 'length') return 'stop';
  if (typeof reason === 'string' && terminal.has(reason)) return reason === 'safety' || reason === 'recitation' ? 'content_filter' : reason;
  return null;
}

function hasSafeTerminal(json) {
  return terminalReason(json?.finish_reason) || terminalReason(json?.finish) || terminalReason(json?.data?.finish_reason)
    || terminalReason(json?.data?.finish) || terminalReason(json?.message?.finish) || terminalReason(json?.data?.message?.finish);
}

function upstreamError(json, event) {
  const embedded = Array.isArray(json.events) ? json.events.find(value => /ERROR$/i.test(value?.event_type || value?.event || '')) : null;
  const raw = embedded || json;
  return raw && typeof raw === 'object' && (event === 'gateway-error' || event === 'STREAM_ERROR' || raw.error_code != null)
    ? errorFor({ ...raw, ...(event ? { event } : {}) })
    : null;
}

export class DoubaoSseTranslator {
  constructor(body, model) {
    if (!body) throw new HttpError(502, '豆包上游返回空响应', 'upstream_error');
    this.reader = body.getReader(); this.model = model; this.decoder = new TextDecoder();
    this.raw = ''; this.queue = []; this.done = false; this.gotText = false; this.gotReasoning = false; this.sourceDone = false;
    this.finished = false; this.finishReason = 'stop'; this.state = { thinking: false }; this.size = 0;
    this.controller = null;
  }
  decode(value) {
    if (!value?.byteLength) return;
    this.size += value.byteLength;
    if (this.size > 16 * 1024 * 1024) throw new HttpError(502, '豆包上游事件过大', 'upstream_error');
    this.raw += this.decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let end;
    while ((end = this.raw.indexOf('\n\n')) >= 0) {
      const block = this.raw.slice(0, end); this.raw = this.raw.slice(end + 2);
      this.parseBlock(block);
    }
  }
  finish(message) {
    if (message) throw message;
    this.done = true; this.sourceDone = true;
    this.raw += this.decoder.decode().replace(/\r\n/g, '\n');
    if (this.raw.trim()) this.parseBlock(this.raw);
    this.raw = '';
  }
  parseBlock(block) {
    block = block.replace(/\r\n/g, '\n');
    let event = '', data = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
    }
    const payload = data.join('\n').trim();
    if (!payload || payload === '[DONE]') return;
    let json;
    try { json = JSON.parse(payload); } catch { throw new HttpError(502, '豆包上游事件格式无效', 'upstream_error'); }
    if (!json || typeof json !== 'object' || Array.isArray(json)) throw new HttpError(502, '豆包上游事件无效', 'upstream_error');
    const error = upstreamError(json, event);
    if (error) throw error;
    if (event === 'SSE_ACK') return;
    const delta = textDelta(json, this.state);
    this.finishReason = hasSafeTerminal(json) || this.finishReason;
    if (typeof delta.content === 'string' && delta.content) this.gotText = true;
    if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) this.gotReasoning = true;
    if (delta.content || delta.reasoning_content) this.queue.push(sse(completionChunk(this.model, { role: 'assistant', ...delta })));
  }
  async complete() {
    if (this.finished) return;
    if (this.done) {
      if (!this.gotText && !this.gotReasoning) {
        if (this.sourceDone) throw new HttpError(502, '豆包上游未返回有效对话内容', 'upstream_error');
        return;
      }
      this.queue.push(sse(completionChunk(this.model, {}, this.finishReason)), sse('[DONE]'));
      this.finished = true;
      return;
    }
    const item = await this.reader.read();
    if (item.done) this.finish();
    else this.decode(item.value);
    return this.complete();
  }
  async next() {
    while (!this.queue.length && !this.finished) {
      await this.complete();
      if (!this.queue.length && this.finished) break;
    }
    return this.queue.shift();
  }
  hasOutput() { return this.gotText || this.gotReasoning; }
  cancel() { this.done = true; return this.reader.cancel().catch(() => {}); }
}
