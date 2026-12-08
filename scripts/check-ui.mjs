import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { aggregate } from '../server/metrics.js';
import { providerDefaults, publicProvider } from '../server/store.js';
import { definitions } from '../server/providers/config.js';

// 浏览器通过调试管道操作，测试写入仅修改内存夹具，不启动服务或监听端口。
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = fs.realpathSync(path.resolve(root, process.env.UI_DIST_DIR || 'dist'));
assert.ok(dist.startsWith(fs.realpathSync(root) + path.sep), '构建产物必须位于工作区内');
const executable = process.env.UI_BROWSER_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(file => fs.existsSync(file));
assert.ok(executable, '未找到 Chrome 或 Edge，可设置 UI_BROWSER_PATH');
const reports = path.join(root, 'reports');
fs.mkdirSync(reports, { recursive: true });
assert.equal(fs.realpathSync(reports), path.join(fs.realpathSync(root), 'reports'), '测试输出目录不能使用链接');
const profile = fs.mkdtempSync(path.join(reports, 'browser-profile-'));
const chrome = spawn(executable, [
  '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
  '--disable-component-update', '--disable-extensions', '--disable-sync', '--metrics-recording-only',
  '--disable-gpu', '--no-sandbox',
  '--remote-debugging-pipe', `--user-data-dir=${profile}`,
], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
let nextId = 0, buffer = '', sessionId, stderr = '';
const pending = new Map(), errors = [], events = new Map();
chrome.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
chrome.on('error', error => { for (const item of pending.values()) item.reject(error); });
chrome.on('exit', () => { for (const item of pending.values()) item.reject(new Error('浏览器已退出：' + stderr)); });
chrome.stdio[4].on('data', chunk => {
  buffer += chunk.toString('utf8');
  let index;
  while ((index = buffer.indexOf('\0')) >= 0) {
    const data = buffer.slice(0, index); buffer = buffer.slice(index + 1);
    if (!data) continue;
    const message = JSON.parse(data);
    if (message.id) {
      const item = pending.get(message.id);
      if (item) { pending.delete(message.id); clearTimeout(item.timeout); message.error ? item.reject(new Error(message.error.message)) : item.resolve(message.result); }
    } else if (events.has(message.method)) {
      Promise.resolve(events.get(message.method)(message.params)).catch(error => errors.push(error.message));
    }
  }
});
function cdp(method, params = {}, targetSession = sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`浏览器操作超时：${method} ${stderr}`)); }, 15000);
    pending.set(id, { resolve, reject, timeout });
    chrome.stdio[3].write(JSON.stringify({ id, method, params, ...(targetSession ? { sessionId: targetSession } : {}) }) + '\0');
  });
}
async function evaluate(expression) {
  const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ' ' + result.exceptionDetails.exception?.description);
  return result.result.value;
}
async function waitFor(expression, description) {
  const deadline = Date.now() + 10000;
  do {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  const messages = await evaluate("Array.from(document.querySelectorAll('.n-message')).map(el => el.textContent)");
  throw new Error(`界面未达到预期：${description}; messages=${JSON.stringify(messages)}; errors=${JSON.stringify(errors)}`);
}
const providers = ['workbuddy', 'openrouter'].map((type, i) => ({
  ...publicProvider(providerDefaults(type)), id: `provider-${i}`, slug: type, enabled: true, apiKeySet: type === 'openrouter', accessTokenSet: type === 'workbuddy', userId: type === 'workbuddy' ? 'demo-user' : '',
}));
const keys = [{
  id: 'client-1', name: '桌面客户端', prefix: 'sk-pc-example…2026', enabled: true, providerIds: providers.map(p => p.id),
  expiresAt: null, rpm: 60, requestLimit: 10000, used: 238, createdAt: Date.now(), active: 2, concurrency: 5,
  dailyRequests: 100, monthlyRequests: 500, dailyTokens: 1000,
  usage: { daily: { requests: 83, tokens: 380, cost: 0, unknownTokens: 0, unknownCost: 0 }, monthly: { requests: 238, tokens: 2120, cost: 0, unknownTokens: 0, unknownCost: 0 } },
}];
const records = Array.from({ length: 20 }, (_, i) => ({
  id: 'request-' + i, ts: Date.now() - i * 1800000, providerId: providers[i % 2].id, providerName: providers[i % 2].name,
  keyId: keys[0].id, keyName: keys[0].name, model: i % 2 ? 'openrouter/free' : 'deepseek-v4.1-flash', upstreamModel: i % 2 ? 'example/free-model' : 'deepseek-v4.1-flash',
  stream: i % 3 === 0, status: i === 7 ? 429 : 200, ok: i !== 7, durationMs: 1200 + i * 113, firstTokenMs: 310 + i * 12,
  promptTokens: 128 + i, completionTokens: 64 + i, totalTokens: 192 + i * 2, reasoningTokens: i * 3, cost: 0,
  cachedTokens: 48, cacheWriteTokens: 16, cacheHitRate: 48 / (128 + i), finishReason: 'stop', messageCount: 3, maxTokens: 2048, temperature: .5,
  usageDetails: { prompt_tokens_details: { cached_tokens: 48, cache_write_tokens: 16 }, completion_tokens_details: { reasoning_tokens: i * 3 } },
  client: '192.168.1.30', ...(i === 7 ? { errorCode: 'rate_limit' } : i === 8 ? { errorCode: 'client_disconnected', ok: false, status: 499 } : {}),
}));
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
let bootstrapDelay = 0, bootstrapFailure = false, bootstrapRequests = 0, authenticated = true, initialized = true;
let bootstrapBlocked = false, resumeBootstrap;
let keyRotationDelay = 0, requestQuery = '', playgroundFailure = false, testRequestFilters = false;
const requestQueries = [];
const providerPatches = [];
let previewTraffic;
const fixtureId = 'provider-ui-created';
const cloudflareFixtureId = 'provider-ui-cloudflare';
const cloudflareAccountId = '1234abcd'.repeat(4);
const cloudflareModel = '@cf/meta/llama-3.1-8b-instruct';
let modelCatalogRequests = 0;
let workBuddySavePayload;
const probeRecords = [
  { providerId: providers[0].id, model: providers[0].models[0].id, ts: Date.now(), ok: false, status: 429, errorCode: 'rate_limit_exceeded', firstTokenMs: null, durationMs: 500 },
  { providerId: providers[0].id, model: providers[0].models[1].id, ts: Date.now(), ok: false, status: 429, errorCode: 'upstream_error', firstTokenMs: null, durationMs: 500 },
  { providerId: providers[1].id, model: providers[1].models[0].id, ts: Date.now(), ok: true, status: 200, firstTokenMs: 125, durationMs: 500 },
];
async function fulfill(id, status, body, type = 'application/json') {
  await cdp('Fetch.fulfillRequest', { requestId: id, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: type }], body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)).toString('base64') });
}
events.set('Fetch.requestPaused', async ({ requestId, request }) => {
  const url = new URL(request.url);
  if (previewTraffic && !url.pathname.startsWith('/assets/')) previewTraffic.push(`${request.method} ${url.pathname}`);
  if (url.origin !== 'http://ui.proxy.test') return cdp('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
  if (url.pathname === '/api/session') return fulfill(requestId, 200, { initialized, authenticated, canSetup: !initialized });
  if (url.pathname === '/api/login') return fulfill(requestId, 401, { error: { message: '测试密码错误' } });
  if (url.pathname === '/api/setup') {
    assert.deepEqual(JSON.parse(request.postData), { password: 'test-password', setupToken: 'test-setup-code' });
    initialized = true; authenticated = true;
    return fulfill(requestId, 200, { ok: true });
  }
  if (url.pathname === '/api/bootstrap') {
    bootstrapRequests++;
    const snapshot = bootstrapBlocked ? structuredClone(providers) : providers;
    if (bootstrapBlocked) await new Promise(resolve => { resumeBootstrap = resolve; });
    if (bootstrapDelay) await new Promise(resolve => setTimeout(resolve, bootstrapDelay));
    if (bootstrapFailure) return fulfill(requestId, 503, { error: { message: '模拟短暂断网' } });
    return fulfill(requestId, 200, { providers: snapshot, keys, types: Object.entries(definitions).map(([type, d]) => ({ type, label: d.label, capabilities: d.capabilities, baseUrlOptions: d.baseUrlOptions, defaults: publicProvider(providerDefaults(type)) })) });
  }
  if (url.pathname === '/api/providers' && request.method === 'POST') {
    const body = JSON.parse(request.postData);
    if (body.type === 'cloudflare') {
      assert.equal(body.accountId, cloudflareAccountId);
      assert.equal(body.apiKey, 'fixture-cloudflare-token');
      assert.equal(body.baseUrl, 'https://api.cloudflare.com/client/v4');
      assert.deepEqual(body.models, []);
      const created = {
        ...publicProvider(providerDefaults(body.type)), name: body.name, accountId: body.accountId, apiKeySet: true, id: cloudflareFixtureId, slug: 'cloudflare',
        quota: { kind: 'cloudflare', plan: 'paid', usedNeurons: 1250, remainingNeurons: 8750, freeLimit: 10000, dailyLimit: 10000, requestsToday: 42, source: 'cloudflare', resetAt: Date.now() + 60000 },
      };
      providers.push(created);
      return fulfill(requestId, 201, created);
    }
    assert.equal(body.type, 'zai');
    assert.equal(body.name, 'UI 新增渠道');
    assert.equal(body.apiKey, 'fixture-zai-key');
    assert.equal(body.baseUrl, 'https://open.bigmodel.cn/api/coding/paas/v4');
    assert.deepEqual(body.models, [{ id: 'glm-5.4', upstream: 'glm-5.4' }]);
    const created = { ...publicProvider(providerDefaults(body.type)), name: body.name, baseUrl: body.baseUrl, models: body.models, apiKeySet: true, id: fixtureId, slug: 'ui-created', enabled: false };
    providers.push(created);
    return fulfill(requestId, 201, created);
  }
  if (url.pathname === `/api/providers/${fixtureId}/models` && request.method === 'POST') {
    if (++modelCatalogRequests === 1) return fulfill(requestId, 422, { error: { message: '此入口未提供模型列表，请手动添加模型 ID' } });
    return fulfill(requestId, 200, { models: ['glm-5.4', 'glm-5.3', 'glm-5.3-flash'] });
  }
  if (url.pathname === `/api/providers/${cloudflareFixtureId}/models` && request.method === 'POST') {
    return fulfill(requestId, 200, { models: [cloudflareModel] });
  }
  if (url.pathname === '/api/providers/provider-0' && request.method === 'PATCH') {
    const body = JSON.parse(request.postData);
    if (body.accessToken) {
      workBuddySavePayload = body;
      const { userId, uin, expiresAt } = body;
      Object.assign(providers[0], { userId, uin, expiresAt, refreshTokenSet: true });
      return fulfill(requestId, 200, providers[0]);
    }
  }
  const editableFixture = [fixtureId, cloudflareFixtureId].find(id => url.pathname === '/api/providers/' + id);
  if (editableFixture) {
    const index = providers.findIndex(provider => provider.id === editableFixture);
    assert.ok(index >= 0, '夹具渠道存在');
    if (request.method === 'PATCH') {
      const payload = JSON.parse(request.postData);
      providerPatches.push({ id: editableFixture, payload });
      const { name, enabled, models } = payload;
      if (name !== undefined) providers[index].name = name;
      if (enabled !== undefined) providers[index].enabled = enabled;
      if (models !== undefined) providers[index].models = models;
      return fulfill(requestId, 200, providers[index]);
    }
    if (request.method === 'DELETE') {
      assert.equal(providers[index].enabled, false, '只允许删除停用渠道');
      providers.splice(index, 1);
      return fulfill(requestId, 200, { ok: true });
    }
  }
  if (url.pathname === '/api/stats') return fulfill(requestId, 200, aggregate(records));
  if (url.pathname === '/api/requests') {
    requestQuery = url.search;
    requestQueries.push(url.searchParams);
    if (!testRequestFilters) return fulfill(requestId, 200, { total: records.length, records });
    const model = url.searchParams.get('model'), page = Number(url.searchParams.get('page'));
    if (!model) return fulfill(requestId, 200, { total: records.length * 2, records: records.map(row => page === 2 ? { ...row, id: `page2-${row.id}`, model: 'second-page-model' } : row) });
    if (model === 'slow-filter') await new Promise(resolve => setTimeout(resolve, 900));
    await fulfill(requestId, 200, { total: 1, records: [{ ...records[0], model }] }).catch(error => {
      if (model !== 'slow-filter' || !/Invalid InterceptionId/.test(error.message)) throw error;
    });
    return;
  }
  if (url.pathname === '/api/probes') return fulfill(requestId, 200, { records: probeRecords, running: false });
  if (url.pathname === '/api/backups') return fulfill(requestId, 200, { autoBackup: false, intervalHours: 24, retention: 7, passwordSet: false, lastError: null, files: [] });
  if (url.pathname === '/api/account') return fulfill(requestId, 200, { sessions: [{ id: 'session-current', createdAt: Date.now(), expires: Date.now() + 3600000, client: '127.0.0.1', current: true }] });
  if (url.pathname === '/api/keys/client-1/rotate') {
    if (keyRotationDelay) await new Promise(resolve => setTimeout(resolve, keyRotationDelay));
    return fulfill(requestId, 200, { key: keys[0], secret: 'sk-pc-ui-fixture-rotated-secret' });
  }
  if (url.pathname === '/api/playground') {
    if (playgroundFailure) return fulfill(requestId, 401, { error: { message: '模拟上游凭据失效', type: 'authentication_error' } });
    return fulfill(requestId, 200, 'data: {"choices":[{"index":0,"delta":{"content":"模拟回答"},"finish_reason":"stop"}],"usage":{"prompt_tokens":7,"completion_tokens":3,"cost":0}}\n\ndata: [DONE]\n\n', 'text/event-stream');
  }
  if (url.pathname.startsWith('/api/')) return fulfill(requestId, 405, { error: { message: '浏览器检查不执行写入' } });
  const file = path.resolve(dist, url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
  if (!file.startsWith(dist + path.sep) || !fs.existsSync(file)) return fulfill(requestId, 404, 'missing', 'text/plain');
  return fulfill(requestId, 200, fs.readFileSync(file).toString(), mime[path.extname(file)] || 'text/plain');
});
events.set('Runtime.exceptionThrown', ({ exceptionDetails }) => errors.push(exceptionDetails.exception?.description || exceptionDetails.text));
events.set('Runtime.consoleAPICalled', ({ type, args }) => { if (type === 'error' || type === 'warning') errors.push(args.map(arg => arg.value || arg.description).join(' ')); });
events.set('Log.entryAdded', ({ entry }) => { if (entry.text.includes('autocomplete') || entry.text.includes('Password field')) errors.push(entry.text); });

async function navigate(page) {
  await evaluate(`if (document.querySelector('.mobile-menu').offsetWidth) document.querySelector('.mobile-menu').click()`);
  const items = `Array.from(document.querySelectorAll('.nav-item[aria-label=${JSON.stringify(page)}]'))`;
  const visible = `${items}.find(el => el.offsetWidth > 0 && getComputedStyle(el).visibility === 'visible')`;
  await waitFor(`!!${visible}`, '导航可见');
  await evaluate(`${visible}.click()`);
  await waitFor(`${items}.some(el => el.getAttribute('aria-current') === 'page') && !document.querySelector('.sidebar-open')`, '路由高亮');
}
async function screenshot(name) {
  await new Promise(resolve => setTimeout(resolve, 250));
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const { data } = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(reports, name + '.png'), Buffer.from(data, 'base64'));
}
async function noOverflow(label) {
  const dimensions = await evaluate('({width:innerWidth, scroll:document.documentElement.scrollWidth})');
  assert.ok(dimensions.scroll <= dimensions.width + 1, `${label} 页面横向溢出：${JSON.stringify(dimensions)}`);
}

async function tableGeometry(selector) {
  return evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
    const root = document.querySelector(${JSON.stringify(selector)});
    const table = root.querySelector('table');
    const extra = Math.max(0, root.scrollWidth - root.clientWidth, ...Array.from(root.querySelectorAll('.n-scrollbar-container'), el => el.scrollWidth - el.clientWidth));
    resolve({ viewport: root.clientWidth, table: table.getBoundingClientRect().width, extra,
      overflowing: extra ? Array.from(table.querySelectorAll('th, td')).filter(cell => cell.scrollWidth > cell.clientWidth + 1).slice(0, 5).map(cell => [cell.textContent.trim(), cell.clientWidth, cell.scrollWidth]) : [],
      columns: Object.fromEntries(Array.from(table.querySelectorAll('thead th'), th => [th.textContent.trim(), th.getBoundingClientRect().width])) });
  })))`);
}

async function tableFits(selector, label) {
  const dims = await tableGeometry(selector);
  assert.ok(Math.abs(dims.table - dims.viewport) <= 1 && dims.extra <= 1, `${label} 表格铺满且无需横向滚动：${JSON.stringify(dims)}`);
  return dims;
}

async function tableFields(selector, rowText) {
  return evaluate(`(() => {
    const root = document.querySelector(${JSON.stringify(selector)});
    const fields = Array.from(root.querySelectorAll('th.n-data-table-th'), th => th.textContent.trim());
    const row = Array.from(root.querySelectorAll('.n-data-table-tbody tr')).find(r => r.textContent.includes(${JSON.stringify(rowText)}));
    return Object.fromEntries(Array.from(row.cells, (cell, index) => [fields[index], cell.textContent.trim()]));
  })()`);
}

try {
  await cdp('Browser.getVersion', {}, undefined);
  const target = await cdp('Target.createTarget', { url: 'about:blank' }, undefined);
  const attached = await cdp('Target.attachToTarget', { targetId: target.targetId, flatten: true }, undefined);
  sessionId = attached.sessionId;
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Log.enable');
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `
    const originalSetInterval = window.setInterval.bind(window);
    window.setInterval = (callback, delay, ...args) => {
      if (delay === 15000) window.__autoRefresh = callback;
      return originalSetInterval(callback, delay, ...args);
    };
  ` });
  await cdp('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: 'http://ui.proxy.test/#providers' });
  await waitFor("document.querySelectorAll('.provider-name').length === 2", '渠道列表');
  await waitFor("document.querySelector('.service-status').textContent.includes('已连接') && !document.querySelector('.n-data-table .n-spin')", '加载完成');
  assert.equal(await evaluate("document.querySelectorAll('.n-data-table-tbody tr .n-switch').length"), 2, '渠道列表状态使用开关');
  assert.equal(await evaluate("!!document.querySelector('[aria-label=筛选渠道状态] .n-base-selection')"), true, '渠道顶部状态筛选使用下拉框');
  assert.equal(await evaluate('document.title'), '模型驿站');
  await waitFor("document.querySelector('.brand-mark').complete && document.querySelector('.brand-mark').naturalWidth > 0", '原创图标');
  await noOverflow('桌面渠道');
  await screenshot('ui-providers-desktop');
  await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }))");
  await waitFor("document.activeElement?.classList.contains('cmd-input')", 'Ctrl+K 打开命令面板并聚焦搜索');
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await waitFor("!document.querySelector('.cmd-palette')", 'Esc 关闭快捷指令');
  console.log('桌面渠道列表检查通过');
  await evaluate("(()=>{const input=document.querySelector('[aria-label=搜索渠道]');input.value='OpenRouter';input.dispatchEvent(new Event('input',{bubbles:true}))})()");
  await waitFor("document.querySelectorAll('.provider-name').length===1 && document.querySelector('.provider-name').textContent==='OpenRouter'", '渠道搜索');
  await evaluate("(()=>{const input=document.querySelector('[aria-label=搜索渠道]');input.value='';input.dispatchEvent(new Event('input',{bubbles:true}))})()");
  await waitFor("document.querySelectorAll('.provider-name').length===2", '清除渠道搜索');
  await evaluate("Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '编辑').click()");
  await waitFor("!!document.querySelector('.n-drawer')", '编辑抽屉');
  assert.ok(await evaluate("Array.from(document.querySelectorAll('.n-drawer input')).some(input=>input.value==='workbuddy')"), '编辑抽屉应加载当前渠道地址');
  assert.ok(await evaluate("!!document.querySelector('.n-drawer a[href=\"#channel-guide/workbuddy\"][target=_blank][rel~=noopener]')"), '编辑抽屉的 WorkBuddy 指南在新标签打开');
  await screenshot('ui-provider-drawer');
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.n-drawer .n-input-number input')).every(input=>input.getAttribute('autocomplete')==='off')"), true, '数字配置字段关闭浏览器自动填充');
  await evaluate("Array.from(document.querySelectorAll('.n-drawer button')).find(button=>button.textContent.trim()==='保存').click()");
  await waitFor("!!Array.from(document.querySelectorAll('.n-message')).find(message=>message.textContent.includes('浏览器检查不执行写入'))", '保存错误使用 Message');
  assert.equal(await evaluate("Boolean(document.querySelector('.n-alert'))"), false, '操作错误不使用页面横幅');
  await evaluate("document.querySelectorAll('.n-message .n-base-close').forEach(button=>button.click())");
  await evaluate("Array.from(document.querySelectorAll('.n-drawer .n-tabs-tab')).find(tab => tab.textContent.trim() === '凭据').click()");
  await waitFor("Array.from(document.querySelectorAll('.n-drawer input')).some(input=>input.value==='demo-user')", '凭据表单');
  await screenshot('ui-provider-credentials');
  const tryImport = "document.querySelector('.workbuddy-import button[type=submit]').click()";
  const openImport = "document.querySelector('.n-drawer .import-trigger').click()";
  const accountsInput = '.workbuddy-import [aria-label="账号列表 JSON"]';
  const tokensInput = '.workbuddy-import [aria-label="令牌响应 JSON"]';
  const importedUser = 'fixture-workbuddy-user', uin = '001234';
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const fixtureToken = (sub, expiry, id) => ['eyJhbGciOiJSUzI1NiJ9', Buffer.from(JSON.stringify({ sub, exp: expiry, jti: id })).toString('base64url'), 'fixture'].join('.');
  const accessToken = fixtureToken(importedUser, exp, 'access'), refreshToken = fixtureToken(importedUser, exp + 100, 'refresh');
  const accountList = JSON.stringify({ code: 0, data: { accounts: [{ uid: 'other-user' }, { uid: importedUser, uin }] } });
  const tokenResponse = (access = accessToken) => JSON.stringify({ code: 0, data: { accessToken: access, refreshToken, tokenType: 'Bearer', expiresIn: 365 * 86400 } });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
  await evaluate(openImport);
  await waitFor("!!document.querySelector('.workbuddy-import')", '导入凭据弹窗');
  await noOverflow('320px WorkBuddy 导入凭据');
  assert.ok(await evaluate("document.querySelector('.workbuddy-import button[type=submit]').disabled"), '两段 JSON 均必填');
  await fill(accountsInput, JSON.stringify({ code: 0, data: { accounts: [{ uid: 'other-user' }] } }));
  await fill(tokensInput, tokenResponse());
  await evaluate(tryImport);
  await waitFor("document.querySelector('.workbuddy-import [role=alert]')?.textContent.includes('无法唯一匹配')", '拒绝不匹配的账号');
  assert.ok(await evaluate("document.querySelector('.n-drawer input[placeholder=user_id]').value==='demo-user'"), '导入失败不修改原凭据');
  await evaluate("Array.from(document.querySelectorAll('.workbuddy-import button')).find(button=>button.textContent.trim()==='取消').click()");
  await waitFor("!document.querySelector('.workbuddy-import')", '关闭导入弹窗');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await evaluate(openImport);
  await waitFor("!!document.querySelector('.workbuddy-import')", '重新打开导入弹窗');
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.workbuddy-import textarea')).some(input=>input.value)"), false, '取消后清除凭据草稿');
  await screenshot('ui-workbuddy-import');
  await fill(accountsInput, accountList);
  await fill(tokensInput, tokenResponse(fixtureToken(importedUser, exp - 7200, 'expired')));
  await evaluate(tryImport);
  await waitFor("document.querySelector('.workbuddy-import [role=alert]')?.textContent.includes('Access Token 已过期')", '拒绝过期的令牌');
  await fill(tokensInput, tokenResponse());
  await evaluate(tryImport);
  await waitFor(`!document.querySelector('.workbuddy-import') && document.querySelector('.n-drawer input[placeholder=user_id]').value===${JSON.stringify(importedUser)}`, '导入后填入渠道表单');
  assert.equal(workBuddySavePayload, undefined, '导入不自动提交凭据');
  await evaluate("Array.from(document.querySelectorAll('.n-drawer button')).find(b => b.textContent.trim() === '保存').click()");
  await waitFor("!document.querySelector('.n-drawer')", '保存已导入的 WorkBuddy 凭据');
  const { userId, uin: savedUin, expiresAt, accessToken: savedAccess, refreshToken: savedRefresh, accountsJson, tokensJson } = workBuddySavePayload;
  assert.deepEqual([userId, savedUin, expiresAt], [importedUser, uin, exp * 1000]);
  assert.ok(savedAccess === accessToken && savedRefresh === refreshToken, '提交正确的两个令牌');
  assert.ok(accountsJson === undefined && tokensJson === undefined, '不提交原始 JSON');
  await navigate('API Keys');
  await waitFor("document.body.textContent.includes('桌面客户端')", '密钥列表');
  await waitFor("document.querySelector('.keys-table .quota-caption')?.textContent === '83%'", '进度取最高日配额用量');
  const keyCells = await tableFields('.keys-table', '桌面客户端');
  assert.deepEqual([keyCells['名称'], keyCells['密钥前缀'], keyCells['今日请求'], keyCells['今日费用'], keyCells['日配额进度'], keyCells['到期时间']], ['桌面客户端', keys[0].prefix, '83', '$0.00000', '83%', '长期有效'], '各密钥字段独占一个单元格');
  assert.ok(await evaluate("!!document.querySelector('.keys-table .n-data-table-tbody [role=switch]')"), '启用状态仍可切换');
  await evaluate("document.querySelector('[aria-label=选择密钥显示列]').click()");
  for (const field of ['当前并发', '并发上限', '每分钟上限', '已用请求', '请求上限']) await press('.column-options .n-checkbox', field);
  const keyExtraCells = await tableFields('.keys-table', '桌面客户端');
  assert.deepEqual([keyExtraCells['当前并发'], keyExtraCells['并发上限'], keyExtraCells['每分钟上限'], keyExtraCells['已用请求'], keyExtraCells['请求上限']], ['2', '5', '60', '238', '10,000'], '并发、速率和累计请求单独成列');
  assert.ok((await tableGeometry('.keys-table')).extra > 0, '选列较多时保留表格内部横向滚动');
  await noOverflow('密钥增加显示列');
  assert.ok(await evaluate("JSON.parse(localStorage.getItem('station:keyColumns')).includes('requestLimit')"), '记住选择的密钥列');
  await press('.column-pop-head button', '恢复默认');
  await evaluate("document.querySelector('[aria-label=选择密钥显示列]').click()");
  assert.ok(await evaluate("document.querySelector('.keys-table .quota-fill').classList.contains('fill-warning')"));
  await evaluate("document.querySelector('.keys-table .quota-cell button').click()");
  await waitFor("document.querySelector('.quota-popover-grid')?.textContent.includes('238 / 500')", '展开每月配额明细');
  await evaluate("document.querySelector('.keys-table .quota-cell button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
  await waitFor("document.querySelector('.keys-table .quota-cell button').getAttribute('aria-expanded') === 'false'", '键盘关闭配额明细');
  await tableFits('.keys-table', '桌面密钥');
  await screenshot('ui-keys-desktop');
  await evaluate("Array.from(document.querySelectorAll('button')).find(button=>button.textContent.trim()==='生成 API Key').click()");
  await waitFor("!!document.querySelector('.key-modal')", '生成密钥弹窗');
  await screenshot('ui-key-modal');
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.key-modal .n-input-number input')).every(input=>input.getAttribute('autocomplete')==='off')"), true, '密钥配额字段关闭自动填充');
  await evaluate("Array.from(document.querySelectorAll('.key-modal button')).find(button=>button.textContent.trim()==='取消').click()");
  await navigate('请求记录');
  await waitFor("document.querySelectorAll('.n-data-table-tbody tr').length >= 10", '请求列表');
  assert.equal(await evaluate("document.querySelectorAll('.requests-table .n-data-table-th').length"), 9);
  assert.equal((await tableFields('.requests-table', records[0].model))['访问 IP'], records[0].client, '请求记录默认以独立列显示访问 IP');
  const requestsWide = await tableFits('.requests-table', '请求列表');
  await screenshot('ui-requests-desktop');
  await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='详情').click()");
  await waitFor("Array.from(document.querySelectorAll('.request-details dt')).some(field => field.textContent === '缓存读取 Tokens')", '缓存请求详情');
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.request-details dt')).find(field=>field.textContent==='缓存读取 Tokens').nextElementSibling.textContent"), '48');
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.request-details dt')).find(field=>field.textContent==='访问 IP')?.nextElementSibling.textContent"), records[0].client, '详情显示访问 IP');
  await screenshot('ui-request-detail');
  await waitFor("!!document.querySelector('.inline-inspector') && !document.querySelector('.n-drawer')", '桌面在列表旁内联检视');
  const requestsSplit = await tableFits('.requests-table', '内联详情旁的请求列表');
  assert.ok(requestsWide.columns['模型'] > requestsSplit.columns['模型'], '检视面板改变容器宽度时重排列宽');
  assert.ok(Math.abs(requestsWide.columns['操作'] - requestsSplit.columns['操作']) <= 1, '操作列保持紧凑');
  await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))");
  await waitFor("document.querySelector('.inline-inspector').textContent.includes('request-1')", '键盘切换下一条日志');
  await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
  await waitFor("!document.querySelector('.inline-inspector')", 'Esc 关闭内联检视');

  testRequestFilters = true;
  await evaluate("document.querySelector('[aria-label=刷新]').click()");
  await waitFor("document.querySelector('.requests-page .workspace-footer')?.textContent.includes('共 40 条记录') && Array.from(document.querySelectorAll('.n-pagination-item')).some(el => el.textContent.trim() === '2')", '分页夹具加载');
  await evaluate("Array.from(document.querySelectorAll('.n-pagination-item')).find(el => el.textContent.trim() === '2').click()");
  await waitFor("document.querySelector('.requests-page .n-data-table-tbody').textContent.includes('second-page-model')", '查询第 2 页');
  const filterStart = requestQueries.length;
  await evaluate("document.querySelector('[aria-label=筛选模型]').focus()");
  await fill('[aria-label=筛选模型]', 'slow-filter');
  const filterDeadline = Date.now() + 4000;
  while (!requestQueries.slice(filterStart).some(params => params.get('model') === 'slow-filter') && Date.now() < filterDeadline) await new Promise(resolve => setTimeout(resolve, 30));
  assert.ok(requestQueries.slice(filterStart).some(params => params.get('model') === 'slow-filter'), '发出第一条筛选请求');
  await fill('[aria-label=筛选模型]', 'new-filter');
  await waitFor("document.querySelector('.requests-page .n-data-table-tbody').textContent.includes('new-filter')", '新筛选快速响应');
  await new Promise(resolve => setTimeout(resolve, 950));
  assert.deepEqual(requestQueries.slice(filterStart).map(params => [params.get('model'), params.get('page')]), [['slow-filter', '1'], ['new-filter', '1']], '每次筛选只请求第一页一次');
  assert.ok(await evaluate("document.querySelector('.requests-page .n-data-table-tbody').textContent.includes('new-filter')"), '旧响应不会覆盖新筛选');
  testRequestFilters = false;
  await fill('[aria-label=筛选模型]', '');
  await navigate('用量统计');
  await waitFor("!!document.querySelector('.usage-chart .chart-disconnected') && !!document.querySelector('.ranking-table tbody td')", '用量趋势单独显示客户端断开');
  await tableFits('.ranking-table', '桌面用量排行');
  const usageCells = await tableFields('.ranking-table', 'WorkBuddy');
  assert.deepEqual([usageCells['请求数'], usageCells['失败数'], usageCells['客户端断开'], usageCells['平均耗时'], usageCells['平均首字延迟'], usageCells['已知费用（USD）']], ['10', '0', '1', '2.22 s', '418 ms', '$0.00000'], '计数、延迟和费用分别使用独立列');
  await evaluate("document.querySelector('[aria-label=选择用量显示列]').click()");
  for (const field of ['输入 Tokens', '费用已知样本数']) await press('.column-options .n-checkbox', field);
  const usageExtraCells = await tableFields('.ranking-table', 'WorkBuddy');
  assert.deepEqual([usageExtraCells['输入 Tokens'], usageExtraCells['费用已知样本数']], ['1,370', '10'], 'Token 细项和费用样本单独成列');
  await press('.column-pop-head button', '恢复默认');
  await evaluate("document.querySelector('[aria-label=选择用量显示列]').click()");
  const chartGeometry = await evaluate("(() => { const svg = document.querySelector('.usage-chart'); return [svg.viewBox.baseVal.width, svg.getBoundingClientRect().width]; })()");
  assert.ok(Math.abs(chartGeometry[0] - chartGeometry[1]) < 1, '图表使用绘图区实际宽度');
  await evaluate("document.querySelector('.usage-chart .chart-disconnected').parentNode.querySelector('.chart-hit-slot').dispatchEvent(new PointerEvent('pointerenter'))");
  await waitFor("Array.from(document.querySelectorAll('.chart-tooltip .tooltip-row')).some(el => el.firstChild.textContent === '客户端断开' && el.lastChild.textContent === '1')", '悬停显示真实断开数量');
  await evaluate("(() => { const chart = document.querySelector('.chart-stage'); chart.focus(); chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })); })()");
  await waitFor("!!document.querySelector('.chart-tooltip[role=status]') && !!document.querySelector('.chart-crosshair')", '键盘检视趋势');
  const firstBucket = await evaluate("document.querySelector('.tooltip-time').textContent");
  await evaluate("document.querySelector('.chart-stage').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))");
  assert.notEqual(await evaluate("document.querySelector('.tooltip-time').textContent"), firstBucket, '键盘可跳到末尾时间桶');
  await evaluate("document.querySelector('.chart-stage').blur()");
  await screenshot('ui-usage-desktop');
  await navigate('使用文档');
  await waitFor("document.querySelectorAll('.doc-section').length===4", '文档页面');
  await noOverflow('桌面文档');
  await screenshot('ui-docs-desktop');
  console.log('密钥、请求、用量和文档页面检查通过');
  await evaluate("document.querySelector('[aria-label=文档接入渠道] .n-base-selection').click()");
  await waitFor("!!Array.from(document.querySelectorAll('.n-base-select-option')).find(option=>option.textContent.trim()==='OpenRouter')", '渠道选项');
  await evaluate("Array.from(document.querySelectorAll('.n-base-select-option')).find(option=>option.textContent.trim()==='OpenRouter').click()");
  await waitFor("document.querySelector('#docs-connect .copy-field').textContent.includes('/p/openrouter/v1')", '短地址示例');
  assert.ok(await evaluate("document.querySelector('#docs-examples pre').textContent.includes('openrouter/free')"), '示例模型随渠道变化');
  await evaluate("window.__copied='';document.execCommand=()=>{window.__copied=document.querySelector('textarea').value;return true};document.querySelector('[aria-label=\"复制文档 Base URL\"]').click()");
  await waitFor("window.__copied==='http://ui.proxy.test/p/openrouter/v1'", '复制短地址');
  await evaluate("document.querySelector('#docs-examples').scrollIntoView(); Array.from(document.querySelectorAll('.n-tabs-tab')).find(t=>t.textContent.trim()==='Python').click()");
  await waitFor("document.querySelector('#docs-examples pre').textContent.includes('import urllib.request')", 'Python 示例切换');
  await evaluate("document.querySelector('[aria-label=文档流式响应]').click()");
  await waitFor("document.querySelector('#docs-examples pre').textContent.includes('for line in response')", '流式示例');
  await screenshot('ui-docs-example');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await evaluate('window.scrollTo(0,0)');
  await noOverflow('手机文档');
  await screenshot('ui-docs-mobile');
  await navigate('渠道');
  await waitFor("document.querySelectorAll('.provider-name').length===2", '手机渠道');
  await noOverflow('手机渠道');
  await screenshot('ui-providers-mobile');
  async function fixedActions(label) {
    const before = await evaluate(`(() => {
      const cell = document.querySelector('.n-data-table-tbody tr td:last-child');
      const rect = cell.getBoundingClientRect();
      return { left: rect.left, right: rect.right, position: getComputedStyle(cell).position, viewport: innerWidth };
    })()`);
    assert.equal(before.position, 'sticky', label + ' 操作列使用固定定位');
    assert.ok(before.right <= before.viewport + 1 && before.left >= 0, label + ' 操作列在可视区域');
    await evaluate(`document.querySelectorAll('.n-data-table .n-scrollbar-container').forEach(element => { element.scrollLeft = 240; element.dispatchEvent(new Event('scroll')); })`);
    await new Promise(resolve => setTimeout(resolve, 100));
    const after = await evaluate("document.querySelector('.n-data-table-tbody tr td:last-child').getBoundingClientRect().right");
    assert.ok(Math.abs(after - before.right) < 2, label + ' 横向滚动时操作列不移动');
  }
  assert.equal(await evaluate("document.querySelectorAll('.channel-list .channel-record').length"), 2, '手机渠道使用分字段列表');
  for (const field of ['状态', '健康状态', '代理入口', '模型数', '优先级', '重置日期', '操作']) {
    assert.ok(await evaluate(`Array.from(document.querySelectorAll('.channel-record dt')).some(dt => dt.textContent === ${JSON.stringify(field)})`), '手机渠道保留 ' + field);
  }
  await evaluate("document.querySelector('.channel-record [aria-label=编辑]').click()");
  await waitFor("!!document.querySelector('.n-drawer')", '手机可编辑渠道');
  await noOverflow('手机渠道抽屉');
  await evaluate("document.querySelector('.n-drawer .n-base-close').click()");
  await navigate('API Keys');
  await waitFor("document.querySelector('.key-list')?.textContent.includes('桌面客户端')", '手机密钥分字段列表');
  assert.ok(await evaluate("document.querySelector('.key-list').textContent.includes('60 次/分钟') && document.querySelector('.key-list').textContent.includes('83%')"), '手机密钥仍保留额度和用量');
  await noOverflow('手机密钥展开');
  await screenshot('ui-keys-mobile');
  await evaluate("document.querySelector('.key-list [aria-label=编辑]').click()");
  await waitFor("!!document.querySelector('.key-modal')", '手机密钥可编辑');
  await press('.key-modal button', '取消');
  await navigate('请求记录');
  await waitFor("document.querySelectorAll('.request-list li').length >= 10", '手机请求分字段列表');
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.request-list li:first-child dt')).find(field=>field.textContent==='访问 IP')?.nextElementSibling.textContent"), records[0].client, '手机请求列表显示访问 IP');
  await evaluate("document.querySelector('[aria-label=选择显示字段]').click()");
  await waitFor("!!document.querySelector('.column-options')", '手机可自定义请求字段');
  await press('.column-options .n-checkbox', '状态码');
  await waitFor("Array.from(document.querySelectorAll('.request-list li:first-child dt')).some(field => field.textContent === '状态码')", '手机请求保留字段配置');
  await press('.column-options .n-checkbox', '状态码');
  await evaluate("document.querySelector('[aria-label=选择显示字段]').click()");
  await evaluate("document.querySelectorAll('.request-list li')[8].querySelector('[aria-label=请求详情]').click()");
  await waitFor("document.querySelector('.request-error-explanation')?.textContent.includes('客户端关闭了连接')", '客户端断开说明');
  await screenshot('ui-request-disconnected');
  await evaluate("document.querySelector('.n-drawer .n-base-close').click()");
  await navigate('渠道');
  await waitFor("document.querySelectorAll('.provider-name').length===2", '返回渠道');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
  await noOverflow('320px 渠道');
  await evaluate("document.querySelector('.mobile-menu').click()");
  await waitFor("document.querySelector('.sidebar-open') && document.activeElement.classList.contains('rail-close')", '手机菜单打开并聚焦关闭按钮');
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await waitFor("!document.querySelector('.sidebar-open') && document.activeElement.classList.contains('mobile-menu')", 'Escape 关闭菜单并返回焦点');
  await evaluate("document.activeElement.blur(); document.querySelectorAll('.n-message .n-base-close').forEach(button=>button.click())");
  await screenshot('ui-providers-small');
  await evaluate("document.querySelectorAll('.n-message .n-base-close').forEach(button=>button.click())");
  await waitFor("!document.querySelector('.n-message')", '已有 Message 提示消失');
  bootstrapDelay = 500;
  const beforeRefresh = bootstrapRequests;
  await evaluate('window.__autoRefresh()');
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(bootstrapRequests > beforeRefresh, '自动刷新发出请求');
  assert.equal(await evaluate("Boolean(document.querySelector('.connection-actions .n-button--loading') || document.querySelector('.n-data-table .n-spin') || document.querySelector('.page-error'))"), false, '自动刷新不显示加载动画或错误横幅');
  await new Promise(resolve => setTimeout(resolve, 600));
  bootstrapFailure = true;
  await evaluate('window.__autoRefresh()');
  await waitFor("document.querySelector('.service-status').textContent.includes('连接中断')", '静默刷新失败');
  assert.equal(await evaluate("Boolean(document.querySelector('.page-error') || document.querySelector('.n-message'))"), false, '自动刷新失败不显示横幅或消息');
  assert.equal(await evaluate("document.querySelectorAll('.provider-name').length"), 2, '自动刷新失败保留原内容');
  bootstrapFailure = false;
  await evaluate("document.querySelector('[aria-label=刷新]').click()");
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(await evaluate("Boolean(document.querySelector('.connection-actions .n-button--loading'))"), true, '手动刷新保留加载反馈');
  await waitFor("document.querySelector('.service-status').textContent.includes('已连接') && !document.querySelector('.connection-actions .n-button--loading')", '手动刷新完成');
  await waitFor("!!Array.from(document.querySelectorAll('.n-message')).find(message=>message.textContent.includes('已刷新'))", '手动刷新成功使用 Message');
  await evaluate("document.querySelectorAll('.n-message .n-base-close').forEach(button=>button.click())");
  bootstrapFailure = true;
  await evaluate("document.querySelector('[aria-label=刷新]').click()");
  await waitFor("!!Array.from(document.querySelectorAll('.n-message')).find(message=>message.textContent.includes('模拟短暂断网'))", '手动刷新失败使用 Message');
  bootstrapFailure = false;
  bootstrapDelay = 0;
  await evaluate("document.querySelectorAll('.n-message .n-base-close').forEach(button=>button.click())");
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await navigate('渠道');
  await evaluate("document.querySelector('[aria-label=筛选渠道状态] .n-base-selection').click()");
  await waitFor("Array.from(document.querySelectorAll('.n-base-select-option')).some(option=>option.textContent.trim()==='停用')", '渠道状态下拉选项');
  await evaluate("Array.from(document.querySelectorAll('.n-base-select-option')).find(option=>option.textContent.trim()==='停用').click()");
  await waitFor("document.querySelectorAll('.provider-name').length===0", '渠道停用筛选');
  await evaluate("document.querySelector('[aria-label=筛选渠道状态] .n-base-selection').click()");
  await waitFor("Array.from(document.querySelectorAll('.n-base-select-option')).some(option=>option.textContent.trim()==='全部状态')", '全部渠道状态');
  await evaluate("Array.from(document.querySelectorAll('.n-base-select-option')).find(option=>option.textContent.trim()==='全部状态').click()");
  async function selectOption(label, option) {
    await waitFor("!Array.from(document.querySelectorAll('.n-base-select-option')).some(el => el.offsetWidth)", '前一个下拉已关闭');
    await evaluate(`document.querySelector('[aria-label="${label}"] .n-base-selection').click()`);
    const find = `Array.from(document.querySelectorAll('.n-base-select-option')).find(el => el.textContent.trim() === ${JSON.stringify(option)} && el.offsetWidth)`;
    await waitFor(`!!${find}`, option + ' 选项');
    await evaluate(`${find}.click()`);
  }
  async function press(selector, label) {
    const find = `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(el => el.textContent.trim() === ${JSON.stringify(label)} && el.offsetWidth)`;
    await waitFor(`!!${find}`, label + ' 可见');
    await evaluate(`${find}.click()`);
  }
  async function fill(selector, value) {
    await evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  }
  await selectOption('筛选渠道类型', 'OpenRouter');
  await waitFor("document.querySelectorAll('.provider-name').length === 1 && document.querySelector('.provider-name').textContent === 'OpenRouter'", '渠道类型筛选');
  await fill('[aria-label="搜索渠道"]', '不存在的渠道');
  await waitFor("document.querySelector('.n-empty')?.textContent.includes('无匹配渠道')", '按名称搜索渠道');
  await fill('[aria-label="搜索渠道"]', 'openrouter');
  await waitFor("document.querySelector('.provider-name')?.textContent === 'OpenRouter'", '按标识搜索渠道');
  await fill('[aria-label="搜索渠道"]', '');
  // 故意延迟返回保存前的渠道快照，验证保存时不会丢弃新的刷新。
  bootstrapBlocked = true;
  await evaluate("document.querySelector('.refresh-button').click()");
  for (let i = 0; i < 50 && !resumeBootstrap; i++) await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(typeof resumeBootstrap, 'function', '发出保存前的刷新');
  await press('.provider-toolbar button', '添加渠道');
  await waitFor("!!document.querySelector('.n-drawer [aria-label=渠道名称]')", '新增渠道表单');
  await selectOption('渠道类型', '智谱 / Z.ai');
  await waitFor(`document.querySelector('.n-drawer [aria-label="上游 API Key"]')?.type === 'password'`, '智谱 API Key 密码框');
  assert.ok(await evaluate("!!document.querySelector('.n-drawer a[href=\"#channel-guide/zai\"][target=_blank]')"), '新增渠道切换类型后指南链接同步');
  await selectOption('上游地址', '智谱 GLM Coding Plan');
  await waitFor("document.querySelector('.n-drawer [aria-label=上游地址]').textContent.includes('智谱 GLM Coding Plan')", 'API 入口已切换');
  await screenshot('ui-zai-channel');
  await fill('.n-drawer [aria-label="上游 API Key"]', 'fixture-zai-key');
  await fill('.n-drawer [aria-label=渠道名称]', 'UI 新增渠道');
  await press('.n-drawer button', '保存');
  const row = "Array.from(document.querySelectorAll('.n-data-table-tbody tr')).find(row => row.textContent.includes('ui-created'))";
  await waitFor("Array.from(document.querySelectorAll('.n-message')).some(el=>el.textContent.includes('已保存'))", '刷新未返回时保存成功');
  bootstrapBlocked = false;
  resumeBootstrap();
  await selectOption('筛选渠道类型', '智谱 / Z.ai');
  await waitFor(`${row}?.textContent.includes('UI 新增渠道')`, '新增后列表刷新');
  await evaluate(`${row}.querySelector('[aria-label=编辑]').click()`);
  await waitFor("document.querySelector('.n-drawer [aria-label=渠道名称]')?.value === 'UI 新增渠道'", '编辑加载已保存的值');
  await waitFor(`document.querySelector('.n-drawer [aria-label="上游 API Key"]')?.placeholder === '已保存，留空保留'`, '编辑时已保存的密钥不回显');
  assert.equal(await evaluate(`document.querySelector('.n-drawer [aria-label="上游 API Key"]').value`), '');
  await fill('.n-drawer [aria-label=渠道名称]', 'UI 编辑渠道');
  await press('.n-drawer .n-tabs-tab', '模型 (1)');
  await fill('.n-drawer [aria-label="模型 ID 1"]', 'glm-alias');
  await press('.model-editor button', '获取模型');
  await waitFor("Array.from(document.querySelectorAll('.n-message')).some(el=>el.textContent.includes('请手动添加模型 ID'))", '入口不支持时提示手动添加');
  await evaluate("document.querySelectorAll('.n-message .n-base-close').forEach(button=>button.click())");
  await press('.model-editor button', '获取模型');
  await waitFor("!!document.querySelector('.model-catalog')", '显示可选模型目录');
  assert.equal(await evaluate("document.querySelectorAll('.model-editor tbody tr').length"), 1, '拉取目录不会自动修改已有模型');
  await selectOption('选择要导入的模型', 'glm-5.3');
  await screenshot('ui-zai-model-catalog');
  await press('.model-catalog button', '添加所选');
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.model-editor tbody tr')).map(row=>Array.from(row.querySelectorAll('input')).map(input=>input.value))"), [['glm-alias', 'glm-5.4'], ['glm-5.3', 'glm-5.3']]);
  await press('.n-drawer button', '保存');
  await waitFor(`${row}?.textContent.includes('UI 编辑渠道')`, '编辑后列表刷新');
  assert.deepEqual(providers.find(provider => provider.id === fixtureId).models, [{ id: 'glm-alias', upstream: 'glm-5.4' }, { id: 'glm-5.3', upstream: 'glm-5.3' }], '保存时仅提交选中的模型');
  await evaluate(`${row}.querySelector('.n-switch').click()`);
  await waitFor(`${row}?.querySelector('.n-switch')?.getAttribute('aria-checked') === 'true'`, '渠道启用');
  assert.ok(await evaluate(`${row}.querySelector('[aria-label=删除]').disabled`), '启用渠道不能删除');
  await evaluate(`${row}.querySelector('.n-switch').click()`);
  await waitFor("document.querySelector('.provider-disable-modal')?.textContent.includes('无有效 API Key')", '没有授权密钥的渠道也显示停用确认');
  await press('.provider-disable-modal button', '确认停用');
  await waitFor(`${row}?.querySelector('.n-switch')?.getAttribute('aria-checked') === 'false'`, '渠道停用');
  await evaluate(`${row}.querySelector('[aria-label=删除]').click()`);
  await waitFor("document.querySelector('.n-popconfirm')?.textContent.includes('UI 编辑渠道')", '删除确认显示渠道名称');
  await press('.n-popconfirm button', '取消');
  await waitFor("!document.querySelector('.n-popconfirm')", '取消删除关闭确认框');
  assert.ok(await evaluate(`!!${row}`), '取消删除保留渠道');
  await evaluate(`${row}.querySelector('[aria-label=删除]').click()`);
  await waitFor("!!document.querySelector('.n-popconfirm')", '重新打开删除确认');
  await press('.n-popconfirm button', '删除');
  await waitFor(`!${row}`, '渠道删除后列表刷新');
  await press('.provider-toolbar button', '添加渠道');
  await waitFor("!!document.querySelector('.n-drawer [aria-label=渠道名称]')", '新增 Cloudflare 渠道表单');
  await selectOption('渠道类型', 'Cloudflare Workers AI');
  await waitFor(`document.querySelector('.n-drawer [aria-label="Cloudflare API Token"]')?.type === 'password'`, 'Cloudflare Token 密码框');
  assert.ok(await evaluate("!!document.querySelector('.n-drawer a[href=\"#channel-guide/cloudflare\"][target=_blank]')"), 'Cloudflare 凭据指南入口');
  await fill('.n-drawer [aria-label="Cloudflare Account ID"]', cloudflareAccountId);
  await fill('.n-drawer [aria-label="Cloudflare API Token"]', 'fixture-cloudflare-token');
  await screenshot('ui-cloudflare-channel');
  await press('.n-drawer button', '保存');
  await waitFor("!document.querySelector('.n-drawer')", '保存没有模型的 Cloudflare 草稿');
  await selectOption('筛选渠道类型', 'Cloudflare Workers AI');
  const cfRow = "Array.from(document.querySelectorAll('.n-data-table-tbody tr')).find(row => row.textContent.includes('/p/cloudflare/v1'))";
  await waitFor(`!!${cfRow}`, 'Cloudflare 渠道出现在列表');
  const cfCells = await tableFields('.providers-page', '/p/cloudflare/v1');
  assert.deepEqual([cfCells['套餐'], cfCells['免费余量（N）']], ['Workers Paid', '8,750'], '套餐和余量独立列');
  await evaluate(`${cfRow}.querySelector('[aria-label=编辑]').click()`);
  await waitFor(`document.querySelector('.n-drawer [aria-label="Cloudflare API Token"]')?.placeholder === '已保存，留空保留'`, '已保存的 Cloudflare Token 不回显');
  assert.equal(await evaluate(`document.querySelector('.n-drawer [aria-label="Cloudflare API Token"]').value`), '');
  await press('.n-drawer .n-tabs-tab', '模型 (0)');
  await press('.model-editor button', '获取模型');
  await waitFor("!!document.querySelector('.model-catalog')", 'Cloudflare 模型目录可以选择');
  await selectOption('选择要导入的模型', cloudflareModel);
  await press('.model-catalog button', '添加所选');
  await press('.n-drawer button', '保存');
  await waitFor("!document.querySelector('.n-drawer')", 'Cloudflare 模型映射保存');
  assert.deepEqual(providers.find(provider => provider.id === cloudflareFixtureId).models, [{ id: cloudflareModel, upstream: cloudflareModel }]);
  await evaluate(`${cfRow}.querySelector('[aria-label=删除]').click()`);
  await waitFor("!!document.querySelector('.n-popconfirm')", '删除测试用 Cloudflare 草稿');
  await press('.n-popconfirm button', '删除');
  await waitFor(`!${cfRow}`, 'Cloudflare 测试夹具已清理');
  await selectOption('筛选渠道类型', 'OpenRouter');
  await evaluate("document.querySelectorAll('.n-message .n-base-close').forEach(button=>button.click())");
  console.log('渠道搜索、条件筛选、新增、编辑、启停和删除检查通过');
  await navigate('API Keys');
  await waitFor("document.body.textContent.includes('桌面客户端')", '轮换密钥入口');
  await evaluate("Array.from(document.querySelectorAll('button')).find(button=>button.textContent.trim()==='编辑').click()");
  await waitFor("!!Array.from(document.querySelectorAll('.key-modal button')).find(button=>button.textContent.trim()==='轮换密钥')", '轮换按钮');
  await evaluate("Array.from(document.querySelectorAll('.key-modal button')).find(button=>button.textContent.trim()==='轮换密钥').click()");
  await waitFor("!!document.querySelector('.n-popconfirm')", '轮换确认');
  keyRotationDelay = 500;
  await evaluate("document.querySelector('.n-popconfirm__action .n-button--primary-type').click()");
  await waitFor("!!document.querySelector('.key-modal .n-button--loading')", '轮换进行中');
  assert.equal(await evaluate("!!document.querySelector('.key-modal > .n-card__close')"), false, '密钥生成中不能关闭弹窗');
  await waitFor("document.querySelector('.key-modal textarea')?.value==='sk-pc-ui-fixture-rotated-secret'", '新密钥仅在弹窗展示');
  await screenshot('ui-key-rotation');
  await evaluate("Array.from(document.querySelectorAll('.key-modal button')).find(button=>button.textContent.trim()==='已保存').click()");
  await navigate('模型检测');
  await waitFor("!!document.querySelector('.model-tests-page .workspace-summary')", '模型检测页面');
  await waitFor("Array.from(document.querySelectorAll('.n-data-table-tr')).filter(row=>row.textContent.includes('429') && row.textContent.includes('上游限流')).length === 2", '模型检测显示新旧上游限流分类');
  await evaluate("document.querySelector('.model-tests-table tbody [role=checkbox]').click()");
  await waitFor("document.querySelector('.model-tests-page .workspace-footer')?.textContent.includes('已勾选 1 个')", '表格勾选状态正常回传');
  await evaluate("document.querySelector('.model-tests-table tbody [role=checkbox]').click()");
  await noOverflow('桌面模型检测');
  await screenshot('ui-model-tests-desktop');
  await navigate('在线调试');
  await waitFor("!!document.querySelector('#playground-prompt')", '在线调试页面');
  await evaluate("(()=>{const input=document.querySelector('#playground-prompt');input.value='fixture prompt';input.dispatchEvent(new Event('input',{bubbles:true}))})()");
  await press('.playground-editor-footer button', '发送请求');
  await waitFor("document.querySelector('.playground-response-text')?.textContent==='模拟回答'", '流式调试输出');
  await waitFor("document.querySelector('.playground-result .n-tag')?.textContent==='已完成'", '调试完成');
  await evaluate("document.querySelectorAll('.n-message .n-base-close').forEach(button=>button.click())");
  await noOverflow('桌面在线调试');
  assert.ok(await evaluate(`(() => {
    const [config, editor, result] = ['.playground-connections', '.playground-editor', '.playground-result'].map(selector => document.querySelector(selector).getBoundingClientRect());
    return config.bottom <= editor.top && editor.right <= result.left && result.top === editor.top;
  })()`), '宽屏调试连接栏在顶部，编辑和结果并排');
  await screenshot('ui-playground-desktop');
  playgroundFailure = true;
  await press('.playground-editor-footer button', '发送请求');
  await waitFor("document.querySelector('.playground-result .n-tag')?.textContent==='失败'", '上游401反馈');
  assert.equal(await evaluate("!!document.querySelector('.login-form')"), false, '上游401不会退出管理登录');
  playgroundFailure = false;
  await evaluate("document.querySelectorAll('.n-message .n-base-close').forEach(button=>button.click())");
  await navigate('设置');
  await waitFor("!!document.querySelector('.settings-layout')", '设置页面');
  await noOverflow('桌面设置');
  assert.ok(await evaluate("document.querySelector('.settings-navigation').getBoundingClientRect().bottom <= document.querySelector('#settings-backups').getBoundingClientRect().top"), '设置导航在内容上方');
  await screenshot('ui-settings-desktop');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
  for (const [name, selector, screenshotName] of [['模型检测', '.model-tests-page .workspace-summary', 'ui-model-tests-mobile'], ['在线调试', '#playground-prompt', 'ui-playground-mobile'], ['设置', '.settings-layout', 'ui-settings-mobile'], ['请求记录', '.usage-filter-bar', 'ui-requests-mobile']]) {
    await navigate(name); await waitFor(`!!document.querySelector(${JSON.stringify(selector)})`, name + '手机页面');
    await noOverflow('320px ' + name); await screenshot(screenshotName);
  }
  await waitFor("!!document.querySelector('[aria-label=更多筛选]')", '窄屏更多筛选');
  await evaluate("document.querySelector('[aria-label=更多筛选]').click()");
  await waitFor("!!document.querySelector('[aria-label=\"筛选请求 ID\"]')", '请求追踪筛选');
  assert.equal(await evaluate("(()=>{const rect=document.querySelector('[aria-label=\"筛选请求 ID\"]').getBoundingClientRect();return rect.left>=0&&rect.right<=innerWidth})()"), true, '窄屏更多筛选字段应完整可见');
  await evaluate("(()=>{const input=document.querySelector('[aria-label=\"筛选请求 ID\"]');input.value='request-1';input.dispatchEvent(new Event('input',{bubbles:true}))})()");
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.match(requestQuery, /id=request-1/, '请求ID传递到筛选接口');
  await screenshot('ui-more-filters-mobile');
  await press('.more-filter-actions button', '重置筛选');
  await press('.more-filter-actions button', '完成');
  console.log('新增页面、渠道下拉、密钥轮换、流式调试和窄屏筛选检查通过');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await navigate('渠道接入');
  await waitFor("document.querySelector('.guide-defaults')?.textContent.includes('deepseek-v4.1-flash')", 'WorkBuddy 默认映射来自渠道接口');
  for (const field of ['Access Token', 'Refresh Token', '用户 ID', 'UIN', 'Token 到期时间']) {
    assert.ok(await evaluate(`Array.from(document.querySelectorAll('.guide-fields dt')).some(el=>el.textContent.startsWith(${JSON.stringify(field)}))`), 'WorkBuddy 指南包含 ' + field);
  }
  assert.equal(await evaluate("document.querySelector('#guide-credential-title')?.textContent"), '怎么获取凭据');
  assert.ok(await evaluate("document.querySelector('.guide-access-note')?.textContent.includes('获准接入') && document.querySelector('.guide-flow ol')?.textContent.includes('组织管理员')"), 'WorkBuddy 说明使用范围和无响应时的支持路径');
  const workBuddySteps = await evaluate("Array.from(document.querySelectorAll('.guide-flow ol li'), li => li.textContent)");
  for (const terms of [
    ['网络（Network）', '保留日志（Preserve log）'],
    ['账号列表 JSON', 'console/accounts', 'data.accounts', '响应（Response）'],
    ['令牌响应 JSON', 'console/login/enterprise', 'data.accessToken', 'data.refreshToken'],
    ['导入凭据', '填入表单', '保存'],
  ]) assert.ok(workBuddySteps.some(step => terms.every(term => step.includes(term))), 'WorkBuddy 指南说明 ' + terms.join(' / '));
  await screenshot('ui-channel-guide-desktop');
  await press('.channel-guide-tabs a', 'OpenRouter');
  await waitFor("location.hash === '#channel-guide/openrouter' && !!document.querySelector('.channel-guide a[href=\"https://openrouter.ai/settings/keys\"]') && !!document.querySelector('.channel-guide a[href=\"https://openrouter.ai/models\"]')", 'OpenRouter 官方密钥和模型入口');
  assert.ok(await evaluate("document.querySelector('.guide-flow ol')?.textContent.includes('创建 API Key') && document.querySelector('.guide-fields')?.textContent.includes('OpenRouter → 凭据')"), 'OpenRouter 有创建密钥和填写位置');
  await press('.channel-guide-tabs a', '智谱 / Z.ai');
  await waitFor("location.hash === '#channel-guide/zai' && !!document.querySelector('.channel-guide a[href=\"https://bigmodel.cn/usercenter/proj-mgmt/apikeys\"]') && !!document.querySelector('.channel-guide a[href=\"https://z.ai/manage-apikey/apikey-list\"]')", '智谱和 Z.ai 分开提供密钥入口');
  assert.ok(await evaluate("document.querySelector('.guide-flow a[href$=\"/coding-plan/personal/overview\"]') && document.querySelector('.guide-flow a[href$=\"?z_plan=team\"]') && document.querySelector('.guide-flow ol')?.textContent.includes('套餐概览')"), '国内标准、个人和团队提供不同的取 Key 路径');
  assert.ok(await evaluate("!!document.querySelector('.guide-flow a[href=\"https://z.ai/manage-apikey/coding-plan/team/my-plan\"]') && Array.from(document.querySelectorAll('.guide-flow ol')).some(el=>el.textContent.includes('Team Coding Plan → My Plan'))"), '国际版包含套餐实际菜单和团队创建入口');
  await press('.channel-guide-tabs a', '豆包桌面版');
  await waitFor("location.hash === '#channel-guide/doubao' && document.querySelector('.guide-fields')?.textContent.includes('Cookie')", '豆包指南切换');
  await cdp('Page.reload', { ignoreCache: true });
  await waitFor("document.querySelector('.channel-guide-tabs a[aria-current=page]')?.textContent === '豆包桌面版' && document.querySelector('.guide-defaults')?.textContent.includes('doubao-free')", '豆包指南可通过 URL 直达');
  assert.ok(await evaluate("['check_and_get_text', '浏览器登录 Cookie', '不是凭据响应 JSON', '不要粘贴整条 cURL'].every(text=>document.querySelector('.guide-access-note').textContent.includes(text))"), '豆包指南区分网页请求 Cookie 与桌面版凭据');
  assert.ok(await evaluate("!!document.querySelector('.channel-guide a[href=\"https://docs.volcengine.com/docs/ark/api-key\"][target=_blank][rel~=noopener]')"), '豆包提供官方 API 文档入口');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.ok(await evaluate("document.querySelector('.guide-flow ol')?.textContent.includes('API Key 管理 → 创建 API Key') && document.querySelector('.guide-flow ol')?.textContent.includes('没有火山方舟渠道')"), '火山方舟的取 Key 步骤不误写为桌面 Cookie');
  await noOverflow('390px 豆包接入指南');
  await screenshot('ui-channel-guide-mobile');
  await press('.channel-guide-tabs a', 'Cloudflare Workers AI');
  await waitFor("location.hash === '#channel-guide/cloudflare' && document.querySelector('.guide-fields')?.textContent.includes('Account ID') && document.querySelector('.guide-access-note')?.textContent.includes('Workers Free')", 'Cloudflare 凭据和免费额度说明');
  assert.ok(await evaluate("document.querySelector('ul.guide-steps')?.textContent.includes('@cf/zai-org/glm-4.7-flash') && document.querySelector('ul.guide-steps')?.textContent.includes('Paid access required')"), 'Cloudflare 指南区分免费额度模型和付费模型');
  assert.ok(await evaluate("document.querySelector('.guide-flow ol')?.textContent.includes('Create a Workers AI API Token') && !!document.querySelector('.channel-guide a[href=\"https://developers.cloudflare.com/workers-ai/models/\"]')"), 'Cloudflare 有实际凭据步骤及官方模型目录');
  await noOverflow('390px Cloudflare 接入指南');
  await screenshot('ui-cloudflare-guide');
  await press('.guide-actions button', '配置渠道');
  await waitFor("location.hash === '#providers' && !!document.querySelector('.providers-page')", '指南返回配置渠道');
  console.log('渠道接入指南：5 种渠道、官方入口、抽屉深链接和窄屏通过');
  const routes = [
    ['渠道', '.providers-page', 'providers'], ['API Keys', '[aria-label="密钥列表"]', 'keys'],
    ['渠道接入', '.channel-guide', 'channel-guide'],
    ['用量统计', '.usage-page', 'usage'], ['请求记录', '[aria-label="请求记录"].data-workspace', 'requests'],
    ['模型检测', '.model-tests-page .workspace-summary', 'probes'], ['在线调试', '.playground-workbench', 'playground'],
    ['设置', '.settings-navigation', 'settings'], ['使用文档', '.docs-layout', 'docs'],
  ];
  const layoutWidths = [320, 375, 390, 768, 1024, 1280, 1440, 1920];
  const layoutTables = {
    providers: { selector: '.providers-table', min: 1440, fields: ['名称', '优先级'] },
    keys: { selector: '.keys-table', min: 1024, fields: ['密钥前缀', '今日请求'] },
    usage: { selector: '.ranking-table', min: 1024, fields: ['渠道', '总 Tokens'] },
    requests: { selector: '.requests-table', min: 1024, fields: ['模型', '耗时'] },
    probes: { selector: '.model-tests-table', min: 1280, fields: ['上游模型', '总耗时'] },
    settings: { selector: '.backup-files-table', min: 1280, fields: ['快照文件', '大小（KB）'] },
    docs: { selector: '.doc-table-scroll', min: 1280, fields: ['渠道', '对外模型 ID'] },
  };
  const tableAt1440 = new Map();
  for (const width of layoutWidths) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height: 850, deviceScaleFactor: 1, mobile: width < 640 });
    for (const [name, selector, route] of routes) {
      await navigate(name);
      await waitFor(`!!document.querySelector(${JSON.stringify(selector)}) && location.hash === '#${route}'`, `${width}px ${name} mounted`);
      await noOverflow(`${width}px ${name}`);
      assert.equal(await evaluate("document.querySelector('.connection-bar').offsetHeight"), width <= 860 ? 48 : 92, '双层顶栏高度稳定');
      if (route === 'providers') {
        assert.equal(await evaluate("document.querySelectorAll('.data-workspace > .workspace-summary .metric-item').length"), 3, '渠道概览与列表在同一工作区');
        const clipped = await evaluate(`(() => {
          const scopes = ['.provider-toolbar .search-input', '.provider-toolbar .n-button--primary-type', '.masthead-logout'];
          return scopes.flatMap(selector => {
            const rect = document.querySelector(selector).getBoundingClientRect();
            return rect.left >= -1 && rect.right <= innerWidth + 1 && rect.width ? [] : [{ selector, left: rect.left, right: rect.right, viewport: innerWidth }];
          });
        })()`);
        assert.deepEqual(clipped, [], `${width}px 渠道搜索、新增和账号入口位于视口内`);
      }
      if (width === 1024 && route === 'providers') await fixedActions('1024px ' + name);
      const tableLayout = layoutTables[route];
      if (tableLayout && width >= tableLayout.min) {
        const { columns } = await tableFits(tableLayout.selector, `${width}px ${name}`);
        if (width === 1440) tableAt1440.set(route, columns);
        if (width === 1920) {
          const before = tableAt1440.get(route);
          for (const field of tableLayout.fields) assert.ok(columns[field] > before[field] + 5, `${name}的「${field}」列随容器变宽`);
          if ('操作' in columns) assert.ok(Math.abs(columns['操作'] - before['操作']) <= 1, `${name}的操作列宽度不变`);
        }
      }
      if (width <= 390 && route === 'usage') await waitFor("!!document.querySelector('.ranking-list')", '手机用量排行切换为卡片');
    }
  }
  await cdp('Emulation.setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
  await navigate('设置');
  await press('.settings-navigation button', '导入恢复');
  await waitFor("document.querySelector('.settings-import-form').offsetWidth > 0", '导入恢复标签');
  await noOverflow('320px 导入恢复设置');
  await press('.settings-navigation button', '账号');
  await waitFor("document.querySelector('.settings-account-form').offsetWidth > 0", '账号标签');
  await noOverflow('320px 账号设置');
  console.log(`${routes.length} 个路由通过 ${layoutWidths.join(' / ')}px 布局和顶栏检查`);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await navigate('用量统计');
  await selectOption('时间范围', '近 7 天');
  await fill('[aria-label=筛选模型]', 'deepseek');
  async function drillDown(selector, name, filters) {
    const start = requestQueries.length;
    await press(selector, name);
    await waitFor("location.hash === '#requests' && !!document.querySelector('.requests-table tbody td, .request-list li')", '排行跳转并拉取请求记录');
    const requests = requestQueries.slice(start);
    assert.equal(requests.length, 1, '钻取时只请求一次');
    for (const [key, value] of Object.entries({ page: '1', range: '7d', ...filters })) assert.equal(requests[0].get(key), value, `钻取保留 ${key}`);
  }
  await drillDown('.ranking-table .ranking-name-link', 'WorkBuddy', { providerId: 'provider-0', model: 'deepseek' });
  await navigate('用量统计');
  await press('.ranking-toolbar .seg-pill', '模型');
  await drillDown('.ranking-table .ranking-name-link', 'deepseek-v4.1-flash', { providerId: 'provider-0', model: 'deepseek-v4.1-flash' });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await navigate('用量统计');
  await press('.ranking-toolbar .seg-pill', '密钥');
  await drillDown('.ranking-list .ranking-name-link', '桌面客户端', { providerId: 'provider-0', model: 'deepseek-v4.1-flash', keyId: 'client-1' });
  await waitFor("document.querySelector('.active-filter-strip')?.textContent.includes('密钥: 桌面客户端')", '手机显示钻取筛选');
  await evaluate("document.querySelector('[aria-label=更多筛选]').click()");
  await press('.more-filter-actions button', '重置筛选');
  await press('.more-filter-actions button', '完成');
  console.log('用量排行按渠道、模型和密钥钻取，保留原有筛选并从请求首页加载');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await navigate('渠道');
  providers[1].models = [...providers[0].models, { id: 'extra', upstream: 'extra' }];
  const metric = label => `Array.from(document.querySelectorAll('.metric-strip dt')).find(el=>el.textContent.trim()===${JSON.stringify(label)})?.closest('.metric-item')?.querySelector('.metric-number')?.firstChild?.textContent.trim()`;
  await evaluate("document.querySelector('.refresh-button').click()");
  await waitFor(`${metric('聚合模型总数')} === '3'`, '预览夹具已加载');
  await evaluate("document.querySelectorAll('.n-message .n-base-close').forEach(button=>button.click())");
  previewTraffic = [];
  await press('.provider-toolbar button', '路由预览');
  await waitFor("document.querySelectorAll('.route-preview-table tbody tr').length === 2", '同模型展示两个已授权渠道');
  const first = await tableFields('.route-preview-table', 'WorkBuddy');
  const second = await tableFields('.route-preview-table', 'OpenRouter');
  assert.deepEqual([first['角色'], second['角色'], first['上游模型']], ['首选', '候补', 'deepseek-v4.1-flash']);
  assert.deepEqual([first['地址标识'], second['地址标识']], ['workbuddy', 'openrouter'], '同名渠道可通过地址标识区分');
  assert.equal(await evaluate("document.querySelector('.route-preview-modal').offsetWidth"), 860, '桌面弹窗限制宽度');
  await waitFor("(() => { const modal = document.querySelector('.route-preview-modal'); return Math.abs(modal.getBoundingClientRect().width - modal.offsetWidth) < 0.5; })()", '弹窗打开动画结束');
  await tableFits('.route-preview-table', '路由预览表格');
  await screenshot('ui-route-preview-desktop');
  await selectOption('预览请求入口', '/p/openrouter/v1');
  await waitFor("document.querySelectorAll('.route-preview-table tbody tr').length === 1", '独立入口只展示指定渠道');
  assert.equal((await tableFields('.route-preview-table', 'OpenRouter'))['角色'], '首选');
  await selectOption('预览模型', 'extra');
  await selectOption('预览请求入口', '/p/workbuddy/v1');
  assert.equal((await tableFields('.route-preview-table', 'WorkBuddy'))['排除原因'], '渠道未配置此模型');
  await evaluate('window.__autoRefresh()');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
  await waitFor("document.querySelector('.route-preview-list')?.offsetWidth > 0", '路由预览窄屏使用分字段列表');
  assert.ok(await evaluate("document.querySelector('.route-preview-modal').offsetWidth <= innerWidth - 24"), '手机弹窗保留边距');
  await noOverflow('手机路由预览');
  await screenshot('ui-route-preview-mobile');
  assert.deepEqual(previewTraffic, [], '路由预览只用已加载数据，期间不产生任何业务请求');
  previewTraffic = undefined;
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await waitFor("!document.querySelector('.route-preview-modal')", 'Esc 关闭路由预览');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  console.log('同模型路由预览、独立入口和只读行为检查通过');

  // New flags and disable previews use only bootstrap data. The PATCH handler above only edits fixtures.
  const beforeOperations = structuredClone({ providers, keys });
  const mappings = ids => ids.map(id => ({ id, upstream: id }));
  const impactModels = ['only-first', 'also-healthy', 'only-cooling', 'model-x', 'model-y', 'model-z'];
  providers[0].models = mappings(['only-cooling']);
  providers[0].health = { failures: 3, openUntil: Date.now() + 120000, lastError: 'upstream_timeout' };
  providers[0].lastRefreshOk = false;
  providers[0].lastRefreshError = '续期连接失败';
  providers[1].models = mappings(['also-healthy']);
  providers.push({
    ...publicProvider(providerDefaults('cloudflare')), id: cloudflareFixtureId, name: '停用影响测试', slug: 'impact-check',
    enabled: true, apiKeySet: true, accountId: cloudflareAccountId, models: mappings(impactModels),
    quota: { kind: 'cloudflare', plan: 'paid', usedNeurons: 920, freeLimit: 10000, dailyLimit: 1000, remainingNeurons: 9080,
      freeQuotaOnly: true, source: 'local', requestsToday: 4, resetAt: Date.now() + 120000, checkedAt: Date.now() },
  });
  keys[0].providerIds.push(cloudflareFixtureId);
  await evaluate("document.querySelector('.refresh-button').click()");
  await waitFor(`${metric('已启用渠道')} === '3'`, '渠道运维夹具已同步');
  await evaluate(`(() => {
    Array.from(document.querySelectorAll('.provider-toolbar button')).find(el => el.textContent.trim() === '重置')?.click();
    document.querySelectorAll('.n-message .n-base-close').forEach(el => el.click());
  })()`);
  await selectOption('筛选渠道状态', '待处理 (2)');
  await waitFor("document.querySelectorAll('.providers-table tbody tr').length === 2", '待处理排除正常渠道');
  assert.equal((await tableFields('.providers-table', 'WorkBuddy'))['待处理原因'], '熔断冷却 +1');
  const attentionButton = name => `document.querySelector('[aria-label^="${name} 待处理原因"]')`;
  await evaluate(`${attentionButton('WorkBuddy')}.click()`);
  await waitFor("document.querySelector('.provider-attention-details')?.textContent.includes('续期连接失败')", '待处理详情保留多个原因');
  await evaluate(`${attentionButton('WorkBuddy')}.click()`);
  await selectOption('筛选渠道类型', 'Cloudflare Workers AI');
  await fill('[aria-label="搜索渠道"]', 'impact-check');
  await waitFor("document.querySelectorAll('.providers-table tbody tr').length === 1", '待处理可与类型及标识筛选叠加');
  await evaluate(`${attentionButton('停用影响测试')}.click()`);
  await waitFor("document.querySelector('.provider-attention-details')?.textContent.includes('80 / 1,000 Neurons · 本站估算')", '显示实际保护余量，不误用免费套餐余量');
  await evaluate(`${attentionButton('停用影响测试')}.click()`);
  await evaluate("document.querySelector('[aria-label=卡片视图]').click()");
  await waitFor("document.querySelector('.provider-grid')?.textContent.includes('余量偏低')", '桌面卡片呈现待处理原因');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 375, height: 740, deviceScaleFactor: 1, mobile: true });
  await waitFor("document.querySelector('.channel-list')?.textContent.includes('待处理原因')", '手机卡片呈现待处理原因');
  await noOverflow('手机待处理渠道');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await waitFor("!!document.querySelector('[aria-label=表格视图]')", '恢复桌面渠道');
  await evaluate("document.querySelector('[aria-label=表格视图]').click()");
  await press('.provider-toolbar button', '重置');

  const impactSwitch = `document.querySelector('[aria-label="启用 停用影响测试"]')`;
  const openImpact = () => evaluate(`(() => { const button = ${impactSwitch}; button.focus(); button.click(); })()`);
  const writesBeforeDisable = providerPatches.length;
  await openImpact();
  await waitFor("document.querySelectorAll('.disable-impact-table tbody tr').length === 5", '列表停用前显示按风险分页的影响');
  const lost = await tableFields('.disable-impact-table', 'only-first');
  assert.deepEqual(Object.values(lost), ['桌面客户端', keys[0].prefix, 'only-first', '无候补']);
  assert.equal((await tableFields('.disable-impact-table', 'only-cooling'))['候补状态'], '候补均冷却');
  assert.ok(await evaluate("document.querySelector('.disable-endpoint')?.textContent.includes('/p/impact-check/v1 停用后不可用')"), '预览独立入口影响');
  await press('.disable-impact-pages .n-pagination-item', '2');
  await waitFor("document.querySelector('.disable-impact-table tbody')?.textContent.includes('also-healthy')", '查看后续候补分页');
  assert.equal((await tableFields('.disable-impact-table', 'also-healthy'))['候补状态'], '有候补');
  await press('.disable-impact-pages .n-pagination-item', '1');
  await screenshot('ui-provider-disable-desktop');
  await tableFits('.disable-impact-table', '停用影响表格');
  await press('.provider-disable-modal button', '取消');
  await waitFor(`!document.querySelector('.provider-disable-modal') && ${impactSwitch}?.getAttribute('aria-checked') === 'true'`, '取消后开关仍开启');
  assert.equal(providerPatches.length, writesBeforeDisable, '预览或取消不发送保存操作');

  await openImpact();
  await cdp('Emulation.setDeviceMetricsOverride', { width: 375, height: 740, deviceScaleFactor: 1, mobile: true });
  await waitFor("document.querySelector('.disable-impact-list')?.offsetWidth > 0", '手机停用提示使用分字段列表');
  await noOverflow('手机停用确认');
  assert.ok(await evaluate("document.querySelector('.provider-disable-modal').offsetWidth <= innerWidth - 24"));
  await screenshot('ui-provider-disable-mobile');
  await evaluate("(() => { const button = Array.from(document.querySelectorAll('.provider-disable-modal button')).find(el => el.textContent.trim() === '确认停用'); button.click(); button.click(); })()");
  await waitFor(`${impactSwitch}?.getAttribute('aria-checked') === 'false'`, '确认后停用渠道');
  assert.deepEqual(providerPatches.slice(writesBeforeDisable), [{ id: cloudflareFixtureId, payload: { enabled: false } }], '连续确认不重复写入');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await waitFor("!!document.querySelector('.providers-table')", '恢复桌面表格');
  await evaluate(`${impactSwitch}.click()`);
  await waitFor(`${impactSwitch}?.getAttribute('aria-checked') === 'true'`, '重新启用无需预览');

  await evaluate(`${impactSwitch}.closest('tr').querySelector('[aria-label=编辑]').click()`);
  await waitFor("document.querySelector('.n-drawer [aria-label=渠道名称]')?.value === '停用影响测试'", '打开目标渠道编辑');
  await fill('.n-drawer [aria-label=渠道名称]', '编辑后的草稿名称');
  await evaluate("document.querySelector('[aria-label=渠道启用开关]').click()");
  await press('.n-drawer .n-tabs-tab', `模型 (${impactModels.length})`);
  await fill('.n-drawer [aria-label="模型 ID 1"]', 'draft-model');
  const writesBeforeDrawer = providerPatches.length;
  await press('.n-drawer button', '保存');
  await waitFor("document.querySelector('.disable-impact-table tbody')?.textContent.includes('only-first')", '编辑抽屉按已保存模型预览影响');
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await waitFor("!document.querySelector('.provider-disable-modal') && document.querySelector('.n-drawer [aria-label=渠道名称]')?.value === '编辑后的草稿名称'", 'Esc 只关闭确认框，保留未保存编辑');
  assert.equal(await evaluate("document.querySelector('.n-drawer [aria-label=渠道启用开关]').getAttribute('aria-checked')"), 'false');
  assert.equal(providerPatches.length, writesBeforeDrawer, '抽屉取消确认不保存');
  await press('.n-drawer button', '保存');
  await press('.provider-disable-modal button', '确认停用并保存');
  await waitFor("!document.querySelector('.n-drawer') && document.querySelector('[aria-label=\"启用 编辑后的草稿名称\"]')?.getAttribute('aria-checked') === 'false'", '确认后一次性保存停用及草稿');
  assert.equal(providerPatches.length, writesBeforeDrawer + 1);
  assert.equal(providerPatches.at(-1).payload.models[0].id, 'draft-model');
  providers.splice(0, providers.length, ...beforeOperations.providers);
  keys.splice(0, keys.length, ...beforeOperations.keys);
  console.log('渠道待处理、停用影响（含窄屏和取消）、抽屉保存回归通过');

  providers[0].health = { failures: 3, openUntil: Date.now() + 10000, lastError: 'upstream_error' };
  keys[0].expiresAt = providers[0].health.openUntil;
  await evaluate("document.querySelector('.refresh-button').click()");
  await waitFor(`${metric('聚合模型总数')} === '3' && ${metric('熔断冷却中')} === '1'`, '模型去重，冷却计数更新');
  await selectOption('筛选渠道类型', 'WorkBuddy');
  const coolingCells = await tableFields('.providers-page', '/p/workbuddy/v1');
  assert.deepEqual([coolingCells['健康状态'], coolingCells['失败次数']], ['冷却中', '3'], '健康状态不混入次数或秒数');
  assert.match(coolingCells['冷却剩余'], /^\d+ s$/);
  assert.ok(await evaluate("!!document.querySelector('.providers-page .n-data-table-tbody [aria-label=解除冷却]')"), '解除冷却保留在操作列');
  providers[1].enabled = false;
  await evaluate("document.querySelector('.refresh-button').click()");
  await waitFor(`${metric('聚合模型总数')} === '2'`, '仅聚合已启用渠道');
  await evaluate("(() => { const now=Date.now(); Date.now=()=>now+20000; document.dispatchEvent(new Event('visibilitychange')); })()");
  await waitFor(`${metric('熔断冷却中')} === '0'`, '无需下发新数据即可刷新冷却计数');
  await navigate('API Keys');
  await waitFor(`${metric('有效密钥')} === '0'`, '无需下发新数据即可刷新过期密钥');
  console.log('保存与刷新重叠、模型聚合、冷却和密钥到期检查通过');
  authenticated = false;
  await cdp('Page.reload', { ignoreCache: true });
  await waitFor("!!document.querySelector('.login-form')", '登录页面');
  assert.equal(await evaluate("document.querySelector('input[name=username]').getAttribute('autocomplete')"), 'username');
  assert.equal(await evaluate("document.querySelector('input[name=password]').getAttribute('autocomplete')"), 'current-password');
  assert.equal(await evaluate("document.querySelectorAll('form form').length"), 0, '登录表单没有嵌套 form');
  await evaluate("const password=document.querySelector('input[name=password]');password.value='test-password';password.dispatchEvent(new Event('input',{bubbles:true}))");
  await evaluate("document.querySelector('.login-form button[type=submit]').click()");
  await waitFor("!!Array.from(document.querySelectorAll('.n-message')).find(message=>message.textContent.includes('测试密码错误'))", '登录错误使用 Message');
  await screenshot('ui-login-message');
  initialized = false;
  await cdp('Page.reload', { ignoreCache: true });
  await waitFor("!!document.querySelector('[aria-label=初始化码]')", '首次设置要求初始化码');
  await fill('input[name=password]', 'test-password');
  assert.ok(await evaluate("document.querySelector('.login-form button[type=submit]').disabled"), '未输入初始化码不能提交');
  await fill('[aria-label=初始化码]', 'test-setup-code');
  await evaluate("document.querySelector('.login-form button[type=submit]').click()");
  await waitFor("!!document.querySelector('.connection-bar')", '首次设置提交初始化码');
  assert.deepEqual(errors, [], '浏览器不应有运行错误或组件警告');
  console.log('浏览器检查通过：桌面、手机、抽屉、文档切换和示例生成；未启动服务或写入真实数据');
  console.log('截图保存在 reports/ui-*.png');
} finally {
  await cdp('Browser.close', {}, undefined).catch(() => {});
  if (chrome.exitCode === null) chrome.kill();
  for (const item of pending.values()) clearTimeout(item.timeout);
  const relativeProfile = path.relative(reports, fs.realpathSync(profile));
  assert.ok(/^browser-profile-[a-zA-Z0-9]+$/.test(relativeProfile), '仅清理 reports 内的浏览器测试目录');
  for (let i = 0; i < 10; i++) {
    try { fs.rmSync(profile, { recursive: true, force: true }); break; }
    catch { await new Promise(resolve => setTimeout(resolve, 100)); }
  }
}
