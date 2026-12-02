import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { Store } from '../server/store.js';
import { Metrics } from '../server/metrics.js';
import { Gateway } from '../server/gateway.js';
import { createApp } from '../server/app.js';

export const setupToken = 'fixture-local-initialization-code';

export class FakeResponse extends EventEmitter {
  constructor() { super(); this.headers = {}; this.headersSent = false; this.writableEnded = false; this.destroyed = false; this.statusCode = 200; this.chunks = []; }
  setHeader(name, value) { this.headers[name.toLowerCase()] = value; }
  writeHead(status, headers = {}) { this.statusCode = status; for (const [key, value] of Object.entries(headers)) this.setHeader(key, value); this.headersSent = true; return this; }
  write(chunk) { this.headersSent = true; this.chunks.push(Buffer.from(chunk)); return true; }
  end(chunk) { if (chunk) this.write(chunk); this.headersSent = true; this.writableEnded = true; this.emit('finish'); }
  destroy() { this.destroyed = true; this.emit('close'); }
  get text() { return Buffer.concat(this.chunks).toString('utf8'); }
  get json() { return JSON.parse(this.text); }
}

// 直接调用请求处理器，不创建 HTTP 服务或监听任何端口。
export async function request(app, url, { method = 'GET', body, headers = {}, address = '127.0.0.1', response = new FakeResponse() } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  req.url = url;
  req.method = method;
  req.headers = { host: 'localhost:8790', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers };
  req.socket = { remoteAddress: address };
  await app(req, response);
  return response;
}

export function fixture(t, adapters = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-console-test-'));
  const store = new Store(directory), metrics = new Metrics(directory), gateway = new Gateway(store, metrics, adapters);
  t.after(() => {
    metrics.close(); store.close();
    const target = fs.realpathSync(directory), parent = fs.realpathSync(os.tmpdir());
    if (target !== path.join(parent, path.basename(directory)) || !/^proxy-console-test-[a-zA-Z0-9]+$/.test(path.basename(target))) throw new Error('拒绝清理非测试目录');
    fs.rmSync(target, { recursive: true });
  });
  const app = createApp({ store, metrics, gateway, adapters, dist: path.join(directory, 'dist'), setupToken });
  return { directory, store, metrics, gateway, app };
}

export const completion = () => new Response(JSON.stringify({ id: 'chat-test', model: 'upstream', choices: [{ index: 0, message: { role: 'assistant', content: '你好' }, finish_reason: 'stop' }], usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10, cost: 0.0001 } }), { headers: { 'content-type': 'application/json' } });
export function sse(chunks) {
  return new Response(new ReadableStream({ start(controller) { for (const chunk of chunks) controller.enqueue(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk); controller.close(); } }), { headers: { 'content-type': 'text/event-stream' } });
}

export function channel(store, type = 'openrouter', extra = {}) {
  return store.putProvider({ type, name: '测试渠道', apiKey: 'upstream-secret', accessToken: 'wb-secret', userId: 'user-test', enabled: true, ...extra });
}

export function clientKey(store, providerId, extra = {}) {
  const { secret, key } = store.putKey({ name: '测试客户端', providerIds: [providerId], ...extra });
  return { secret, key, headers: { authorization: 'Bearer ' + secret } };
}
