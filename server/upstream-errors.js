import { HttpError } from './errors.js';
import { abortable } from './upstream.js';

const messages = {
  output_limit: '上游拒绝输出 Token 上限',
  context_limit: '上游上下文超限',
  message_roles: '上游不接受消息角色或顺序',
  tool_parameters: '上游不接受工具声明或参数',
  request_size: '上游拒绝请求大小',
};
const safeCodes = new Set(['bad_request', 'invalid_request_error', 'invalid_argument', 'invalid_parameter', 'invalid_params', 'param_error', 'unsupported_parameter', 'model_not_found', 'validation_error']);
const errorSize = 16 * 1024;
// HTTP 层明确拒绝的请求未进入生成；连接异常、5xx 与流中断仍按不确定处理。
export const rejectedBeforeGeneration = status => [400, 401, 403, 404, 405, 413, 415, 422, 429].includes(status);

function classify(fields) {
  // 只输出固定分类，绝不保留上游消息、参数值或请求正文。
  const detail = fields.flatMap(item => typeof item === 'string' ? [item] : [item?.code, item?.errorCode, item?.errcode, item?.type, item?.param, item?.message, item?.msg])
    .filter(value => typeof value === 'string').join('\n').toLowerCase();
  if (/context[_ -](?:window|length)|maximum context|上下文.{0,12}(?:超|上限)/.test(detail)) return 'context_limit';
  if (/max_(?:(?:completion|output)_)?tokens|(?:max(?:imum)?|limit).{0,20}output tokens|输出.{0,12}(?:超|上限)/.test(detail)) return 'output_limit';
  if (/\brole\b|message_roles?|system messages?|message order|消息角色/.test(detail)) return 'message_roles';
  if (/invalid_tool|tool_(?:choice|calls|use|schema)|parallel_tool_calls|\b(?:tools|input_schema)\b|工具.{0,12}(?:无效|不支持|参数)/.test(detail)) return 'tool_parameters';
  if (/(?:payload|entity|body|request).{0,16}too large|(?:payload|request)[_ -]too[_ -]large|请求体.{0,12}(?:过大|超)/.test(detail)) return 'request_size';
}

function errorCode(fields) {
  for (const item of fields) {
    for (const value of [item?.code, item?.errorCode, item?.error_code, item?.errcode, item?.retcode, item?.type]) {
      if (typeof value === 'string' && safeCodes.has(value.toLowerCase())) return value.toLowerCase();
      const n = typeof value === 'string' && /^-?\d{1,10}$/.test(value) ? Number(value) : value;
      if (Number.isInteger(n) && n !== 0 && Math.abs(n) <= 0x7fffffff) return n;
    }
  }
}

async function describeResponse(response, signal) {
  if (!response.body) return { format: 'empty', bytes: 0 };
  const reader = response.body.getReader();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(500)]);
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await abortable(reader.read(), deadline);
      if (done) break;
      size += value.byteLength;
      if (size > errorSize) return { format: 'over_limit', bytesAtLeast: errorSize + 1 };
      chunks.push(value);
    }
    const text = Buffer.concat(chunks, size).toString('utf8').trim();
    if (!text) return { format: 'empty', bytes: size };
    try {
      const json = JSON.parse(text);
      const fields = [json?.data?.error, json?.data?.data, json?.error, json?.errors?.[0], json?.data, json];
      return { format: 'json', bytes: size, code: errorCode(fields), diagnostic: classify(fields) };
    } catch {
      const html = /^<(?:!doctype\s+html\b|html\b)/i.test(text) || /^text\/html\b/i.test(response.headers.get('content-type') || '');
      return { format: html ? 'html' : 'text', bytes: size, diagnostic: classify([text]) };
    }
  } catch {
    return { format: 'unreadable' };
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function upstreamFailure(response, signal, { inspectBody = false } = {}) {
  const rateLimited = response.status === 429;
  let details;
  if (inspectBody || rateLimited || [400, 413, 415, 422].includes(response.status)) details = await describeResponse(response, signal);
  else await response.body?.cancel().catch(() => {});
  const { diagnostic, ...receipt } = details || {};
  const reason = rateLimited ? '：上游限流或额度受限' : diagnostic ? `：${messages[diagnostic]}` : '';
  const code = receipt.code == null ? '' : `（上游错误码 ${receipt.code}）`;
  const error = new HttpError(response.status, `上游返回 HTTP ${response.status}${reason}${code}`, rateLimited ? 'rate_limit_exceeded' : 'upstream_error');
  error.noGeneration = rejectedBeforeGeneration(response.status);
  if (diagnostic && !rateLimited) error.upstreamDiagnostic = diagnostic;
  if (details) error.upstreamReply = receipt;
  return error;
}
