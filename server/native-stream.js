import { messageUsage, nativeError, nativeResponse, responseIds, responseMeta } from './native-protocols.js';

export function createNativeStream(context) {
  const ids = responseIds(), anthropic = context.protocol === 'anthropic';
  let frames = [], sequence = 0, started = false, textStarted = false;
  const emit = (type, body) => {
    const data = anthropic ? { type, ...body } : { type, sequence_number: sequence++, ...body };
    frames.push(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  function start(usage) {
    if (started) return;
    started = true;
    if (anthropic) {
      emit('message_start', { message: { id: ids.message, type: 'message', role: 'assistant', model: context.model, content: [], stop_reason: null, stop_sequence: null, usage: messageUsage(usage) } });
    } else {
      const response = responseMeta(context, ids);
      emit('response.created', { response });
      emit('response.in_progress', { response });
    }
  }
  const location = { item_id: ids.message, output_index: 0, content_index: 0 };
  function startText() {
    textStarted = true;
    if (anthropic) emit('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    else {
      emit('response.output_item.added', { output_index: 0, item: { id: ids.message, type: 'message', role: 'assistant', content: [], status: 'in_progress' } });
      emit('response.content_part.added', { ...location, part: { type: 'output_text', text: '', annotations: [] } });
    }
  }
  function textDelta(text) {
    if (!textStarted) startText();
    if (!text) return;
    if (anthropic) emit('content_block_delta', { index: 0, delta: { type: 'text_delta', text } });
    else emit('response.output_text.delta', { ...location, delta: text, logprobs: [] });
  }
  function take() {
    const output = frames.join('');
    frames = [];
    return output;
  }
  return {
    accept(chunk) {
      start(chunk.usage);
      const text = chunk.choices?.find(c => (c.index ?? 0) === 0)?.delta?.content;
      if (typeof text === 'string' && text.length) textDelta(text);
    },
    take,
    finish(chat) {
      const result = nativeResponse(chat, context, ids);
      start(chat.usage);
      // 正文实时转发；工具参数等名称和各段参数汇总完整后再按协议输出。
      if (anthropic) {
        for (const [index, block] of result.content.entries()) {
          if (block.type === 'text') { if (!textStarted) textDelta(block.text); }
          else {
            emit('content_block_start', { index, content_block: { ...block, input: {} } });
            emit('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } });
          }
          emit('content_block_stop', { index });
        }
        emit('message_delta', { delta: { stop_reason: result.stop_reason, stop_sequence: result.stop_sequence }, usage: result.usage });
        emit('message_stop', {});
      } else {
        for (const [index, item] of result.output.entries()) {
          if (item.type === 'message') {
            const part = item.content[0];
            if (!textStarted) textDelta(part.text);
            emit('response.output_text.done', { ...location, text: part.text, logprobs: [] });
            emit('response.content_part.done', { ...location, part });
          } else {
            const field = item.type === 'function_call' ? 'arguments' : 'input';
            const event = item.type === 'function_call' ? 'response.function_call_arguments' : 'response.custom_tool_call_input';
            const position = { item_id: item.id, output_index: index };
            emit('response.output_item.added', { output_index: index, item: { ...item, [field]: '', status: 'in_progress' } });
            if (item[field]) emit(`${event}.delta`, { ...position, delta: item[field] });
            emit(`${event}.done`, { ...position, name: item.name, ...(item.namespace ? { namespace: item.namespace } : {}), [field]: item[field] });
          }
          emit('response.output_item.done', { output_index: index, item });
        }
        emit(`response.${result.status}`, { response: result });
      }
      return take();
    },
    fail(status, message, code) {
      // 未写出的事件不与失败事件一起提交，避免客户端把部分工具误认为成功。
      frames = [];
      if (anthropic) emit('error', { error: nativeError('anthropic', status, message, code).error });
      else emit('error', { message, code, param: null });
      return take();
    },
  };
}
