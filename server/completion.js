import { randomUUID } from 'node:crypto';
import { HttpError } from './errors.js';

const numeric = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

// 只保留 usage 内的数值与布尔值，不收集提示词、输出正文或额外字符串。
function usageNumbers(value, depth = 0) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 3) return null;
  const output = {};
  for (const [key, item] of Object.entries(value).slice(0, 80)) {
    if (!/^[a-z][a-z0-9_]{0,79}$/i.test(key) || ['constructor', 'prototype', '__proto__'].includes(key)) continue;
    if ((typeof item === 'number' && Number.isFinite(item)) || typeof item === 'boolean') output[key] = item;
    else if (item && typeof item === 'object') {
      const child = usageNumbers(item, depth + 1);
      if (child && Object.keys(child).length) output[key] = child;
    }
  }
  return output;
}

export function usageFields(usage) {
  const prompt = usage?.prompt_tokens_details || usage?.input_tokens_details;
  const completion = usage?.completion_tokens_details || usage?.output_tokens_details;
  const promptTokens = numeric(usage?.prompt_tokens ?? usage?.input_tokens);
  const cachedTokens = numeric(prompt?.cached_tokens ?? usage?.cache_read_input_tokens ?? usage?.prompt_cache_hit_tokens);
  return {
    promptTokens, completionTokens: numeric(usage?.completion_tokens ?? usage?.output_tokens),
    totalTokens: numeric(usage?.total_tokens), reasoningTokens: numeric(completion?.reasoning_tokens),
    cachedTokens, cacheWriteTokens: numeric(prompt?.cache_write_tokens ?? usage?.cache_creation_input_tokens),
    cacheHitRate: cachedTokens != null && promptTokens > 0 ? cachedTokens / promptTokens : null,
    inputAudioTokens: numeric(prompt?.audio_tokens), inputImageTokens: numeric(prompt?.image_tokens),
    outputAudioTokens: numeric(completion?.audio_tokens),
    acceptedPredictionTokens: numeric(completion?.accepted_prediction_tokens), rejectedPredictionTokens: numeric(completion?.rejected_prediction_tokens),
    cost: numeric(usage?.cost), upstreamCost: numeric(usage?.cost_details?.upstream_inference_cost),
    inputCost: numeric(usage?.cost_details?.upstream_inference_prompt_cost ?? usage?.cost_details?.upstream_inference_input_cost),
    outputCost: numeric(usage?.cost_details?.upstream_inference_completions_cost ?? usage?.cost_details?.upstream_inference_output_cost),
    credit: numeric(usage?.credit), usageDetails: usageNumbers(usage),
  };
}

// 完整事件分隔配合流式解码，避免 UTF-8 字符被网络分块截断。
export async function consumeSse(body, onEvent, onChunk, onDone) {
  if (!body) throw new HttpError(502, '上游返回空响应', 'upstream_error');
  const decoder = new TextDecoder();
  let buffer = '', completed = false;
  const choices = new Map();
  const event = block => {
    const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n').trim();
    if (!data) return;
    if (data === '[DONE]') {
      if (!choices.size || [...choices.values()].some(finished => !finished)) throw new HttpError(502, '上游流式响应没有完整结果', 'upstream_error');
      completed = true; onDone?.(); return;
    }
    let json;
    try { json = JSON.parse(data); } catch { throw new HttpError(502, '上游流式数据格式无效', 'upstream_error'); }
    if (!json || typeof json !== 'object' || Array.isArray(json) || (json.choices !== undefined && (!Array.isArray(json.choices) || json.choices.some(c => !c || typeof c !== 'object')))) throw new HttpError(502, '上游流式事件无效', 'upstream_error');
    if (json.error || (json.code != null && Number(json.code) !== 0 && !json.choices)) throw new HttpError(502, '上游返回业务错误', 'upstream_error');
    for (const c of json.choices || []) choices.set(c.index ?? 0, Boolean(c.finish_reason) || choices.get(c.index ?? 0) || false);
    onEvent(json);
  };
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    buffer = buffer.replace(/\r\n/g, '\n');
    if (buffer.length > 8 * 1024 * 1024) throw new HttpError(502, '上游事件过大', 'upstream_error');
    let end;
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      event(buffer.slice(0, end)); buffer = buffer.slice(end + 2);
      if (completed) break;
    }
    if (onChunk) await onChunk(chunk);
    // [DONE] 是协议结束标记，无需继续等待上游关闭连接。
    if (completed) return;
  }
  buffer += decoder.decode();
  if (buffer.trim()) event(buffer.replace(/\r\n/g, '\n'));
  if (!completed && (!choices.size || [...choices.values()].some(finished => !finished))) throw new HttpError(502, '上游流式响应中断', 'upstream_error');
}

export function createCompletion(model) {
  const choices = new Map();
  const output = { id: 'chatcmpl-' + randomUUID(), object: 'chat.completion', created: Math.floor(Date.now() / 1000), model, choices: [], usage: null };
  let size = 0;
  return {
    accept(json) {
      size += JSON.stringify(json).length;
      if (size > 32 * 1024 * 1024) throw new HttpError(502, '聚合响应超过 32 MB', 'upstream_error');
      if (json.id) output.id = json.id;
      if (json.model) output.model = json.model;
      if (json.created) output.created = json.created;
      if (json.usage) output.usage = json.usage;
      for (const part of json.choices || []) {
        const index = part.index ?? 0;
        if (!choices.has(index)) choices.set(index, { index, message: { role: 'assistant', content: '' }, finish_reason: null, tools: new Map() });
        const choice = choices.get(index), delta = part.delta || {};
        if (typeof delta.content === 'string') choice.message.content += delta.content;
        if (typeof delta.reasoning_content === 'string') choice.message.reasoning_content = (choice.message.reasoning_content || '') + delta.reasoning_content;
        for (const tool of delta.tool_calls || []) {
          const i = tool.index ?? 0;
          if (!choice.tools.has(i)) choice.tools.set(i, { id: '', type: 'function', function: { name: '', arguments: '' } });
          const target = choice.tools.get(i);
          if (tool.id) target.id = tool.id;
          if (tool.type) target.type = tool.type;
          if (tool.function?.name) target.function.name += tool.function.name;
          if (tool.function?.arguments) target.function.arguments += tool.function.arguments;
        }
        if (part.finish_reason) choice.finish_reason = part.finish_reason;
      }
    },
    result() {
      output.choices = [...choices.values()].sort((a, b) => a.index - b.index).map(({ tools, ...choice }) => {
        if (tools.size) { choice.message.tool_calls = [...tools.entries()].sort((a, b) => a[0] - b[0]).map(([, tool]) => tool); if (!choice.message.content) choice.message.content = null; }
        choice.finish_reason ||= 'stop';
        return choice;
      });
      if (!output.choices.length) throw new HttpError(502, '上游响应没有有效内容', 'upstream_error');
      return output;
    },
  };
}
