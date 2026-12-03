import { randomUUID } from 'node:crypto';
import { HttpError } from '../../errors.js';
import { abortable } from '../../upstream.js';
import { cookieMap } from './config.js';
import { DoubaoSseTranslator } from './translator.js';

export function textParts(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const part of content) {
    if (part?.type !== 'text' || typeof part.text !== 'string') throw new HttpError(400, '豆包渠道当前仅支持纯文本对话', 'unsupported_content');
    parts.push(part.text);
  }
  return parts.join('\n');
}

function messageText(message) {
  if (!message || ['user', 'assistant', 'system'].includes(message.role)) return textParts(message?.content);
  if (message?.content === undefined || message?.content === null) return '';
  throw new HttpError(400, '豆包渠道当前仅支持文本对话，不支持工具调用或多模态内容', 'unsupported_content');
}

export function promptFromMessages(messages) {
  const system = [], turns = [];
  let prompt = '';
  for (const message of messages) {
    const content = messageText(message);
    if (!content.trim()) continue;
    if (message.role === 'system') system.push(content.trim());
    else if (message.role === 'user') { turns.push(`用户：${content.trim()}`); prompt = content.trim(); }
    else if (message.role === 'assistant') turns.push(`助手：${content.trim()}`);
  }
  if (!prompt) throw new HttpError(400, '豆包渠道需要至少一条非空用户消息');
  if (!system.length && turns.length === 1) return prompt;
  return `${system.length ? `系统指令：\n${system.join('\n\n')}\n\n` : ''}${turns.length > 1 ? `此前的对话：\n${turns.slice(0, -1).join('\n\n')}\n\n` : ''}当前用户消息：\n${prompt}`;
}

function contentBlock(text) {
  return {
    block_type: 10000,
    content: { text_block: { text, icon_url: '', icon_url_dark: '', summary: '' }, pc_event_block: '' },
    block_id: randomUUID(), parent_id: '', meta_info: [], append_fields: [], is_finish: true, patch_type: 2,
  };
}

export function completionPayload(p, text) {
  return {
    client_meta: {
      local_conversation_id: `local_${randomUUID().replaceAll('-', '').slice(0, 16)}`, conversation_id: '',
      bot_id: p.botId, last_section_id: '', last_message_index: 0,
    },
    messages: [{ local_message_id: randomUUID(), content_block: [contentBlock(text)], message_status: 0 }],
    option: {
      send_message_scene: '', create_time_ms: 0, collect_id: '', is_audio: false, answer_with_suggest: true,
      tts_switch: false, need_deep_think: p.deepThink ? 1 : 0, click_clear_context: false, from_suggest: false,
      is_regen: false, is_replace: false, disable_sse_cache: false, select_text_action: '', resend_for_regen: false,
      scene_type: 0, unique_key: randomUUID(), start_seq: 0, need_create_conversation: true,
      conversation_init_option: { need_ack_conversation: true }, regen_query_id: [], edit_query_id: [],
      regen_instruction: '', no_replace_for_regen: false, message_from: 0, shared_app_name: '', action_bar_skill_id: 0,
      sse_recv_event_options: { support_chunk_delta: true }, is_ai_playground: false,
    },
    chat_ability: {},
    ext: {
      use_deep_think: p.deepThink ? '1' : '0', fp: p.fp, use_submit_pipeline: '1',
      commerce_credit_config_enable: '0', sub_conv_firstmet_type: '1',
    },
  };
}

export function securityParams(p, cookies, uuid = randomUUID()) {
  const values = {
    aid: '582478', real_aid: '582478', device_id: p.deviceId, tea_uuid: p.deviceId, web_id: p.webId,
    device_platform: 'web', language: 'zh', region: 'CN', sys_region: 'CN', pkg_type: 'release_version',
    version_code: String(p.versionCode), pc_version: p.pcVersion, chromium_version: p.chromiumVersion,
    client_platform: 'pc_client', runtime: 'web', runtime_version: p.runtimeVersion, samantha_web: '1',
    'use-olympus-account': '1', fp: p.fp, web_tab_id: uuid,
  };
  if (cookies.get('msToken')) values.msToken = cookies.get('msToken');
  return values;
}

export class DoubaoAdapter {
  constructor(transport) { this.transport = transport; }

  async chat(p, body, model, signal) {
    const cookie = String(p.cookie || '').replace(/[\r\n\x00]/g, '').trim(), cookies = cookieMap(cookie);
    if (!cookies.has('sessionid') || !cookies.has('ttwid') || (!cookies.has('passport_csrf_token') && !cookies.has('passport_csrf_token_default'))) {
      const error = new HttpError(401, '豆包 Cookie 无效或缺少登录字段，请重新登录桌面版并导入', 'authentication_error');
      error.noGeneration = true; throw error;
    }
    const prompt = promptFromMessages(body.messages);
    const query = new URLSearchParams(securityParams(p, cookies)), payload = completionPayload(p, prompt);

    let timer;
    const controller = new AbortController();
    const combined = AbortSignal.any([signal, controller.signal]);
    const arm = ms => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(new HttpError(504, '豆包上游响应超时', 'upstream_timeout')), Math.max(1, ms));
      timer.unref?.();
    };
    const headers = { 'content-type': 'text/event-stream; charset=utf-8' };
    const firstDeadline = Date.now() + (p.firstTokenTimeoutMs || 60000);
    let reader, translator, ready = false;
    try {
      arm(p.headerTimeoutMs || 15000);
      const source = await abortable(this.transport.request(p, '/chat/completion?' + query, {
        method: 'POST',
        signal: combined,
        headers: {
          Accept: 'text/event-stream', 'Content-Type': 'application/json', Origin: 'https://www.doubao.com',
          Referer: 'https://www.doubao.com/chat', Cookie: cookie,
          'x-tt-passport-csrf-token': cookies.get('passport_csrf_token') || cookies.get('passport_csrf_token_default') || '',
        },
        body: JSON.stringify(payload),
      }), combined);
      clearTimeout(timer);
      if (!source.ok) {
        source.body?.cancel().catch(() => {});
        return { response: source, model };
      }
      if (!(source.headers.get('content-type') || '').includes('text/event-stream')) {
        await source.body?.cancel().catch(() => {});
        throw new HttpError(502, '豆包上游未返回事件流', 'upstream_error');
      }

      // 先确认首个真实正文/思考增量再交给网关，保持原有渠道自动切换语义。
      reader = source.body.getReader();
      translator = new DoubaoSseTranslator({ getReader: () => reader }, model);
      const buffered = [];
      let bytes = 0;
      while (!translator.hasOutput()) {
        arm(Math.min(firstDeadline - Date.now(), p.idleTimeoutMs || 30000));
        const item = await abortable(reader.read(), combined);
        if (item.done) { translator.finish(); break; }
        bytes += item.value.byteLength;
        if (bytes > 16 * 1024 * 1024) throw new HttpError(502, '豆包首个正文事件过大', 'upstream_error');
        translator.decode(item.value);
        buffered.push(...translator.queue.splice(0));
      }
      if (!translator.hasOutput()) throw new HttpError(502, '豆包上游未返回有效对话内容', 'upstream_error');
      ready = true;
      buffered.push(...translator.queue.splice(0));

      const output = new ReadableStream({
        async pull(outputController) {
          try {
            signal.throwIfAborted();
            if (buffered.length) { outputController.enqueue(buffered.shift()); return; }
            arm(p.idleTimeoutMs || 30000);
            await abortable(translator.complete(), combined);
            clearTimeout(timer);
            buffered.push(...translator.queue.splice(0));
            if (buffered.length) outputController.enqueue(buffered.shift());
            else if (translator.finished) outputController.close();
            else throw new HttpError(502, '豆包上游返回不完整', 'upstream_error');
          } catch (error) {
            clearTimeout(timer);
            controller.abort();
            await reader.cancel().catch(() => {});
            outputController.error(error);
          }
        },
        cancel() { clearTimeout(timer); controller.abort(); return reader.cancel().catch(() => {}); },
      });
      return { response: new Response(output, { status: source.status, headers }), model };
    } catch (error) {
      clearTimeout(timer);
      controller.abort();
      reader?.cancel().catch(() => {});
      if (signal.aborted) throw signal.reason;
      if (!ready) error.noGeneration = true;
      throw error;
    }
  }
}
