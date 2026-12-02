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
const keys = [{ id: 'client-1', name: '桌面客户端', prefix: 'sk-pc-example…2026', enabled: true, providerIds: providers.map(p => p.id), expiresAt: null, rpm: 60, requestLimit: 10000, used: 238, createdAt: Date.now() }];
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
let keyRotationDelay = 0, requestQuery = '', playgroundFailure = false;
const fixtureId = 'provider-ui-created';
let modelCatalogRequests = 0;
const probeRecords = [{ providerId: providers[0].id, model: providers[0].models[0].id, ts: Date.now(), ok: true, status: 200, firstTokenMs: 125, durationMs: 500 }];
async function fulfill(id, status, body, type = 'application/json') {
  await cdp('Fetch.fulfillRequest', { requestId: id, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: type }], body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)).toString('base64') });
}
events.set('Fetch.requestPaused', async ({ requestId, request }) => {
  const url = new URL(request.url);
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
  if (url.pathname === '/api/providers/' + fixtureId) {
    const index = providers.findIndex(provider => provider.id === fixtureId);
    assert.ok(index >= 0, '夹具渠道存在');
    if (request.method === 'PATCH') {
      const { name, enabled, models } = JSON.parse(request.postData);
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
  if (url.pathname === '/api/requests') { requestQuery = url.search; return fulfill(requestId, 200, { total: records.length, records }); }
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
  await waitFor(`document.querySelector('.nav-item[aria-label=${JSON.stringify(page)}]')?.offsetWidth > 0`, '导航可见');
  await evaluate(`document.querySelector('.nav-item[aria-label=${JSON.stringify(page)}]').click()`);
  await waitFor(`document.querySelector('.nav-item[aria-label=${JSON.stringify(page)}]').getAttribute('aria-current') === 'page' && !document.querySelector('.sidebar-open')`, '路由高亮');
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
  console.log('桌面渠道列表检查通过');
  await evaluate("(()=>{const input=document.querySelector('[aria-label=搜索渠道]');input.value='OpenRouter';input.dispatchEvent(new Event('input',{bubbles:true}))})()");
  await waitFor("document.querySelectorAll('.provider-name').length===1 && document.querySelector('.provider-name').textContent==='OpenRouter'", '渠道搜索');
  await evaluate("(()=>{const input=document.querySelector('[aria-label=搜索渠道]');input.value='';input.dispatchEvent(new Event('input',{bubbles:true}))})()");
  await waitFor("document.querySelectorAll('.provider-name').length===2", '清除渠道搜索');
  await evaluate("Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '编辑').click()");
  await waitFor("!!document.querySelector('.n-drawer')", '编辑抽屉');
  assert.ok(await evaluate("Array.from(document.querySelectorAll('.n-drawer input')).some(input=>input.value==='workbuddy')"), '编辑抽屉应加载当前渠道地址');
  await screenshot('ui-provider-drawer');
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.n-drawer .n-input-number input')).every(input=>input.getAttribute('autocomplete')==='off')"), true, '数字配置字段关闭浏览器自动填充');
  await evaluate("Array.from(document.querySelectorAll('.n-drawer button')).find(button=>button.textContent.trim()==='保存').click()");
  await waitFor("!!Array.from(document.querySelectorAll('.n-message')).find(message=>message.textContent.includes('浏览器检查不执行写入'))", '保存错误使用 Message');
  assert.equal(await evaluate("Boolean(document.querySelector('.n-alert'))"), false, '操作错误不使用页面横幅');
  await evaluate("document.querySelectorAll('.n-message .n-base-close').forEach(button=>button.click())");
  await evaluate("Array.from(document.querySelectorAll('.n-drawer .n-tabs-tab')).find(tab => tab.textContent.trim() === '凭据').click()");
  await waitFor("Array.from(document.querySelectorAll('.n-drawer input')).some(input=>input.value==='demo-user')", '凭据表单');
  await screenshot('ui-provider-credentials');
  await evaluate("Array.from(document.querySelectorAll('.n-drawer button')).find(b => b.textContent.trim() === '取消').click()");
  await navigate('API Keys');
  await waitFor("document.body.textContent.includes('桌面客户端')", '密钥列表');
  await screenshot('ui-keys-desktop');
  await evaluate("Array.from(document.querySelectorAll('button')).find(button=>button.textContent.trim()==='生成 API Key').click()");
  await waitFor("!!document.querySelector('.key-modal')", '生成密钥弹窗');
  await screenshot('ui-key-modal');
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.key-modal .n-input-number input')).every(input=>input.getAttribute('autocomplete')==='off')"), true, '密钥配额字段关闭自动填充');
  await evaluate("Array.from(document.querySelectorAll('.key-modal button')).find(button=>button.textContent.trim()==='取消').click()");
  await navigate('请求记录');
  await waitFor("document.querySelectorAll('.n-data-table-tbody tr').length >= 10", '请求列表');
  assert.equal(await evaluate("document.querySelectorAll('.n-data-table-th').length"), 8);
  await screenshot('ui-requests-desktop');
  await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='详情').click()");
  await waitFor("Array.from(document.querySelectorAll('.request-details dt')).some(field => field.textContent === '缓存读取 Tokens')", '缓存请求详情');
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.request-details dt')).find(field=>field.textContent==='缓存读取 Tokens').nextElementSibling.textContent"), '48');
  await screenshot('ui-request-detail');
  await evaluate("document.querySelector('.n-drawer .n-base-close').click()");
  await navigate('用量统计');
  await waitFor("!!document.querySelector('.usage-chart')", '用量统计');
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
  await waitFor("document.body.textContent.includes('桌面客户端')", '手机密钥');
  await fixedActions('手机密钥');
  await screenshot('ui-keys-mobile');
  await navigate('请求记录');
  await waitFor("document.querySelectorAll('.n-data-table-tbody tr').length >= 10", '手机请求');
  await evaluate("document.querySelectorAll('.n-data-table-tbody tr')[8].querySelector('button').click()");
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
    await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(el => el.textContent.trim() === ${JSON.stringify(label)}).click()`);
  }
  async function fill(selector, value) {
    await evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  }
  await selectOption('筛选渠道类型', 'OpenRouter');
  await waitFor("document.querySelectorAll('.provider-name').length === 1 && document.querySelector('.provider-name').textContent === 'OpenRouter'", '渠道类型筛选');
  // 故意延迟返回保存前的渠道快照，验证保存时不会丢弃新的刷新。
  bootstrapBlocked = true;
  await evaluate("document.querySelector('.refresh-button').click()");
  for (let i = 0; i < 50 && !resumeBootstrap; i++) await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(typeof resumeBootstrap, 'function', '发出保存前的刷新');
  await press('.provider-toolbar button', '添加渠道');
  await waitFor("!!document.querySelector('.n-drawer [aria-label=渠道名称]')", '新增渠道表单');
  await selectOption('渠道类型', '智谱 / Z.ai');
  await waitFor(`document.querySelector('.n-drawer [aria-label="上游 API Key"]')?.type === 'password'`, '智谱 API Key 密码框');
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
  await press('.n-drawer .n-tabs-tab', '模型');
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
  await waitFor("!!document.querySelector('.model-test-summary')", '模型检测页面');
  await noOverflow('桌面模型检测');
  await screenshot('ui-model-tests-desktop');
  await navigate('在线调试');
  await waitFor("!!document.querySelector('#playground-prompt')", '在线调试页面');
  await evaluate("(()=>{const input=document.querySelector('#playground-prompt');input.value='fixture prompt';input.dispatchEvent(new Event('input',{bubbles:true}))})()");
  await evaluate("Array.from(document.querySelectorAll('.playground-editor-footer button')).find(button=>button.textContent.trim()==='发送').click()");
  await waitFor("document.querySelector('.playground-response-text')?.textContent==='模拟回答'", '流式调试输出');
  await waitFor("document.querySelector('.playground-result .n-tag')?.textContent==='已完成'", '调试完成');
  await evaluate("document.querySelectorAll('.n-message .n-base-close').forEach(button=>button.click())");
  await noOverflow('桌面在线调试');
  await screenshot('ui-playground-desktop');
  playgroundFailure = true;
  await evaluate("Array.from(document.querySelectorAll('.playground-editor-footer button')).find(button=>button.textContent.trim()==='发送').click()");
  await waitFor("document.querySelector('.playground-result .n-tag')?.textContent==='失败'", '上游401反馈');
  assert.equal(await evaluate("!!document.querySelector('.login-form')"), false, '上游401不会退出管理登录');
  playgroundFailure = false;
  await evaluate("document.querySelectorAll('.n-message .n-base-close').forEach(button=>button.click())");
  await navigate('设置');
  await waitFor("!!document.querySelector('.settings-layout')", '设置页面');
  await noOverflow('桌面设置');
  await screenshot('ui-settings-desktop');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
  for (const [name, selector, screenshotName] of [['模型检测', '.model-test-summary', 'ui-model-tests-mobile'], ['在线调试', '#playground-prompt', 'ui-playground-mobile'], ['设置', '.settings-layout', 'ui-settings-mobile'], ['请求记录', '.usage-filter-bar', 'ui-requests-mobile']]) {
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
  await evaluate("Array.from(document.querySelectorAll('.more-filter-actions button')).find(button=>button.textContent.trim()==='重置筛选').click()");
  await evaluate("Array.from(document.querySelectorAll('.more-filter-actions button')).find(button=>button.textContent.trim()==='完成').click()");
  console.log('新增页面、渠道下拉、密钥轮换、流式调试和窄屏筛选检查通过');
  const routes = [
    ['渠道', '.providers-page', 'providers'], ['API Keys', '[aria-label="密钥列表"]', 'keys'],
    ['用量统计', '.usage-page', 'usage'], ['请求记录', '[aria-label="请求记录"].data-workspace', 'requests'],
    ['模型检测', '.model-test-summary', 'probes'], ['在线调试', '.playground-workbench', 'playground'],
    ['设置', '.settings-navigation', 'settings'], ['使用文档', '.docs-layout', 'docs'],
  ];
  for (const width of [320, 390, 1024, 1280, 1440]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height: 850, deviceScaleFactor: 1, mobile: width < 640 });
    for (const [name, selector, route] of routes) {
      await navigate(name);
      await waitFor(`!!document.querySelector(${JSON.stringify(selector)}) && location.hash === '#${route}'`, `${width}px ${name} mounted`);
      await noOverflow(`${width}px ${name}`);
      assert.equal(await evaluate("document.querySelector('.connection-bar').offsetHeight"), 56, '顶栏高度稳定');
      if (width === 1024 && route === 'providers') await fixedActions('1024px 渠道');
    }
  }
  await cdp('Emulation.setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
  await navigate('设置');
  await press('.settings-navigation .n-tabs-tab', '导入恢复');
  await waitFor("document.querySelector('.settings-import-form').offsetWidth > 0", '导入恢复标签');
  await noOverflow('320px 导入恢复设置');
  await press('.settings-navigation .n-tabs-tab', '账号');
  await waitFor("document.querySelector('.settings-account-form').offsetWidth > 0", '账号标签');
  await noOverflow('320px 账号设置');
  console.log('8 个路由通过 320 / 390 / 1024 / 1280 / 1440px 布局和顶栏检查');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await navigate('渠道');
  providers[1].models = [...providers[0].models, { id: 'extra', upstream: 'extra' }];
  providers[0].health = { failures: 3, openUntil: Date.now() + 10000, lastError: 'upstream_error' };
  keys[0].expiresAt = providers[0].health.openUntil;
  await evaluate("document.querySelector('.refresh-button').click()");
  const metric = label => `Array.from(document.querySelectorAll('.metric-strip dt')).find(el=>el.textContent.trim()===${JSON.stringify(label)})?.nextElementSibling?.firstChild?.textContent.trim()`;
  await waitFor(`${metric('聚合模型总数')} === '3' && ${metric('熔断冷却中')} === '1'`, '模型去重，冷却计数更新');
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
