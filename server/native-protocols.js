import { createHash, randomUUID } from 'node:crypto';
import { HttpError, requireThat } from './errors.js';

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const string = value => typeof value === 'string' && value.length > 0;
const toolName = /^[a-zA-Z0-9_-]{1,64}$/;
const hostedWebSearch = new Set(['web_search', 'web_search_preview', 'web_search_preview_2025_03_11']);
const label = value => typeof value === 'string' ? value.slice(0, 80) : 'unknown';
const argsError = () => new HttpError(502, '上游返回的工具参数无效', 'upstream_error');

function textContent(value) {
  if (typeof value === 'string') return value;
  requireThat(Array.isArray(value) && value.every(part => part && ['input_text', 'output_text', 'text'].includes(part.type) && typeof part.text === 'string'), 'Only text content is supported on native endpoints');
  return value.map(part => part.text).join('');
}

function responsesToolName(name, namespace) {
  requireThat(string(name) && toolName.test(name), 'Invalid Responses tool name');
  if (namespace == null) return name;
  requireThat(typeof namespace === 'string' && /^[a-zA-Z0-9_.-]{1,128}$/.test(namespace), 'Invalid Responses tool namespace');
  // 用稳定且符合 Chat Completions 命名限制的别名区分不同命名空间的同名工具。
  const hash = createHash('sha256').update(JSON.stringify([namespace, name])).digest('hex').slice(0, 16);
  return `${namespace.slice(0, 16).replaceAll('.', '_')}__${name.slice(0, 28)}__${hash}`;
}

function appendCall(messages, id, name, args) {
  requireThat(string(id) && string(name) && toolName.test(name) && typeof args === 'string', 'Invalid tool call in message history');
  if (messages.at(-1)?.role !== 'assistant') messages.push({ role: 'assistant', content: null });
  (messages.at(-1).tool_calls ??= []).push({ id, type: 'function', function: { name, arguments: args } });
}

function responsesMessages(body) {
  const messages = [];
  if (string(body.instructions)) messages.push({ role: 'system', content: body.instructions });
  if (typeof body.input === 'string') messages.push({ role: 'user', content: body.input });
  else {
    requireThat(Array.isArray(body.input), 'Responses input must be a string or array');
    for (const item of body.input) {
      requireThat(object(item), 'Responses input item is invalid');
      switch (item.type) {
        case 'reasoning': case 'web_search_call': break; // 后续对话保留文本，不将历史私有状态或托管工具项发送给上游。
        case 'function_call': appendCall(messages, item.call_id, responsesToolName(item.name, item.namespace), item.arguments); break;
        case 'custom_tool_call':
          requireThat(typeof item.input === 'string', 'Custom tool input must be text');
          appendCall(messages, item.call_id, responsesToolName(item.name, item.namespace), JSON.stringify({ input: item.input }));
          break;
        case 'function_call_output': case 'custom_tool_call_output':
          requireThat(string(item.call_id), 'Tool result call_id is required');
          messages.push({ role: 'tool', tool_call_id: item.call_id, content: textContent(item.output) });
          break;
        case 'message': case undefined:
          requireThat(['system', 'developer', 'user', 'assistant'].includes(item.role), 'Responses input role is invalid');
          messages.push({ role: item.role === 'developer' ? 'system' : item.role, content: textContent(item.content) });
          break;
        default: throw new HttpError(400, `Unsupported Responses input item: ${label(item.type)}`);
      }
    }
  }
  return messages;
}

function anthropicSystem(value) {
  // Claude Code 把 Anthropic 归因元数据放在 system 的开头；不要把它当提示词转发。
  const attribution = /^x-anthropic-billing-header: cc_version=[^;\r\n]{1,100}; cc_entrypoint=[^;\r\n]{1,80};(?:[ \t]*[a-z_][a-z_0-9]*=[^;\r\n]*;)*[ \t]*$/;
  const parts = Array.isArray(value) ? value.map(part => textContent([part])) : [textContent(value)];
  const first = parts[0];
  if (first == null) return '';
  const lineEnd = first.search(/[\r\n]/);
  const firstLine = lineEnd < 0 ? first : first.slice(0, lineEnd);
  if (attribution.test(firstLine)) {
    if (lineEnd < 0) parts.shift();
    else parts[0] = first.slice(lineEnd).replace(/^(?:\r\n|\r|\n)/, '');
  }
  return parts.join('\n');
}

function anthropicMessages(body) {
  requireThat(Array.isArray(body.messages), 'messages must be an array');
  const messages = [], toolChanges = [];
  const lastUser = body.messages.findLastIndex(item => item?.role === 'user');
  if (body.system != null) {
    const content = anthropicSystem(body.system);
    if (content) messages.push({ role: 'system', content });
  }
  for (const [index, item] of body.messages.entries()) {
    requireThat(object(item) && ['user', 'assistant', 'system'].includes(item.role), `Anthropic messages[${index}].role must be user, assistant, or system`);
    if (item.role === 'system') {
      if (item.clear_at === 'next_user_message' && index < lastUser) continue;
      // Claude Code 会在历史中插入系统文本、工具变更或只有配置的空系统消息。
      let content;
      if (Array.isArray(item.content)) {
        const text = [];
        for (const part of item.content) {
          if (['tool_addition', 'tool_removal'].includes(part?.type)) toolChanges.push(part);
          else text.push(textContent([part]));
        }
        content = text.join('\n');
      } else content = textContent(item.content);
      if (content) messages.push({ role: 'system', content });
      continue;
    }
    if (typeof item.content === 'string') { messages.push({ role: item.role, content: item.content }); continue; }
    requireThat(Array.isArray(item.content), 'Message content must be text or an array');
    let current;
    for (const part of item.content) {
      requireThat(object(part), 'Invalid Anthropic content block');
      if (item.role === 'assistant' && ['thinking', 'redacted_thinking'].includes(part.type)) continue;
      if (item.role === 'user' && part.type === 'tool_result') {
        requireThat(string(part.tool_use_id), 'Tool result tool_use_id is required');
        const content = part.content == null ? '' : textContent(part.content);
        messages.push({ role: 'tool', tool_call_id: part.tool_use_id, content: part.is_error === true ? `[Tool execution failed]\n${content}` : content });
        current = undefined;
      } else {
        if (!current) { current = { role: item.role, content: null }; messages.push(current); }
        if (item.role === 'assistant' && part.type === 'tool_use') {
          requireThat(object(part.input), 'Tool input must be an object');
          appendCall(messages, part.id, part.name, JSON.stringify(part.input));
        } else current.content = (current.content ?? '') + textContent([part]);
      }
    }
  }
  return { messages, toolChanges };
}

function anthropicTools(tools, changes) {
  if (!changes.length) return tools;
  const known = new Map();
  for (const tool of tools) {
    requireThat(object(tool) && string(tool.name) && !known.has(tool.name), 'Tool names must be valid and unique');
    known.set(tool.name, tool);
  }
  // Chat Completions 只接受一份工具表；按会话顺序折叠出本轮可用的工具。
  const active = new Map(known);
  for (const change of changes) {
    const tool = change.tool;
    if (tool?.type === 'tool_reference' && string(tool.name)) {
      if (change.type === 'tool_removal') active.delete(tool.name);
      else {
        requireThat(known.has(tool.name), 'Anthropic tool_addition references an undeclared tool');
        active.set(tool.name, known.get(tool.name));
      }
    } else if (change.type === 'tool_addition' && tool?.type === 'tool_definition' && object(tool.definition) && string(tool.definition.name)) {
      known.set(tool.definition.name, tool.definition);
      active.set(tool.definition.name, tool.definition);
    } else throw new HttpError(400, 'Invalid Anthropic tool change');
  }
  return [...active.values()];
}

function* toolDeclarations(tools, anthropic) {
  for (const tool of tools) {
    requireThat(object(tool), 'Invalid tool declaration');
    // 客户端可以声明可选的托管搜索；Chat Completions 代理不执行或模拟该工具。
    if (!anthropic && hostedWebSearch.has(tool.type)) continue;
    if (!anthropic && tool.type === 'namespace') {
      requireThat(string(tool.name) && Array.isArray(tool.tools) && tool.tools.length, 'Responses tool namespace requires a name and tools');
      for (const member of tool.tools) yield { tool: member, namespace: tool.name };
    } else yield { tool };
  }
}

function mapTools(body, protocol, declarations) {
  const anthropic = protocol === 'anthropic', toolRefs = new Map(), tools = [];
  for (const { tool, namespace } of toolDeclarations(declarations, anthropic)) {
    requireThat(object(tool), 'Invalid tool declaration');
    const { name, description } = tool;
    const type = tool.type ?? (namespace ? 'function' : undefined);
    const isCustom = !anthropic && type === 'custom';
    requireThat(anthropic ? ((!type || type === 'custom') && object(tool.input_schema)) : (type === 'function' || isCustom), `Unsupported ${anthropic ? 'Anthropic' : 'Responses'} tool type: ${label(type)}`);
    const alias = anthropic ? name : responsesToolName(name, namespace);
    requireThat(string(alias) && toolName.test(alias) && !toolRefs.has(alias), 'Tool names must be valid and unique');
    toolRefs.set(alias, { name, namespace, isCustom });
    const fn = { name: alias, ...(typeof description === 'string' ? { description } : {}) };
    if (isCustom) {
      // Chat Completions 只接受结构化函数；把客户端自定义工具的原文放在 input 字段。
      fn.parameters = { type: 'object', properties: { input: { type: 'string', description: 'The complete raw input for this tool.' } }, required: ['input'], additionalProperties: false };
    } else {
      const schema = anthropic ? tool.input_schema : tool.parameters;
      if (object(schema)) fn.parameters = schema;
      if (!anthropic && typeof tool.strict === 'boolean') fn.strict = tool.strict;
    }
    tools.push({ type: 'function', function: fn });
  }
  const rawChoice = body.tool_choice;
  let choice, parallel = body.parallel_tool_calls;
  if (rawChoice != null) {
    const type = typeof rawChoice === 'string' ? rawChoice : rawChoice.type;
    requireThat(anthropic || !hostedWebSearch.has(type), 'Hosted web_search is not available through this proxy');
    if (type === 'auto' || type === 'none') choice = type;
    else if (type === (anthropic ? 'any' : 'required')) choice = 'required';
    else if (anthropic ? type === 'tool' : ['function', 'custom'].includes(type)) {
      const name = anthropic ? rawChoice.name : responsesToolName(rawChoice.name, rawChoice.namespace);
      requireThat(toolRefs.has(name), 'tool_choice references an undeclared tool');
      choice = { type: 'function', function: { name } };
    } else throw new HttpError(400, 'Unsupported tool_choice');
    if (anthropic && rawChoice.disable_parallel_tool_use === true) parallel = false;
  }
  requireThat(tools.length || choice == null || choice === 'auto' || choice === 'none', 'tool_choice requires tools');
  return { toolRefs, fields: tools.length ? { tools, ...(choice == null ? {} : { tool_choice: choice }), ...(typeof parallel === 'boolean' ? { parallel_tool_calls: parallel } : {}) } : {} };
}

export function nativeRequest(body, protocol, { count = false } = {}) {
  requireThat(object(body), 'Request body must be an object');
  requireThat(string(body.model), 'model is required');
  requireThat(body.stream === undefined || typeof body.stream === 'boolean', 'stream must be a boolean');
  const anthropic = protocol === 'anthropic';
  if (anthropic && !count) requireThat(Number.isInteger(body.max_tokens) && body.max_tokens > 0, 'max_tokens is required');
  if (!anthropic) requireThat(!body.previous_response_id && !body.conversation && !body.background, 'This proxy requires the full conversation in input');
  requireThat(body.tools == null || Array.isArray(body.tools), 'tools must be an array');
  const { messages, toolChanges } = anthropic ? anthropicMessages(body) : { messages: responsesMessages(body) };
  requireThat(messages.length <= 10000 && messages.some(message => message.role !== 'system'), 'At least one conversation message is required');
  const declarations = body.tools ?? [];
  const { toolRefs, fields } = mapTools(body, protocol, anthropic ? anthropicTools(declarations, toolChanges) : declarations);
  const chat = { model: body.model, messages, stream: body.stream === true, ...fields };
  if (!count) {
    const maxTokens = body.max_output_tokens ?? body.max_tokens;
    if (Number.isFinite(maxTokens)) chat.max_tokens = maxTokens;
    for (const field of ['temperature', 'top_p']) if (body[field] !== undefined) chat[field] = body[field];
    const stop = anthropic ? body.stop_sequences : body.stop;
    if (stop !== undefined) chat.stop = stop;
    if (chat.stream) chat.stream_options = { include_usage: true };
  }
  return { chat, native: { protocol, model: body.model, toolRefs } };
}

export function estimateInputTokens({ messages, tools = [] }) {
  // 上游没有统一 tokenizer，按文本大小估算；不消耗上游额度，也不写入计费统计。
  let units = 0;
  for (const char of JSON.stringify({ messages, tools })) units += char.codePointAt(0) <= 0x7f ? 1 : 4;
  return Math.ceil(units / 4) + messages.length * 3;
}

export function nativeError(protocol, status, message, code, requestId) {
  const error = { message, type: code };
  if (protocol !== 'anthropic') return { error };
  error.type = ({ 400: 'invalid_request_error', 401: 'authentication_error', 403: 'permission_error', 404: 'not_found_error', 405: 'invalid_request_error', 413: 'request_too_large', 415: 'invalid_request_error', 429: 'rate_limit_error', 503: 'overloaded_error', 529: 'overloaded_error' })[status] || 'api_error';
  return { type: 'error', error, ...(requestId ? { request_id: requestId } : {}) };
}

export function responseIds() {
  const suffix = randomUUID().replaceAll('-', '');
  return { response: `resp_${suffix}`, message: `msg_${suffix}`, suffix, created: Math.floor(Date.now() / 1000) };
}

export function responseMeta({ model }, ids) {
  return { id: ids.response, object: 'response', created_at: ids.created, model, status: 'in_progress', error: null, incomplete_details: null, output: [], usage: null };
}

export function messageUsage(usage) {
  return { input_tokens: usage?.prompt_tokens ?? 0, output_tokens: usage?.completion_tokens ?? 0 };
}

function parseArgs(value) {
  try { return JSON.parse(value); } catch { return null; }
}

export function nativeResponse(chat, context, ids = responseIds()) {
  const choice = chat.choices.find(c => (c.index ?? 0) === 0) ?? chat.choices[0];
  const message = choice.message;
  const text = typeof message?.content === 'string' ? message.content : '';
  const tools = message?.tool_calls ?? [];
  const usage = messageUsage(chat.usage);
  const reason = choice.finish_reason;
  const incomplete = reason === 'length' ? 'max_output_tokens' : reason === 'content_filter' ? 'content_filter' : null;
  const isAnthropic = context.protocol === 'anthropic', status = incomplete ? 'incomplete' : 'completed';
  const calls = tools.flatMap((tool, i) => {
    const id = string(tool.id) ? tool.id : `call_${ids.suffix}_${i}`;
    const name = tool.function?.name, args = tool.function?.arguments;
    if (!string(name) || typeof args !== 'string') { if (incomplete) return []; throw argsError(); }
    if (isAnthropic) {
      const input = parseArgs(args);
      if (!object(input)) { if (incomplete) return []; throw argsError(); }
      return [{ type: 'tool_use', id, name, input }];
    }
    const ref = context.toolRefs.get(name);
    const target = { name: ref?.name ?? name, ...(ref?.namespace ? { namespace: ref.namespace } : {}) };
    if (ref?.isCustom) {
      const input = parseArgs(args)?.input;
      if (typeof input !== 'string') { if (incomplete) return []; throw argsError(); }
      return [{ id: `ctc_${ids.suffix}_${i}`, type: 'custom_tool_call', call_id: id, ...target, input, status }];
    }
    return [{ id: `fc_${ids.suffix}_${i}`, type: 'function_call', call_id: id, ...target, arguments: args, status }];
  });
  if (isAnthropic) {
    const stopReason = reason === 'length' ? 'max_tokens' : reason === 'content_filter' ? 'refusal' : calls.length ? 'tool_use' : 'end_turn';
    return {
      id: ids.message, type: 'message', role: 'assistant', model: context.model,
      content: [...(text || !calls.length ? [{ type: 'text', text }] : []), ...calls], stop_reason: stopReason, stop_sequence: null, usage,
    };
  }
  return {
    ...responseMeta(context, ids), status, incomplete_details: incomplete ? { reason: incomplete } : null,
    output: [...(text || !calls.length ? [{ id: ids.message, type: 'message', status, role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }] : []), ...calls],
    output_text: text,
    usage: { ...usage, input_tokens_details: { cached_tokens: chat.usage?.prompt_tokens_details?.cached_tokens ?? 0 }, output_tokens_details: { reasoning_tokens: chat.usage?.completion_tokens_details?.reasoning_tokens ?? 0 }, total_tokens: chat.usage?.total_tokens ?? usage.input_tokens + usage.output_tokens },
  };
}
