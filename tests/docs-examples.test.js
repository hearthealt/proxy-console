import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/utils/code-examples.ts', import.meta.url), 'utf8');
const js = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const { createExample } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

test('JavaScript 非流式示例可直接执行，并使用所选渠道、模型和占位密钥', async () => {
  const options = { baseUrl: 'http://localhost:8790/p/workbuddy/v1', model: 'test-model', stream: false };
  let request;
  const messages = [];
  const run = new AsyncFunction('fetch', 'console', createExample('javascript', options));
  await run(async (url, init) => {
    request = { url, ...init, json: JSON.parse(init.body) };
    return new Response(JSON.stringify({ choices: [{ message: { content: '测试成功' } }] }));
  }, { log: value => messages.push(value) });
  assert.equal(request.url, options.baseUrl + '/chat/completions');
  assert.equal(request.headers.Authorization, 'Bearer YOUR_API_KEY');
  assert.equal(request.json.model, options.model);
  assert.equal(request.json.stream, false);
  assert.equal(request.json.max_tokens, 2048);
  assert.deepEqual(messages, ['测试成功']);
});

test('JavaScript 流式示例保留跨字节的中文且响应错误会抛出', async () => {
  const options = { baseUrl: 'http://localhost:8790/v1', model: 'openrouter/free', stream: true };
  const run = new AsyncFunction('fetch', 'console', createExample('javascript', options));
  const encoded = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"中文内容"}}]}\n\ndata: [DONE]\n\n');
  const output = [];
  await run(async () => new Response(new ReadableStream({ start(controller) { for (const byte of encoded) controller.enqueue(Uint8Array.of(byte)); controller.close(); } })), { log: value => output.push(value) });
  assert.ok(output.join('').includes('中文内容'));
  await assert.rejects(() => run(async () => new Response('未授权', { status: 401 }), { log() {} }), /未授权/);
});

test('示例正确引用自定义模型里的引号，不会将模型作为可执行代码', async () => {
  const options = { baseUrl: 'http://localhost:8790/v1', model: "model'\"\\test", stream: false };
  let model;
  const run = new AsyncFunction('fetch', 'console', createExample('javascript', options));
  await run(async (_url, init) => { model = JSON.parse(init.body).model; return new Response('{"choices":[{"message":{"content":"OK"}}]}'); }, { log() {} });
  assert.equal(model, options.model);
  assert.ok(createExample('powershell', options).includes("model''"));
  assert.ok(createExample('curl', options).includes("'\"'\"'"));
});
