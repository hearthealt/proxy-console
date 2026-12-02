import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, request, channel, clientKey, sse, FakeResponse } from './helpers.js';
import { OpenRouterAdapter } from '../server/providers/openrouter/adapter.js';
import { WorkBuddyAdapter } from '../server/providers/workbuddy/adapter.js';

const model = 'coding-model';
const usage = { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14, prompt_tokens_details: { cached_tokens: 2 } };
const definition = { name: 'read_file', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } };
const frame = json => `data: ${JSON.stringify(json)}\r\n\r\n`;
const done = 'data: [DONE]\r\n\r\n';

function readEvents(res) {
  assert.match(res.headers['content-type'], /^text\/event-stream/);
  return res.text.trim().split('\n\n').map(block => {
    const [event, line] = block.split('\n');
    const data = JSON.parse(line.slice('data: '.length));
    assert.equal(event, `event: ${data.type}`);
    return data;
  });
}

function setup(t, adapters) {
  const f = fixture(t, adapters);
  const provider = channel(f.store, 'openrouter', { models: [{ id: model, upstream: 'vendor/coding' }] });
  return { ...f, provider, client: clientKey(f.store, provider.id, { requestLimit: 10 }) };
}

function upstreamJson(content, tool_calls, finish_reason) {
  return Response.json({ id: 'chatcmpl-mock', model: 'vendor/coding', choices: [{ index: 0, message: { role: 'assistant', content, tool_calls }, finish_reason }], usage });
}

for (const protocol of ['responses', 'messages']) {
  test(`${protocol} 在上游结束前转发文本，收齐工具碎片后输出协议终止事件`, { timeout: 3000 }, async t => {
    const encoder = new TextEncoder();
    const first = Buffer.from(frame({ id: 'up-id', choices: [{ index: 0, delta: { content: '先读文件' } }] }));
    const split = first.indexOf(Buffer.from('读')) + 1;
    let upstream;
    const body = new ReadableStream({ start(c) { upstream = c; c.enqueue(first.subarray(0, split)); c.enqueue(first.subarray(split)); } });
    let sent;
    const router = new OpenRouterAdapter({ request: async (p, url, init) => {
      assert.equal(url, '/chat/completions');
      sent = JSON.parse(init.body);
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    } });
    const { app, metrics, provider, client } = setup(t, { openrouter: router });
    const isResponses = protocol === 'responses';
    const payload = isResponses ? { model, input: '读取文件', tools: [{ type: 'function', ...definition }], stream: true } :
      { model, max_tokens: 100, system: [{ type: 'text', text: '回答简短', cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: '读取文件' }], tools: [{ name: definition.name, input_schema: definition.parameters }], stream: true };
    const response = new FakeResponse(), firstText = Promise.withResolvers();
    const write = response.write.bind(response);
    response.write = chunk => { write(chunk); if (String(chunk).includes('先读文件')) firstText.resolve(); return true; };
    const task = request(app, `/p/${provider.slug}/v1/${protocol}`, { method: 'POST', body: payload, headers: client.headers, response });
    await Promise.race([firstText.promise, task.then(() => assert.fail(`未实时输出文本: ${response.text}`))]);
    assert.equal(response.writableEnded, false);
    assert.equal(response.headers['x-accel-buffering'], 'no');
    assert.deepEqual(sent.stream_options, { include_usage: true });
    assert.equal(sent.model, 'vendor/coding');
    assert.equal(sent.tools[0].function.name, 'read_file');
    if (!isResponses) assert.deepEqual(sent.messages[0], { role: 'system', content: '回答简短' });
    const part = value => upstream.enqueue(encoder.encode(frame(value)));
    part({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_test', function: { name: 'read_', arguments: '{"pa' } }] } }] });
    part({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { name: 'file', arguments: 'th":"文件.txt"}' } }] }, finish_reason: 'tool_calls' }] });
    part({ choices: [], usage });
    upstream.enqueue(encoder.encode(done));
    upstream.close();
    await task;
    const events = readEvents(response);
    if (isResponses) {
      assert.equal(events[0].type, 'response.created');
      assert.deepEqual(events.map(e => e.sequence_number), events.map((_, i) => i));
      assert.equal(events.find(e => e.type === 'response.output_text.delta').delta, '先读文件');
      assert.equal(events.find(e => e.type === 'response.function_call_arguments.delta').delta, '{"path":"文件.txt"}');
      assert.equal(events.at(-1).type, 'response.completed');
      const result = events.at(-1).response;
      assert.equal(result.id, events[0].response.id);
      assert.equal(result.model, model);
      assert.equal(result.output[0].id, events.find(e => e.type === 'response.output_text.delta').item_id);
      assert.equal(result.output[1].call_id, 'call_test');
      assert.equal(result.usage.total_tokens, 14);
    } else {
      assert.equal(events[0].type, 'message_start');
      assert.equal(events[0].message.model, model);
      assert.equal(events.find(e => e.delta?.type === 'text_delta').delta.text, '先读文件');
      assert.equal(events.find(e => e.content_block?.type === 'tool_use').content_block.id, 'call_test');
      assert.deepEqual(JSON.parse(events.find(e => e.delta?.type === 'input_json_delta').delta.partial_json), { path: '文件.txt' });
      assert.equal(events.at(-2).delta.stop_reason, 'tool_use');
      assert.deepEqual(events.at(-2).usage, { input_tokens: 10, output_tokens: 4 });
      assert.equal(events.at(-1).type, 'message_stop');
      assert.equal(response.headers['request-id'], response.headers['x-request-id']);
    }
    const rows = await metrics.read();
    assert.equal(rows[0].ok, true);
    assert.equal(rows[0].totalTokens, 14);
    assert.equal(rows[0].cachedTokens, 2);
    assert.equal(rows[0].finishReason, 'tool_calls');
  });
}

test('Responses 重放函数和自定义工具历史，并把 JSON 上游回复转换为 SSE', async t => {
  let forwarded;
  const tool_calls = [{ id: 'call_patch', type: 'function', function: { name: 'apply_patch', arguments: JSON.stringify({ input: '*** Begin Patch\n*** End Patch' }) } }];
  const { app, client } = setup(t, { openrouter: { chat: async (_, body) => { forwarded = body; return { response: upstreamJson(null, tool_calls, 'tool_calls'), model }; } } });
  const res = await request(app, '/api/v1/responses', { method: 'POST', headers: client.headers, body: {
    model, stream: true, instructions: 'Use tools', tools: [{ type: 'function', ...definition }, { type: 'custom', name: 'apply_patch', format: { type: 'grammar', syntax: 'lark', definition: 'start: /.+/' } }],
    input: [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'Rules' }] }, { role: 'user', content: 'Update both' }, { type: 'reasoning', encrypted_content: 'opaque' },
      { type: 'function_call', call_id: 'first', name: 'read_file', arguments: '{"path":"a"}' }, { type: 'custom_tool_call', call_id: 'second', name: 'apply_patch', input: 'raw patch' },
      { type: 'function_call_output', call_id: 'first', output: [{ type: 'input_text', text: 'file a' }] }, { type: 'custom_tool_call_output', call_id: 'second', output: 'done' }],
  } });
  assert.equal(res.statusCode, 200);
  assert.equal(forwarded.messages[1].role, 'system');
  assert.deepEqual(forwarded.messages[3].tool_calls.map(c => [c.id, JSON.parse(c.function.arguments)]), [['first', { path: 'a' }], ['second', { input: 'raw patch' }]]);
  assert.deepEqual(forwarded.messages.slice(4).map(m => [m.role, m.tool_call_id, m.content]), [['tool', 'first', 'file a'], ['tool', 'second', 'done']]);
  assert.equal(forwarded.tools[1].function.parameters.properties.input.type, 'string');
  const events = readEvents(res);
  assert.equal(events.find(e => e.type === 'response.custom_tool_call_input.delta').delta, '*** Begin Patch\n*** End Patch');
  assert.deepEqual(events.at(-1).response.output.map(item => [item.type, item.call_id]), [['custom_tool_call', 'call_patch']]);
});

test('Claude 重放 tool_result，重复 /v1 仍能访问，count_tokens 不调用上游或占额度', async t => {
  let sent;
  const { app, store, provider, client } = setup(t, { openrouter: { chat: async (_, body) => { sent = body; return { response: upstreamJson('已处理', [], 'stop'), model }; } } });
  const prefix = `/p/${provider.slug}/v1/v1/messages`;
  const headers = { 'x-api-key': client.secret, 'anthropic-version': '2023-06-01' };
  const payload = { model, system: [{ type: 'text', text: '规则' }], messages: [
    { role: 'user', content: [{ type: 'text', text: '请读文件' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'read_file', input: { path: 'README.md' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'text', text: '文件内容' }] }, { type: 'text', text: '总结一下' }] },
  ] };
  const url = `${prefix}/count_tokens?beta=true`;
  const count = await request(app, url, { method: 'POST', body: payload, headers });
  assert.equal(count.statusCode, 200);
  assert.ok(Number.isInteger(count.json.input_tokens) && count.json.input_tokens > 0);
  assert.equal(sent, undefined);
  assert.equal(store.state.keys[0].used || 0, 0);
  const unauthorized = await request(app, url, { method: 'POST', body: payload });
  assert.equal(unauthorized.statusCode, 401);
  assert.equal(unauthorized.json.type, 'error');
  assert.equal(unauthorized.json.error.type, 'authentication_error');
  assert.equal(unauthorized.json.request_id, unauthorized.headers['request-id']);
  const forbidden = await request(app, url, { method: 'POST', body: { ...payload, model: 'unauthorized' }, headers });
  assert.equal(forbidden.statusCode, 403);
  assert.equal(forbidden.json.error.type, 'permission_error');
  const get = await request(app, url, { headers });
  assert.equal(get.statusCode, 405);
  assert.equal(get.headers.allow, 'POST, OPTIONS');
  const res = await request(app, prefix, { method: 'POST', body: { ...payload, max_tokens: 20 }, headers });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.content[0].text, '已处理');
  assert.equal(sent.messages[2].tool_calls[0].id, 'toolu_1');
  assert.deepEqual(sent.messages[3], { role: 'tool', tool_call_id: 'toolu_1', content: '文件内容' });
  assert.deepEqual(sent.messages[4], { role: 'user', content: '总结一下' });
  assert.equal(store.state.keys[0].used, 1);
});

test('中断的原生流返回协议错误事件，不输出完成标记', async t => {
  const { app, metrics, client } = setup(t, { openrouter: { chat: async () => ({ response: sse([frame({ choices: [{ delta: { content: 'partial' } }], usage })]), model }) } });
  const requests = ['/v1/responses', '/v1/messages'].map((url, i) => request(app, url, { method: 'POST', headers: client.headers,
    body: { model, stream: true, ...(i ? { max_tokens: 20, messages: [{ role: 'user', content: 'hey' }] } : { input: 'hey' }) },
  }));
  for (const [i, res] of (await Promise.all(requests)).entries()) {
    const events = readEvents(res);
    assert.equal(events.at(-1).type, 'error');
    assert.equal(i ? events.at(-1).error.type : events.at(-1).code, i ? 'api_error' : 'upstream_error');
    assert.ok(!events.some(e => ['response.completed', 'message_stop'].includes(e.type)));
  }
  assert.ok((await metrics.read()).every(r => r.status === 502 && !r.ok && r.totalTokens === 14));
});

test('Responses 达到输出上限时返回 incomplete，未误报正常结束', async t => {
  const { app, client } = setup(t, { openrouter: { chat: async () => ({ response: upstreamJson('unfinished', [], 'length'), model }) } });
  const res = await request(app, '/v1/responses', { method: 'POST', headers: client.headers, body: { model, input: 'hi', stream: true } });
  const tail = readEvents(res).at(-1);
  assert.equal(tail.type, 'response.incomplete');
  assert.equal(tail.response.incomplete_details.reason, 'max_output_tokens');
  assert.equal(tail.response.output[0].status, 'incomplete');
});

test('Codex 命名空间同名工具不会冲突，SSE 还原原名并支持下一轮重放', async t => {
  const toolSets = [
    { ...definition, type: 'function' },
    { type: 'namespace', name: 'workspace', tools: [definition] },
    { type: 'namespace', name: 'mcp.files', tools: [{ ...definition, type: 'function' }, { name: 'write_patch', type: 'custom' }] },
  ];
  const forwarded = [];
  const { app, client } = setup(t, { openrouter: { chat: async (_, body) => {
    forwarded.push(body);
    if (forwarded.length !== 1) return { response: upstreamJson('已读取', [], 'stop'), model };
    const file = body.tools[2].function.name;
    const patch = body.tools[3].function.name;
    const calls = [
      { index: 0, id: 'call_read', type: 'function', function: { name: file, arguments: '{"path":"a.txt"}' } },
      { index: 1, id: 'call_patch', type: 'function', function: { name: patch, arguments: '{"input":"raw patch"}' } },
    ];
    return { response: sse([frame({ choices: [{ delta: { tool_calls: calls }, finish_reason: 'tool_calls' }], usage }), done]), model };
  } } });
  const invoke = body => request(app, '/v1/responses', { method: 'POST', headers: client.headers, body: { model, ...body } });
  const res = await invoke({ stream: true, input: '处理文件', tools: toolSets });
  assert.equal(res.statusCode, 200);
  const names = forwarded[0].tools.map(tool => tool.function.name);
  assert.equal(names[0], 'read_file');
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.every(name => /^[\w-]{1,64}$/.test(name)));
  const events = readEvents(res);
  assert.equal(events.at(-1).type, 'response.completed');
  const calls = events.at(-1).response.output;
  assert.deepEqual(calls.map(item => [item.type, item.namespace, item.name, item.call_id]), [
    ['function_call', 'mcp.files', 'read_file', 'call_read'],
    ['custom_tool_call', 'mcp.files', 'write_patch', 'call_patch'],
  ]);
  assert.equal(calls[1].input, 'raw patch');
  assert.deepEqual(events.filter(event => event.type === 'response.output_item.added').map(event => event.item.namespace), ['mcp.files', 'mcp.files']);
  assert.equal(events.find(event => event.type === 'response.function_call_arguments.done').namespace, 'mcp.files');
  assert.equal(events.find(event => event.type === 'response.custom_tool_call_input.done').name, 'write_patch');
  assert.ok(!res.text.includes(names[2]));

  const history = [{ role: 'user', content: '处理文件' }, ...calls,
    { type: 'function_call_output', call_id: 'call_read', output: '原文件' },
    { type: 'custom_tool_call_output', call_id: 'call_patch', output: '已修改' },
  ];
  const next = await invoke({ input: history, tools: [...toolSets].reverse(), tool_choice: { type: 'function', namespace: 'mcp.files', name: 'read_file' } });
  assert.equal(next.statusCode, 200);
  assert.equal(forwarded[1].tool_choice.function.name, names[2]);
  assert.deepEqual(forwarded[1].messages[1].tool_calls.map(call => [call.id, call.function.name]), [['call_read', names[2]], ['call_patch', names[3]]]);
  assert.deepEqual(forwarded[1].messages.slice(2).map(msg => [msg.tool_call_id, msg.content]), [['call_read', '原文件'], ['call_patch', '已修改']]);
  const historyOnly = await invoke({ input: history });
  assert.equal(historyOnly.statusCode, 200);
  assert.equal(forwarded[2].messages[1].tool_calls[0].function.name, names[2]);
});

test('Claude Code 会话内系统消息保留顺序并折叠工具更新，count_tokens 同样兼容', async t => {
  const forwarded = [];
  const { app, client } = setup(t, { openrouter: { chat: async (_, body) => {
    forwarded.push(body);
    return { response: upstreamJson('收到', [], 'stop'), model };
  } } });
  const headers = { 'x-api-key': client.secret, 'anthropic-beta': 'mid-conversation-system-2026-04-07,mid-conversation-tool-changes-2026-07-01' };
  const initial = name => ({ name, input_schema: definition.parameters });
  const change = (type, name) => ({ type, tool: { type: 'tool_reference', name } });
  const body = {
    model, stream: true, system: [{ type: 'text', text: '首条系统指令' }], tools: [initial('old_tool'), initial('kept_tool')],
    tool_choice: { type: 'tool', name: 'added_tool' },
    messages: [
      { role: 'user', content: '第一轮' },
      { role: 'assistant', content: '已回复' },
      { role: 'system', content: [{ type: 'text', text: '更新指令', cache_control: { type: 'ephemeral' } },
        change('tool_removal', 'old_tool'), change('tool_removal', 'kept_tool'),
        { type: 'tool_addition', tool: { type: 'tool_definition', definition: initial('added_tool') } },
      ] },
      { role: 'system', content: '过期临时消息', clear_at: 'next_user_message' },
      { role: 'user', content: '第二轮' },
      { role: 'system', content: [], output_config: { effort: 'high' } },
      { role: 'system', content: [change('tool_addition', 'kept_tool')] },
      { role: 'system', content: '当前临时消息', clear_at: 'next_user_message' },
    ],
  };
  const count = await request(app, '/v1/messages/count_tokens?beta=true', { method: 'POST', headers, body });
  assert.equal(count.statusCode, 200);
  assert.ok(count.json.input_tokens > 0);
  assert.equal(forwarded.length, 0);
  const res = await request(app, '/v1/messages?beta=true', { method: 'POST', headers, body: { ...body, max_tokens: 40 } });
  assert.equal(res.statusCode, 200);
  assert.equal(readEvents(res).at(-1).type, 'message_stop');
  assert.deepEqual(forwarded[0].messages.map(msg => [msg.role, msg.content]), [
    ['system', '首条系统指令'], ['user', '第一轮'], ['assistant', '已回复'], ['system', '更新指令'], ['user', '第二轮'], ['system', '当前临时消息'],
  ]);
  assert.deepEqual(forwarded[0].tools.map(tool => tool.function.name), ['added_tool', 'kept_tool']);
  assert.equal(forwarded[0].tool_choice.function.name, 'added_tool');
  const invalid = await request(app, '/v1/messages', { method: 'POST', headers, body: { model, max_tokens: 30, messages: [{ role: 'user', content: 'one' }, { role: 'unexpected', content: 'private text' }] } });
  assert.equal(invalid.statusCode, 400);
  assert.match(invalid.json.error.message, /messages\[1\]\.role/);
  assert.doesNotMatch(invalid.text, /private text/);
  assert.equal(forwarded.length, 1);
});

test('Codex 可选托管搜索不阻断聊天或本地工具，强制搜索仍明确拒绝', async t => {
  const requests = [];
  const { app, client, metrics } = setup(t, { openrouter: { chat: async (_, body) => {
    requests.push(body);
    return { response: upstreamJson('收到', [], 'stop'), model };
  } } });
  const invoke = body => request(app, '/v1/responses', { method: 'POST', headers: client.headers, body: { model, ...body } });
  const history = [
    { role: 'user', content: '前文' },
    { type: 'web_search_call', id: 'ws_old', status: 'completed' },
    { role: 'assistant', content: [{ type: 'output_text', text: '保留这条回复', annotations: [] }] },
    { role: 'user', content: '继续' },
  ];
  const result = await invoke({ input: history, stream: true, tools: [{ type: 'web_search' }, { ...definition, type: 'function' }], tool_choice: 'auto' });
  assert.equal(result.statusCode, 200);
  assert.equal(readEvents(result).at(-1).type, 'response.completed');
  assert.doesNotMatch(result.text, /web_search_call/);
  assert.deepEqual(requests[0].tools.map(tool => tool.function.name), ['read_file']);
  assert.equal(requests[0].messages.length, 3);
  assert.equal(requests[0].messages[1].content, '保留这条回复');
  assert.equal((await invoke({ input: 'hi', tools: [{ type: 'web_search_preview' }] })).statusCode, 200);
  assert.equal(requests[1].tools, undefined);
  const required = await invoke({ input: 'hi', tools: [{ type: 'web_search' }], tool_choice: { type: 'web_search' } });
  assert.equal(required.statusCode, 400);
  assert.match(required.json.error.message, /web_search is not available/);
  assert.equal(requests.length, 2);
  assert.ok((await metrics.read()).every(row => row.protocol === 'responses'));
});

function workBuddyFixture(t, transport) {
  const adapters = {};
  const f = fixture(t, adapters);
  const provider = channel(f.store, 'workbuddy', { failureThreshold: 1, models: [{ id: model, upstream: 'vendor/coding' }] });
  adapters.workbuddy = new WorkBuddyAdapter(transport, f.store);
  return { ...f, provider, client: clientKey(f.store, provider.id) };
}

const claudeRequest = {
  model, max_tokens: 32000, stream: true, system: '初始指令',
  messages: [{ role: 'user', content: '用户消息' }, { role: 'system', content: [{ type: 'text', text: '更新指令' }] }],
};

for (const diagnostic of [undefined, 'output_limit', 'message_roles']) {
  test(`WorkBuddy 在首字前 400 时最多兼容重试一次（${diagnostic || '原因未知'}）`, async t => {
    const requests = [];
    const rejection = diagnostic === 'output_limit' ? { error: { param: 'max_tokens', message: 'hidden-value-a' } }
      : diagnostic === 'message_roles' ? { error: { message: 'System message must be first: hidden-value-a' } }
        : { code: 400, message: 'rejected: hidden-value-a' };
    const { app, client, metrics } = workBuddyFixture(t, { request: async (_, url, init) => {
      assert.equal(url, '/v2/chat/completions');
      requests.push(JSON.parse(init.body));
      return requests.length === 1 ? Response.json(rejection, { status: 400 }) : upstreamJson('已恢复', [], 'stop');
    } });
    const result = await request(app, '/v1/messages?beta=true', { method: 'POST', headers: client.headers, body: claudeRequest });
    assert.equal(result.statusCode, 200);
    assert.equal(readEvents(result).at(-1).type, 'message_stop');
    assert.equal(requests.length, 2);
    assert.equal(requests[0].max_tokens, 32000);
    assert.deepEqual(requests[0].messages.map(msg => msg.role), ['system', 'user', 'system']);
    const lowerLimit = diagnostic !== 'message_roles';
    const mergeSystem = diagnostic !== 'output_limit';
    assert.equal(requests[1].max_tokens, lowerLimit ? 2048 : 32000);
    assert.deepEqual(requests[1].messages.map(msg => msg.role), mergeSystem ? ['system', 'user'] : ['system', 'user', 'system']);
    if (mergeSystem) assert.equal(requests[1].messages[0].content, '初始指令\n\n更新指令');
    const [row] = await metrics.read();
    assert.equal(row.protocol, 'anthropic');
    assert.equal(row.maxTokens, 32000);
    assert.equal(row.attempts[0].initialUpstreamDiagnostic, diagnostic);
    assert.equal(row.attempts[0].upstreamMaxTokens, lowerLimit ? 2048 : undefined);
    assert.deepEqual(row.attempts[0].upstreamAdjustment, [lowerLimit && 'lower_output_limit', mergeSystem && 'merge_system_messages'].filter(Boolean));
    assert.doesNotMatch(JSON.stringify(row), /hidden-value-a/);
    assert.doesNotMatch(result.text, /hidden-value-a/);
  });
}

test('WorkBuddy 工具参数 400 仅保存诊断类别，不重试或使渠道进入冷却', async t => {
  let calls = 0;
  const { app, client, metrics, gateway, provider } = workBuddyFixture(t, { request: async () =>
    ++calls === 1 ? Response.json({ data: { message: 'invalid tool schema: secret-upstream-value', error: { code: 'invalid_tool_schema' } } }, { status: 400 }) : upstreamJson('OK', [], 'stop'),
  });
  const invoke = body => request(app, '/v1/messages', { method: 'POST', headers: client.headers, body });
  const bad = await invoke({ ...claudeRequest, tools: [{ name: 'read_file', input_schema: definition.parameters }] });
  assert.equal(bad.statusCode, 400);
  assert.match(bad.json.error.message, /HTTP 400.*工具/);
  assert.doesNotMatch(bad.text, /secret-upstream-value/);
  assert.equal(calls, 1);
  assert.equal(gateway.channelHealth(provider.id).openUntil, 0);
  assert.equal(gateway.channelHealth(provider.id).failures, 0);
  const rows = await metrics.read();
  assert.equal(rows[0].attempts[0].upstreamDiagnostic, 'tool_parameters');
  assert.doesNotMatch(JSON.stringify(rows), /secret-upstream-value/);
  assert.equal((await invoke({ ...claudeRequest, max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] })).statusCode, 200);
  assert.equal(calls, 2);
});

test('Claude 的专用归因标记不发往 WorkBuddy，保留实际系统指令和工具限制', async t => {
  let forwarded;
  const { app, client } = workBuddyFixture(t, { request: async (_, __, init) => {
    forwarded = JSON.parse(init.body);
    return upstreamJson('OK', [], 'stop');
  } });
  const attribution = 'x-anthropic-billing-header: cc_version=2.1.333.f17; cc_entrypoint=cli; cch=00000;';
  const requestBody = {
    ...claudeRequest, system: [{ type: 'text', text: attribution }, { type: 'text', text: '初始指令' }],
    tools: [{ name: definition.name, input_schema: definition.parameters }],
    tool_choice: { type: 'auto', disable_parallel_tool_use: true }, stop_sequences: [],
  };
  const invoke = (body, endpoint = '') => request(app, `/v1/messages${endpoint}`, { method: 'POST', headers: client.headers, body });
  const estimate = await invoke(requestBody, '/count_tokens');
  const control = await invoke({ ...requestBody, system: '初始指令' }, '/count_tokens');
  assert.equal(estimate.statusCode, 200);
  assert.equal(estimate.json.input_tokens, control.json.input_tokens);
  const res = await invoke(requestBody);
  assert.equal(res.statusCode, 200);
  assert.equal(forwarded.messages[0].content, '初始指令');
  assert.equal(forwarded.messages[2].content, '更新指令');
  assert.equal(forwarded.tool_choice, undefined);
  assert.equal(forwarded.parallel_tool_calls, false);
  assert.equal(forwarded.stop, undefined);
  assert.equal(forwarded.tools[0].function.name, definition.name);
  await invoke({ ...requestBody, system: `${attribution}\r\n保留字符串里的实际指令`, tool_choice: { type: 'tool', name: definition.name }, stop_sequences: ['END'] });
  assert.equal(forwarded.messages[0].content, '保留字符串里的实际指令');
  assert.equal(forwarded.tool_choice.function.name, definition.name);
  assert.deepEqual(forwarded.stop, ['END']);
});

test('Claude 两次 HTTP 400 均无法识别时仍记录响应格式和请求轮廓，不记录原文', async t => {
  const sent = [];
  const html = '<!doctype html><html>private upstream page</html>';
  const json = { data: { data: { retcode: 70643, message: 'private upstream detail' }, other: 'not part of diagnostics' } };
  const { app, client, metrics } = workBuddyFixture(t, { request: async (_, __, init) => {
    sent.push(init.body);
    if (sent.length === 1) return new Response(html, { status: 400, headers: { 'content-type': 'text/html' } });
    return Response.json(json, { status: 400 });
  } });
  const body = { ...claudeRequest, system: 'private system', tools: [{ name: 'private_tool', input_schema: definition.parameters }] };
  const res = await request(app, '/v1/messages', { method: 'POST', headers: client.headers, body });
  assert.equal(res.statusCode, 400);
  assert.match(res.json.error.message, /70643/);
  assert.equal(sent.length, 2);
  const [row] = await metrics.read();
  const [attempt] = row.attempts;
  assert.deepEqual(attempt.initialUpstreamReply, { format: 'html', bytes: Buffer.byteLength(html) });
  assert.deepEqual(attempt.upstreamReply, { format: 'json', bytes: Buffer.byteLength(JSON.stringify(json)), code: 70643 });
  assert.equal(attempt.initialUpstreamRequestShape.bytes, Buffer.byteLength(sent[0]));
  assert.equal(attempt.upstreamRequestShape.bytes, Buffer.byteLength(sent[1]));
  assert.deepEqual(attempt.initialUpstreamRequestShape.roles, { system: 2, user: 1, assistant: 0, tool: 0, other: 0 });
  assert.equal(attempt.upstreamRequestShape.lastRole, 'user');
  assert.equal(attempt.upstreamRequestShape.toolCount, 1);
  assert.equal(attempt.upstreamRequestShape.maxTokens, 2048);
  assert.doesNotMatch(JSON.stringify(row) + res.text, /private|not part of diagnostics/);
});
