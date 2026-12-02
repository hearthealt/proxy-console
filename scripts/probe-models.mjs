import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let base;
try {
  const url = new URL(process.env.PROXY_TEST_BASE_URL || '');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
  base = url.href.replace(/\/+$/, '');
} catch {
  console.error('请显式设置 PROXY_TEST_BASE_URL 为受信任的 HTTP(S) Base URL（例如 http://127.0.0.1:8790/v1）');
  process.exit(1);
}
const secret = process.env.PROXY_TEST_API_KEY;
if (!secret) {
  console.error('请先设置 PROXY_TEST_API_KEY，使用页面生成的客户端密钥');
  process.exit(1);
}
const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` };
const results = [];
const options = new Set(process.argv.slice(2));
const maxTokens = Number(process.env.PROXY_TEST_MAX_TOKENS || 512);
const selected = process.env.PROXY_TEST_MODELS?.split(',').map(s => s.trim()).filter(Boolean);

async function probe(model, stream = false, endpoint = base) {
  const start = Date.now();
  const item = { model, stream, endpoint, maxTokens, ok: false, status: null, durationMs: 0 };
  try {
    const response = await fetch(endpoint + '/chat/completions', {
      method: 'POST', headers, redirect: 'error',
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Reply with just OK.' }], stream, max_tokens: maxTokens }),
      signal: AbortSignal.timeout(45000),
    });
    item.status = response.status;
    const raw = await response.text();
    if (stream && response.ok && response.headers.get('content-type')?.includes('text/event-stream')) {
      let answer = '', failure = false, finished = false;
      for (const line of raw.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') { finished = true; continue; }
        if (!data) continue;
        try {
          const event = JSON.parse(data);
          if (event.error) { failure = true; item.error = event.error.message || '流式业务错误'; }
          for (const choice of event.choices || []) {
            answer += choice.delta?.content || '';
            if (choice.finish_reason) { finished = true; item.finishReason = choice.finish_reason; }
          }
          if (event.model) item.upstreamModel = event.model;
          if (event.usage) item.tokens = event.usage.total_tokens;
        } catch { failure = true; item.error = '流式数据格式无效'; }
      }
      item.ok = finished && !failure && answer.length > 0;
      item.answer = answer.slice(0, 120);
      if (!item.ok && !item.error) item.error = finished ? '未返回文本内容' : '流式响应未正常结束';
    } else {
      let body;
      try { body = JSON.parse(raw); } catch { body = null; }
      item.upstreamModel = body?.model;
      item.tokens = body?.usage?.total_tokens;
      item.finishReason = body?.choices?.[0]?.finish_reason;
      item.reasoningTokens = body?.usage?.completion_tokens_details?.reasoning_tokens;
      const content = body?.choices?.[0]?.message?.content;
      item.ok = response.ok && !body?.error && typeof content === 'string' && content.length > 0;
      if (item.ok) item.answer = content.slice(0, 120);
      else item.error = body?.error?.message || `HTTP ${response.status}，未返回有效文本`;
    }
  } catch (error) {
    item.error = error.name === 'TimeoutError' ? '等待响应超过 45 秒' : error.cause?.code || error.message;
  }
  item.durationMs = Date.now() - start;
  results.push(item);
  console.log(JSON.stringify(item));
}

try {
  const response = await fetch(base + '/models', { headers, redirect: 'error', signal: AbortSignal.timeout(10000) });
  const body = await response.json();
  if (!response.ok || !Array.isArray(body.data)) {
    console.error(JSON.stringify({ endpoint: base, status: response.status, error: body.error?.message || '模型目录无效' }));
    process.exitCode = 1;
  } else {
    const models = [...new Set(body.data.map(m => m.id))].filter(model => !selected || selected.includes(model));
    console.log(JSON.stringify({ endpoint: base, models }));
    // 每个已配置的模型或别名各请求一次，限制输出长度；可选复测流式接口。
    for (const model of models) await probe(model);
    if (options.has('--stream')) {
      for (const model of ['deepseek-v4.1-flash', 'hy4flash-free', 'openrouter/free', 'openrouter/auto'].filter(m => models.includes(m))) await probe(model, true);
    }
    const directory = path.join(root, 'reports');
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'model-availability.json'), JSON.stringify({ testedAt: new Date().toISOString(), endpoint: base, results }, null, 2));
    console.log(JSON.stringify({ passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, report: 'reports/model-availability.json' }));
  }
} catch (error) {
  console.error(JSON.stringify({ endpoint: base, error: error.cause?.code || error.message }));
  process.exitCode = 1;
}
