import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdapters } from '../server/providers/index.js';
import { Transport } from '../server/transport.js';
import { consumeSse } from '../server/completion.js';
import { fixture, request, setupToken, clientKey, sse } from './helpers.js';

const cookie = [
  'sessionid=fixture-session-value',
  'ttwid=fixture-ttwid-value',
  'passport_csrf_token=fixture-csrf-value',
  'msToken=fixture-ms-token-value',
].join('; ');
const partialCookie = 'sessionid=fixture-session-value; ttwid=fixture-ttwid-value';
const validCookie = 'sessionid=fixture-session-value; ttwid=fixture-ttwid-value; passport_csrf_token=fixture-csrf-value';
const secretParts = ['fixture-session-value', 'fixture-ttwid-value', 'fixture-csrf-value', 'fixture-ms-token-value'];
const base = { type: 'doubao', name: '豆包测试', cookie, enabled: true };

async function admin(app) {
  const setup = await request(app, '/api/setup', { method: 'POST', body: { password: 'fixture-doubao-password', setupToken } });
  assert.equal(setup.statusCode, 200);
  return { cookie: setup.headers['set-cookie'].split(';')[0] };
}

function fakeTransport(t, reply) {
  const calls = [];
  const transport = new Transport(async (url, options) => {
    calls.push({ url, options });
    return typeof reply === 'function' ? reply(calls.length, url, options) : reply;
  });
  t.after(() => transport.close());
  return { transport, calls };
}

function rawStream(events) {
  return sse(events.map(event => `${event}\n\n`));
}

async function openAiEvents(response) {
  const items = [];
  await consumeSse(response.body, json => items.push(json));
  return items;
}

test('豆包渠道只接受完整桌面 Cookie，公开响应不回显凭据', async t => {
  const { app, store } = fixture(t);
  const headers = await admin(app);
  const bootstrap = await request(app, '/api/bootstrap', { headers });
  const type = bootstrap.json.types.find(type => type.type === 'doubao');
  assert.ok(type);
  assert.equal(type.defaults.baseUrl, 'https://www.doubao.com');
  assert.deepEqual(type.defaults.models, [{ id: 'doubao-free', upstream: 'doubao-free' }]);
  assert.equal(type.defaults.cookieSet, false);
  const create = body => request(app, '/api/providers', { method: 'POST', headers, body: { type: 'doubao', ...body } });
  assert.equal((await create({ enabled: true })).statusCode, 400);
  assert.equal((await create({ cookie: partialCookie })).statusCode, 400);
  assert.equal((await create({ cookie })).statusCode, 201);
  assert.ok(!(await request(app, '/api/bootstrap', { headers })).text.includes('fixture-session-value'));
  const saved = store.state.providers[0];
  const patch = body => request(app, `/api/providers/${saved.id}`, { method: 'PATCH', headers, body });
  assert.equal((await patch({ enabled: true, cookie: '' })).statusCode, 200);
  assert.equal(store.provider(saved.id).cookie, cookie);
  const pastedCommand = await patch({ cookie: `curl --url 'https://example.invalid/' -b 'unrelated=fixture; ${cookie}'` });
  assert.equal(pastedCommand.statusCode, 400);
  assert.match(pastedCommand.json.error.message, /不要粘贴整条 cURL/);
  assert.ok(secretParts.every(secret => !pastedCommand.text.includes(secret)));
  assert.equal(store.provider(saved.id).cookie, cookie);
  assert.equal((await patch({ cookie: 'sessionid=incorrect' })).statusCode, 400);
  assert.equal(store.provider(saved.id).cookie, cookie);
});

test('豆包请求沿用桌面协议，并支持真实 msToken、历史消息和深度思考', async t => {
  const { store } = fixture(t);
  const saved = store.putProvider({ ...base, botId: 'fixture-bot', deepThink: true });
  let options;
  const requestBody = {
    model: 'doubao-free',
    messages: [
      { role: 'system', content: '保持简洁' },
      { role: 'user', content: '第一问' },
      { role: 'assistant', content: '第一答' },
      { role: 'user', content: [{ type: 'text', text: '第二问' }] },
    ],
  };
  const adapter = createAdapters({ request: async (_p, endpoint, value) => { options = { endpoint, value }; return new Response('{}', { status: 401 }); } }, store).doubao;
  const result = await adapter.chat(store.provider(saved.id), requestBody, 'doubao-mapped', new AbortController().signal);
  assert.equal(result.response.status, 401);
  const query = new URL('https://www.doubao.com' + options.endpoint).searchParams;
  for (const [key, value] of Object.entries({
    aid: '582478', real_aid: '582478', device_id: '714003710229497', tea_uuid: '714003710229497',
    web_id: '7604137868021548590', device_platform: 'web', language: 'zh', region: 'CN', sys_region: 'CN',
    version_code: '20800', pc_version: '2.38.20', chromium_version: '141.0.0.0', client_platform: 'pc_client',
    runtime: 'web', runtime_version: '3.5.4', msToken: 'fixture-ms-token-value',
  })) assert.equal(query.get(key), value);
  assert.match(query.get('web_tab_id'), /^[0-9a-f-]{36}$/);
  const requestOptions = options.value;
  assert.equal(requestOptions.method, 'POST');
  assert.equal(requestOptions.headers.Cookie, cookie);
  assert.equal(requestOptions.headers['x-tt-passport-csrf-token'], 'fixture-csrf-value');
  assert.equal(requestOptions.headers.Origin, 'https://www.doubao.com');
  const payload = JSON.parse(requestOptions.body);
  assert.equal(payload.client_meta.bot_id, 'fixture-bot');
  assert.equal(payload.option.need_deep_think, 1);
  assert.equal(payload.ext.use_deep_think, '1');
  const prompt = payload.messages[0].content_block[0].content.text_block.text;
  assert.match(prompt, /系统指令：\n保持简洁/);
  assert.match(prompt, /此前的对话：\n用户：第一问\n\n助手：第一答/);
  assert.match(prompt, /当前用户消息：\n第二问/);
  await assert.rejects(adapter.chat(store.provider(saved.id), { messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://example.com/a.png' } }] }] }, 'mapped', new AbortController().signal), /纯文本/);
  await assert.rejects(adapter.chat({ ...store.provider(saved.id), cookie: validCookie.replace('; passport_csrf_token=fixture-csrf-value', '') }, requestBody, 'mapped', new AbortController().signal), /Cookie 无效/);
});

test('豆包 SSE 兼容文本、patch、thinking 和自然结束', async t => {
  const { store } = fixture(t);
  const saved = store.putProvider(base);
  const events = [
    'event: SSE_ACK\ndata: {"text":"ack must not leak"}',
    'data: {"text":"你好"}',
    'data: {"patch_op":[{"patch_value":{"content":"{\\"text\\":\\"世界\\"}"}}]}',
  ];
  const { transport } = fakeTransport(t, () => rawStream(events));
  const result = await createAdapters(transport, store).doubao.chat(store.provider(saved.id), { messages: [{ role: 'user', content: 'hi' }] }, 'doubao-free', new AbortController().signal);
  const items = await openAiEvents(result.response);
  assert.equal(items.map(item => item.choices[0].delta.content || '').join(''), '你好世界');
  assert.ok(!items.some(item => item.choices[0].delta.content?.includes('ack')));
  assert.equal(items.at(-1).choices[0].finish_reason, 'stop');
  assert.ok(!items.some(item => item.choices[0].delta.content?.includes('fixture-')));
});

test('豆包 thinking 先进入 reasoning_content，结束后进入 content', async t => {
  const { store } = fixture(t);
  const saved = store.putProvider(base);
  const events = [
    'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10040}]}}]}',
    'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"先思考"}}}]}}]}',
    'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10040}]}}]}',
    'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"再回答"}}}]}}]}',
  ];
  const { transport } = fakeTransport(t, () => rawStream(events));
  const result = await createAdapters(transport, store).doubao.chat(store.provider(saved.id), { messages: [{ role: 'user', content: 'hi' }] }, 'doubao-free', new AbortController().signal);
  const items = await openAiEvents(result.response);
  assert.equal(items.map(item => item.choices[0].delta.reasoning_content || '').join(''), '先思考');
  assert.equal(items.map(item => item.choices[0].delta.content || '').join(''), '再回答');
  assert.ok(!items.some(item => (item.choices[0].delta.reasoning_content || '').includes('再回答')));
});

test('豆包 thinking 显式结束标记优先，带推理文本的块不切换状态', async t => {
  const { store } = fixture(t);
  const saved = store.putProvider(base);
  const block = (block_type, text, is_finish) => 'data: ' + JSON.stringify({ patch_op: [{ patch_value: { content_block: [{
    block_type, ...(text ? { content: { text_block: { text } } } : {}), is_finish,
  }] } }] });
  const { transport } = fakeTransport(t, () => rawStream([
    block(10040, null, 0), block(10040, '分析'), block(10000, '过程'),
    block(10040, '收尾', 1), block(10040, null, true), block(10000, '答案'),
  ]));
  const result = await createAdapters(transport, store).doubao.chat(store.provider(saved.id), { messages: [{ role: 'user', content: 'hi' }] }, 'doubao-free', new AbortController().signal);
  const deltas = (await openAiEvents(result.response)).map(item => item.choices[0].delta);
  assert.equal(deltas.map(delta => delta.reasoning_content || '').join(''), '分析过程收尾');
  assert.equal(deltas.map(delta => delta.content || '').join(''), '答案');
});

test('豆包登录失效、风控和过期错误只在首个正文前切换', async t => {
  const errors = [
    ['event: gateway-error\ndata: {"error":"fixture-session-value fixture-csrf-value"}', 401],
    ['data: {"error_code":710022002,"message":"fixture-ms-token-value"}', 429],
    ['data: {"error_code":710012001,"message":"fixture-session-value"}', 401],
  ];
  for (const [event, status] of errors) {
    const { store } = fixture(t), saved = store.putProvider(base);
    const { transport } = fakeTransport(t, () => rawStream([event]));
    await assert.rejects(
      createAdapters(transport, store).doubao.chat(store.provider(saved.id), { messages: [{ role: 'user', content: 'hi' }] }, 'doubao-free', new AbortController().signal),
      error => {
        assert.equal(error.status, status);
        for (const part of secretParts) assert.ok(!error.message.includes(part));
        return true;
      },
    );
  }
});

test('豆包非流式请求由网关聚合为标准回复', async t => {
  const { app, store, gateway } = fixture(t);
  const { transport } = fakeTransport(t, () => rawStream(['data: {"text":"桌面对话"}']));
  const adapters = createAdapters(transport, store);
  const saved = store.putProvider(base);
  const client = clientKey(store, saved.id);
  gateway.adapters = adapters;
  const response = await request(app, '/p/doubao/v1/chat/completions', {
    method: 'POST', headers: client.headers,
    body: { model: 'doubao-free', messages: [{ role: 'user', content: 'hi' }] },
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json.choices[0].message.content, '桌面对话');
  assert.equal(response.json.choices[0].finish_reason, 'stop');
});
