import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdapters } from '../server/providers/index.js';
import { Transport } from '../server/transport.js';
import { completion, fixture, request, setupToken, clientKey, sse } from './helpers.js';

const accountId = '1234abcd'.repeat(4), otherAccount = 'abcdef12'.repeat(4);
const apiKey = 'fixture-cloudflare-secret';
const base = 'https://api.cloudflare.com/client/v4';
const prefix = `${base}/accounts/${accountId}/ai`;
const model = '@cf/meta/llama-3.1-8b-instruct';
const another = '@cf/qwen/qwen3-30b-a3b-fp8';
const config = { type: 'cloudflare', accountId, apiKey };
const mappings = [{ id: 'cf-chat', upstream: model }];
const messages = [{ role: 'user', content: 'Hello' }];

async function admin(app) {
  const setup = await request(app, '/api/setup', { method: 'POST', body: { password: 'fixture-cloudflare-password', setupToken } });
  assert.equal(setup.statusCode, 200);
  return { cookie: setup.headers['set-cookie'].split(';')[0] };
}

function useTransport(t, store, registered, reply) {
  const calls = [];
  const transport = new Transport((url, options) => {
    calls.push({ url, options });
    return reply(url, options);
  });
  t.after(() => transport.close());
  Object.assign(registered, createAdapters(transport, store));
  return calls;
}

test('Cloudflare 允许无模型草稿，启用要求模型和凭据，令牌不回显', async t => {
  const { app, store } = fixture(t);
  const headers = await admin(app);
  const bootstrap = await request(app, '/api/bootstrap', { headers });
  const type = bootstrap.json.types.find(x => x.type === 'cloudflare');
  assert.equal(type.label, 'Cloudflare Workers AI');
  assert.deepEqual(type.defaults.models, []);
  assert.equal(type.defaults.failover, false);
  assert.deepEqual(type.baseUrlOptions.map(x => x.value), [base]);
  assert.equal(type.capabilities.discover, true);
  const create = body => request(app, '/api/providers', { method: 'POST', headers, body: { type: 'cloudflare', ...body } });
  assert.equal((await create({ ...config, enabled: true })).statusCode, 400);
  assert.equal((await create({ enabled: true, models: mappings })).statusCode, 400);
  assert.equal((await create({ ...config, baseUrl: 'https://api.cloudflare.com.example.test/client/v4' })).statusCode, 400);
  assert.equal((await create({ ...config, accountId: '../../not-an-account' })).statusCode, 400);
  assert.equal((await create({ ...config, apiKey: 'invalid token' })).statusCode, 400);
  const saved = await create({ ...config, accountId: accountId.toUpperCase() });
  assert.equal(saved.statusCode, 201);
  assert.equal(saved.json.accountId, accountId);
  assert.equal(saved.json.slug, 'cloudflare');
  assert.equal(saved.json.apiKeySet, true);
  assert.ok(!saved.text.includes(apiKey));
  const patch = body => request(app, `/api/providers/${saved.json.id}`, { method: 'PATCH', headers, body });
  assert.equal((await patch({ models: mappings, enabled: true, apiKey: '' })).statusCode, 200);
  assert.equal(store.provider(saved.json.id).apiKey, apiKey);
  assert.equal((await patch({ accountId: otherAccount, apiKey: '' })).statusCode, 400);
  const changed = await patch({ accountId: otherAccount, apiKey: 'fixture-new-account-token' });
  assert.equal(changed.statusCode, 200);
  assert.equal(changed.json.accountId, otherAccount);
  assert.ok(!changed.text.includes('fixture-new-account-token'));
});

test('Cloudflare 只访问官方目录，分页导入有效文本模型，不写入现有映射', async t => {
  const registered = {};
  const { app, store } = fixture(t, registered);
  const item = (name, task = 'Text Generation') => ({ name, task: { name: task } });
  const calls = useTransport(t, store, registered, (url, options) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin + parsed.pathname, prefix + '/models/search');
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, `Bearer ${apiKey}`);
    assert.equal(options.redirect, 'error');
    assert.equal(parsed.searchParams.get('task'), 'Text Generation');
    const page = parsed.searchParams.get('page');
    const result = page === '1' ? [item(model), item('@cf/embedding', 'Text Embeddings'), item('bad id')]
      : [item(another), item(model), item('@cf/image', 'Text-to-Image')];
    return Response.json({ success: true, result, result_info: { total_count: 6, per_page: 3 } });
  });
  const saved = store.putProvider(config);
  const headers = await admin(app);
  const route = `/api/providers/${saved.id}/models`;
  assert.equal((await request(app, route, { method: 'POST' })).statusCode, 401);
  const catalog = await request(app, route, { method: 'POST', headers });
  assert.equal(catalog.statusCode, 200);
  assert.deepEqual(catalog.json.models, [model, another]);
  assert.deepEqual(calls.map(({ url }) => new URL(url).searchParams.get('page')), ['1', '2']);
  assert.deepEqual(store.provider(saved.id).models, []);
  await assert.rejects(registered.cloudflare.models({ ...store.provider(saved.id), baseUrl: 'https://example.test' }, AbortSignal.timeout(1000)), /官方 API/);
  assert.equal(calls.length, 2);
});

test('Cloudflare 专属入口转发模型映射、输出限制和文本 SSE', async t => {
  const registered = {};
  const { app, store } = fixture(t, registered);
  const calls = useTransport(t, store, registered, (url, options) => {
    assert.equal(url, prefix + '/v1/chat/completions');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, `Bearer ${apiKey}`);
    const body = JSON.parse(options.body);
    assert.equal(body.model, model);
    assert.equal(body.max_tokens, 64);
    assert.ok(!Object.hasOwn(body, 'max_completion_tokens'));
    if (!body.stream) return completion();
    const event = (delta, finish_reason = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }], model })}\n\n`;
    return sse([event({ content: '你好' }), event({}, 'stop'), 'data: [DONE]\n\n']);
  });
  const saved = store.putProvider({ ...config, enabled: true, models: mappings });
  const { headers } = clientKey(store, saved.id);
  const route = '/p/cloudflare/v1/chat/completions';
  const body = { model: 'cf-chat', messages, max_completion_tokens: 64 };
  const response = await request(app, route, { method: 'POST', headers, body });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json.choices[0].message.content, '你好');
  const stream = await request(app, route, { method: 'POST', headers, body: { ...body, stream: true } });
  assert.equal(stream.statusCode, 200);
  assert.match(stream.headers['content-type'], /text\/event-stream/);
  assert.match(stream.text, /你好.*\n/);
  assert.match(stream.text, /\[DONE\]/);
  assert.equal(calls.length, 2);
});

test('Cloudflare 免费额度用完返回 429 且默认不转发到其他渠道', async t => {
  const registered = {};
  const { app, store, metrics } = fixture(t, registered);
  const calls = useTransport(t, store, registered, () => new Response(JSON.stringify({ success: false, errors: [{ code: 3036, message: 'fixture-upstream-private-detail' }] }), { status: 429 }));
  let fallbackCalls = 0;
  registered.openrouter = { chat: async () => { fallbackCalls++; return { response: completion(), model }; } };
  const saved = store.putProvider({ ...config, enabled: true, models: mappings, priority: 1 });
  const fallback = store.putProvider({ type: 'openrouter', enabled: true, apiKey: 'fixture-other-channel', models: mappings });
  const { headers } = clientKey(store, saved.id, { providerIds: [saved.id, fallback.id] });
  const result = await request(app, '/v1/chat/completions', { method: 'POST', headers, body: { model: 'cf-chat', messages } });
  assert.equal(result.statusCode, 429);
  assert.match(result.json.error.message, /免费额度已用完.*00:00 UTC/);
  assert.equal(result.json.error.type, 'rate_limit_exceeded');
  assert.equal(fallbackCalls, 0);
  assert.equal(calls.length, 1);
  const [record] = await metrics.read();
  assert.equal(record.attempts[0].upstreamReply.code, 3036);
  assert.ok(!JSON.stringify(record).includes('fixture-upstream-private-detail'));
});

test('Cloudflare 区分付费模型与其他 403，不回显上游内容', async t => {
  const registered = {};
  const { app, store } = fixture(t, registered);
  let code = 5035;
  const detail = 'fixture-upstream-private-detail';
  useTransport(t, store, registered, () => Response.json({ success: false, errors: [{ code, message: detail }] }, { status: 403 }));
  const saved = store.putProvider({ ...config, enabled: true, models: mappings });
  const { headers } = clientKey(store, saved.id);
  const chat = () => request(app, '/p/cloudflare/v1/chat/completions', { method: 'POST', headers, body: { model: 'cf-chat', messages } });
  const paid = await chat();
  assert.equal(paid.statusCode, 403);
  assert.match(paid.json.error.message, /需要付费.*Workers Free.*换用/);
  assert.ok(!paid.text.includes(detail));
  code = 5018;
  const forbidden = await chat();
  assert.equal(forbidden.statusCode, 403);
  assert.doesNotMatch(forbidden.json.error.message, /需要付费/);
  assert.ok(!forbidden.text.includes(detail));
});
