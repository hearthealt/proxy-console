import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { HttpError, requireThat } from './errors.js';
import { hashKey, newSecret } from './security.js';
import { definitions } from './providers/config.js';
import { migrateSlugs, nextSlug, validateSlug } from './provider-slugs.js';
import { UsageDatabase } from './database.js';

const secrets = [...new Set(Object.values(definitions).flatMap(d => d.secrets))];
const persistable = state => ({ ...state, keys: state.keys.map(({ used, lastUsedAt, ...k }) => k) });

function syncDirectory(directory) {
  // Windows 无法用 fs.open 打开目录句柄；文件本身仍执行 flush。
  if (process.platform === 'win32') return;
  const fd = fs.openSync(directory, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function writeJson(file, value, durable = false) {
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600, flush: durable });
  fs.renameSync(temp, file);
  if (durable) syncDirectory(path.dirname(file));
}
const text = (v, max = 2048) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const integer = (v, min, max, fallback) => {
  const n = v ?? fallback;
  requireThat(Number.isInteger(n) && n >= min && n <= max, `数值必须在 ${min}–${max} 之间`);
  return n;
};

function httpUrl(value, label, optional = false) {
  if (optional && !value) return '';
  let url;
  try { url = new URL(value); } catch { throw new HttpError(400, `${label}必须是完整的 HTTP(S) 地址`); }
  requireThat(['http:', 'https:'].includes(url.protocol) && !url.hash && !url.search, `${label}必须是 HTTP(S) 地址，不能包含查询参数`);
  if (label !== '出站代理') requireThat(!url.username && !url.password, `${label}不能包含用户名或密码`);
  return url.toString().replace(/\/$/, '');
}

export function providerDefaults(type) {
  return {
    type, name: definitions[type].label, slug: '', enabled: false, proxy: '', priority: 10,
    headerTimeoutMs: 15000, firstTokenTimeoutMs: 60000, idleTimeoutMs: 30000, failover: true, failureThreshold: 3, cooldownMs: 30000,
    ...structuredClone(definitions[type].defaults),
  };
}

export function normalizeProvider(input, previous) {
  const type = previous?.type || input.type;
  requireThat(Object.hasOwn(definitions, type), '不支持的渠道类型');
  const definition = definitions[type];
  const p = { ...providerDefaults(type), ...previous };
  if (Object.hasOwn(input, 'slug')) {
    requireThat(typeof input.slug === 'string', '地址标识必须是文本');
    p.slug = input.slug.trim();
  }
  if (p.slug) validateSlug(p.slug);
  for (const field of ['name', 'baseUrl', 'proxy', ...definition.textFields]) {
    if (Object.hasOwn(input, field)) {
      requireThat(typeof input[field] === 'string', `${field} 必须是文本`);
      p[field] = text(input[field], field === 'systemPrompt' ? 16000 : 2048);
    }
  }
  requireThat(input.clearSecrets === undefined || (Array.isArray(input.clearSecrets) && input.clearSecrets.every(f => definition.secrets.includes(f))), '清除凭据字段无效');
  for (const field of definition.secrets) {
    if (Object.hasOwn(input, field) && input[field] !== '') {
      requireThat(typeof input[field] === 'string', '凭据必须是文本');
      p[field] = text(input[field], 24000);
    }
    if (input.clearSecrets?.includes(field)) p[field] = '';
  }
  for (const field of ['enabled', 'failover', ...(definition.booleanFields || [])]) {
    if (Object.hasOwn(input, field)) {
      requireThat(typeof input[field] === 'boolean', `${field} 必须是布尔值`);
      p[field] = input[field];
    }
  }
  if (Object.hasOwn(input, 'expiresAt')) {
    requireThat(input.expiresAt === null || (Number.isFinite(input.expiresAt) && input.expiresAt > 0), 'Token 到期时间无效');
    p.expiresAt = input.expiresAt;
  }
  p.priority = integer(input.priority, 0, 1000, p.priority);
  p.timeoutMs = integer(input.timeoutMs, 1000, 900000, p.timeoutMs);
  for (const [field, limits] of Object.entries({ headerTimeoutMs: [500, 300000], firstTokenTimeoutMs: [500, 900000], idleTimeoutMs: [500, 300000], failureThreshold: [1, 20], cooldownMs: [1000, 3600000], ...definition.numberFields })) p[field] = integer(input[field], ...limits, p[field]);
  p.baseUrl = httpUrl(p.baseUrl, '上游地址');
  p.proxy = httpUrl(p.proxy, '出站代理', true);
  if (p.referer) p.referer = httpUrl(p.referer, '来源地址');
  for (const field of definition.headerFields) {
    requireThat(!/[\r\n\x00]/.test(p[field]), `${field} 不能包含换行`);
  }
  requireThat(p.name.length > 0 && p.name.length <= 80, '名称为必填项，最多 80 字');
  if (Object.hasOwn(input, 'models')) p.models = input.models;
  const minModels = !p.enabled && definition.allowEmptyModelDraft ? 0 : 1;
  requireThat(Array.isArray(p.models) && p.models.length >= minModels && p.models.length <= 500, `请配置 ${minModels}–500 个模型映射`);
  p.models = p.models.map(m => {
    requireThat(m && typeof m.id === 'string' && typeof m.upstream === 'string', '模型映射无效');
    const id = text(m.id, 200), upstream = text(m.upstream, 200);
    requireThat(id && upstream && !/\s/.test(id + upstream), '模型 ID 不能为空或包含空格');
    return { id, upstream };
  });
  requireThat(new Set(p.models.map(m => m.id)).size === p.models.length, '模型 ID 不能重复');
  definition.validate?.(p, input, previous);
  return p;
}

export function publicProvider(p) {
  const safe = { ...p };
  for (const field of secrets) {
    delete safe[field];
    safe[`${field}Set`] = Boolean(p[field]);
  }
  // 出站代理地址可能含密码，查询接口只返回脱敏地址。
  safe.proxy = p.proxy ? p.proxy.replace(/\/\/[^/@]+@/, '//***@') : '';
  safe.proxyAuthenticated = Boolean(p.proxy && new URL(p.proxy).username);
  return safe;
}

export class Store {
  constructor(directory) {
    this.directory = directory;
    this.file = path.join(directory, 'state.json');
    this.restoreFile = path.join(directory, 'restore-pending.json');
    this.database = new UsageDatabase(directory);
    this.recoverRestore();
    this.state = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : { version: 1, admin: null, providers: [], keys: [] };
    requireThat(this.state.version === 1 && Array.isArray(this.state.providers) && Array.isArray(this.state.keys), '数据文件格式无效', 500);
    this.database.initialize(this.state.keys);
    for (const k of this.state.keys) { const counter = this.database.counter(k.id); k.used = counter.used; if (counter.lastUsedAt != null) k.lastUsedAt = counter.lastUsedAt; }
    for (const p of this.state.providers) Object.assign(p, { ...providerDefaults(p.type), ...p });
    if (migrateSlugs(this.state.providers)) this.save();
    this.applyAdminReset();
  }

  applyAdminReset() {
    const file = path.join(this.directory, 'admin-reset.json');
    if (!fs.existsSync(file)) return;
    const reset = JSON.parse(fs.readFileSync(file, 'utf8'));
    requireThat(reset?.version === 1 && typeof reset.admin?.salt === 'string' && /^[a-f0-9]{32}$/.test(reset.admin.salt) && typeof reset.admin?.hash === 'string' && /^[a-f0-9]{128}$/.test(reset.admin.hash), '管理员密码重置文件无效', 500);
    // 仅在启动时应用本机准备的密码哈希，避免运行中的旧配置覆盖重置结果。
    this.transaction(() => { this.state.admin = { salt: reset.admin.salt, hash: reset.admin.hash }; });
    fs.unlinkSync(file);
  }

  save() {
    this.recoverRestore();
    writeJson(this.file, persistable(this.state));
    this.afterSave?.();
  }

  recoverRestore() {
    let text;
    try { text = fs.readFileSync(this.restoreFile, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    const journal = JSON.parse(text);
    const committed = this.database.db.prepare("SELECT value FROM metadata WHERE name='restore-commit'").get();
    if (committed?.value === journal.id) writeJson(this.file, journal.state, true);
    fs.unlinkSync(this.restoreFile);
    syncDirectory(this.directory);
  }

  restoreConfiguration(providers, keys, mergeUsage) {
    this.recoverRestore();
    const state = { ...this.state, providers, keys }, id = randomUUID();
    // 凭据只放在本地配置日记中；SQLite 只保存与配额同事务提交的标记。
    writeJson(this.restoreFile, { id, state: persistable(state) }, true);
    this.database.transaction(() => {
      mergeUsage(this.database.db);
      this.database.db.prepare("INSERT OR REPLACE INTO metadata VALUES('restore-commit',?)").run(id);
    });
    this.state = state;
    this.recoverRestore();
  }

  transaction(change) {
    const before = structuredClone(this.state);
    try { const result = change(); this.save(); return result; }
    catch (error) { this.state = before; throw error; }
  }

  provider(id) {
    const p = this.state.providers.find(p => p.id === id);
    requireThat(p, '渠道不存在', 404);
    return p;
  }

  putProvider(input, id) {
    const previous = id ? this.provider(id) : undefined;
    const p = { ...normalizeProvider(input, previous), id: previous?.id || randomUUID(), createdAt: previous?.createdAt || Date.now(), updatedAt: Date.now() };
    p.slug ||= previous?.slug || nextSlug(p.type, this.state.providers);
    requireThat(!this.state.providers.some(v => v.id !== p.id && v.slug === p.slug) && !this.state.providers.some(v => v.id === p.slug), '地址标识已使用', 409);
    return this.transaction(() => {
      if (previous) this.state.providers[this.state.providers.findIndex(v => v.id === id)] = p;
      else this.state.providers.push(p);
      return publicProvider(p);
    });
  }

  putKey(input, id) {
    const previous = id ? this.state.keys.find(k => k.id === id) : undefined;
    if (id) requireThat(previous, '密钥不存在', 404);
    const k = { id: randomUUID(), enabled: true, providerIds: [], modelAllowlist: [], expiresAt: null, rpm: 0, requestLimit: 0, concurrency: 0, dailyRequests: 0, monthlyRequests: 0, dailyTokens: 0, monthlyTokens: 0, dailyBudget: 0, monthlyBudget: 0, used: 0, createdAt: Date.now(), ...previous };
    if (Object.hasOwn(input, 'name')) k.name = text(input.name, 80);
    requireThat(k.name, '请填写密钥名称');
    if (Object.hasOwn(input, 'enabled')) { requireThat(typeof input.enabled === 'boolean', '启用状态无效'); k.enabled = input.enabled; }
    if (Object.hasOwn(input, 'providerIds')) {
      requireThat(Array.isArray(input.providerIds) && input.providerIds.every(v => this.state.providers.some(p => p.id === v)), '渠道选择无效');
      k.providerIds = [...new Set(input.providerIds)];
    }
    requireThat(k.providerIds.length > 0 || !k.enabled, '请选择至少一个渠道');
    if (Object.hasOwn(input, 'modelAllowlist')) {
      requireThat(Array.isArray(input.modelAllowlist) && input.modelAllowlist.length <= 500 && input.modelAllowlist.every(v => typeof v === 'string' && v.length > 0 && v.length <= 200 && !/\s/.test(v)), '模型白名单无效');
      k.modelAllowlist = [...new Set(input.modelAllowlist)];
    }
    if (Object.hasOwn(input, 'expiresAt')) k.expiresAt = input.expiresAt;
    if (Object.hasOwn(input, 'expiresAt')) requireThat(k.expiresAt === null || (Number.isFinite(k.expiresAt) && (k.expiresAt > Date.now() || k.expiresAt === previous?.expiresAt)), '到期时间必须晚于当前时间');
    k.rpm = integer(input.rpm, 0, 100000, k.rpm);
    k.requestLimit = integer(input.requestLimit, 0, 1000000000, k.requestLimit);
    for (const field of ['concurrency', 'dailyRequests', 'monthlyRequests', 'dailyTokens', 'monthlyTokens']) k[field] = integer(input[field], 0, field === 'concurrency' ? 1000 : 1000000000000, k[field]);
    for (const field of ['dailyBudget', 'monthlyBudget']) {
      const value = input[field] ?? k[field];
      requireThat(typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1000000000, '费用上限无效'); k[field] = value;
    }
    let secret;
    if (!previous) { secret = newSecret(); k.hash = hashKey(secret); k.prefix = secret.slice(0, 14) + '…' + secret.slice(-4); }
    this.transaction(() => {
      if (previous) this.state.keys[this.state.keys.findIndex(v => v.id === id)] = k;
      else this.state.keys.push(k);
    });
    return { key: this.publicKey(k), ...(secret ? { secret } : {}) };
  }

  publicKey(k) { const { hash, ...safe } = k; const usage = this.database.usage(k.id); return { ...safe, used: usage.used, lastUsedAt: usage.lastUsedAt, usage }; }
  rotateKey(id) {
    const key = this.state.keys.find(k => k.id === id);
    requireThat(key, '密钥不存在', 404);
    const secret = newSecret();
    this.transaction(() => {
      const replacement = { ...key, hash: hashKey(secret), prefix: secret.slice(0, 14) + '…' + secret.slice(-4), rotatedAt: Date.now() };
      this.state.keys[this.state.keys.findIndex(k => k.id === id)] = replacement;
    });
    return { key: this.publicKey(this.state.keys.find(k => k.id === id)), secret };
  }
  close() { this.database.close(); }
}
