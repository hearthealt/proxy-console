import { requireThat } from '../../errors.js';

const officialOrigin = 'https://www.doubao.com';
const defaultFp = 'verify_mlcfw5f7_TPq0YmFD_NrsC_4RuQ_BJPg_M5W7i58I7wV0';

export function cookieMap(header) {
  const map = new Map();
  for (const item of String(header || '').split(';')) {
    const at = item.indexOf('=');
    if (at <= 0) continue;
    const name = item.slice(0, at).trim(), value = item.slice(at + 1).trim();
    if (/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name) && value) map.set(name, value);
  }
  return map;
}

export const doubao = {
  label: '豆包桌面版',
  baseUrlOptions: [{ label: '豆包桌面版', value: officialOrigin }],
  defaults: {
    baseUrl: officialOrigin, timeoutMs: 300000,
    models: [{ id: 'doubao-free', upstream: 'doubao-free' }],
    cookie: '', botId: '7234781073513644036',
    deviceId: '714003710229497', webId: '7604137868021548590', fp: defaultFp,
    chromiumVersion: '141.0.0.0', pcVersion: '2.38.20', versionCode: 20800,
    runtimeVersion: '3.5.4', deepThink: false,
  },
  secrets: ['cookie'],
  textFields: ['botId', 'deviceId', 'webId', 'fp', 'chromiumVersion', 'pcVersion', 'runtimeVersion'],
  headerFields: [],
  booleanFields: ['deepThink'],
  numberFields: { versionCode: [1, 99999999] },
  capabilities: { discover: false, refresh: false },
  validate(p, input, previous) {
    requireThat(p.baseUrl === officialOrigin, '豆包渠道仅支持 https://www.doubao.com');
    for (const field of ['botId', 'deviceId', 'webId', 'fp']) requireThat(p[field] && !/[\s\x00-\x1f\x7f]/.test(p[field]), `${field} 无效`);
    requireThat(/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(p.chromiumVersion), 'Chromium 版本号无效');
    requireThat(/^\d+\.\d+\.\d+$/.test(p.pcVersion), '豆包客户端版本号无效');
    requireThat(/^\d+\.\d+\.\d+$/.test(p.runtimeVersion), 'Runtime 版本号无效');
    if (p.cookie) {
      requireThat(!/^curl(?:\.exe)?(?:\s|$)/i.test(p.cookie), '请填写桌面版 Cookie，不要粘贴整条 cURL 命令');
      requireThat(new TextEncoder().encode(p.cookie).byteLength <= 20000, 'Cookie 不能超过 20000 字节');
      const cookies = cookieMap(p.cookie);
      requireThat(cookies.has('sessionid'), 'Cookie 中缺少 sessionid，请重新从豆包桌面版获取');
      requireThat(cookies.has('ttwid'), 'Cookie 中缺少 ttwid，请重新从豆包桌面版获取');
      requireThat(cookies.has('passport_csrf_token') || cookies.has('passport_csrf_token_default'), 'Cookie 中缺少 CSRF Token');
    }
    if (p.enabled) requireThat(p.cookie, '启用前请填写豆包桌面版 Cookie');
    if (!previous && p.cookie && !Object.hasOwn(input, 'cookie')) requireThat(false, '请通过 Cookie 字段提交豆包登录态');
  },
};
