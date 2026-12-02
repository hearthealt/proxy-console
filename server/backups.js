import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID, scryptSync, createCipheriv, createDecipheriv } from 'node:crypto';
import { requireThat, HttpError } from './errors.js';
import { normalizeProvider } from './store.js';
import { periods } from './database.js';

function derive(password, salt) {
  requireThat(typeof password === 'string' && password.length >= 10 && password.length <= 256, '备份密码需要 10–256 位');
  return scryptSync(password, salt, 32);
}
function seal(payload, key, salt) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return { format: 'model-station-backup', version: 1, salt, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}
export function encryptBackup(payload, password) { const salt = randomBytes(16).toString('hex'); return seal(payload, derive(password, salt), salt); }
export function decryptBackup(envelope, password) {
  requireThat(envelope?.format === 'model-station-backup' && envelope.version === 1 && typeof envelope.salt === 'string' && /^[a-f0-9]{32}$/.test(envelope.salt), '备份格式无效');
  const key = derive(password, envelope.salt);
  try {
    requireThat(typeof envelope.data === 'string' && envelope.data.length <= 12 * 1024 * 1024, '备份内容过大');
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]).toString('utf8'));
  } catch { throw new HttpError(400, '备份密码错误或文件已损坏'); }
}

export class Backups {
  constructor(store) {
    this.store = store; this.directory = path.join(store.directory, 'backups'); this.keyFile = path.join(store.directory, 'backup-key.json');
    this.pending = new Map(); this.lastError = null; this.restoring = false;
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    store.afterSave = () => this.maybeAutomatic();
  }
  payload() {
    const db = this.store.database.db, ids = new Set(this.store.state.keys.map(k => k.id));
    return { version: 1, createdAt: Date.now(), providers: structuredClone(this.store.state.providers), keys: structuredClone(this.store.state.keys), counters: db.prepare('SELECT * FROM counters').all().filter(k => ids.has(k.keyId)), quotas: db.prepare('SELECT * FROM quotas WHERE period IN (?,?)').all(...periods()).filter(k => ids.has(k.keyId)) };
  }
  settings() {
    return { autoBackup: false, retention: 7, intervalHours: 24, ...this.store.state.backup, passwordSet: fs.existsSync(this.keyFile), lastError: this.lastError, files: this.files() };
  }
  configure(input) {
    const before = this.settings();
    const autoBackup = input.autoBackup ?? before.autoBackup, retention = input.retention ?? before.retention, intervalHours = input.intervalHours ?? before.intervalHours;
    requireThat(typeof autoBackup === 'boolean' && Number.isInteger(retention) && retention >= 1 && retention <= 30 && Number.isInteger(intervalHours) && intervalHours >= 1 && intervalHours <= 720, '备份设置无效');
    if (input.password) {
      const salt = randomBytes(16).toString('hex'), key = derive(input.password, salt);
      const temp = this.keyFile + '.tmp'; fs.writeFileSync(temp, JSON.stringify({ salt, key: key.toString('base64') }), { mode: 0o600 }); fs.renameSync(temp, this.keyFile);
    }
    requireThat(!autoBackup || fs.existsSync(this.keyFile), '请先设置自动备份密码');
    this.store.transaction(() => { this.store.state.backup = { autoBackup, retention, intervalHours }; });
    return this.settings();
  }
  files() { return fs.readdirSync(this.directory).filter(f => /^backup-[0-9T-]+-[a-f0-9-]+\.json$/.test(f)).sort().reverse().map(name => ({ name, size: fs.statSync(path.join(this.directory, name)).size, ts: fs.statSync(path.join(this.directory, name)).mtimeMs })); }
  write(envelope) {
    const name = `backup-${new Date().toISOString().replace(/[:.Z]/g, '-')}-${randomUUID()}.json`;
    const temp = path.join(this.directory, name + '.tmp');
    fs.writeFileSync(temp, JSON.stringify(envelope), { mode: 0o600 }); fs.renameSync(temp, path.join(this.directory, name));
    return name;
  }
  maybeAutomatic() {
    const setting = this.store.state.backup;
    if (!setting?.autoBackup || this.restoring) return;
    try {
      const files = this.files();
      if (files.length && Date.now() - files[0].ts < setting.intervalHours * 3600000) return;
      const { salt, key } = JSON.parse(fs.readFileSync(this.keyFile, 'utf8'));
      this.write(seal(this.payload(), Buffer.from(key, 'base64'), salt));
      for (const file of this.files().slice(setting.retention)) fs.unlinkSync(path.join(this.directory, file.name));
      this.lastError = null;
    } catch { this.lastError = '自动备份失败，请检查备份密码和数据目录权限'; }
  }
  download(name) { requireThat(this.files().some(f => f.name === name), '备份不存在', 404); return JSON.parse(fs.readFileSync(path.join(this.directory, name), 'utf8')); }
  validate(payload) {
    requireThat(payload?.version === 1 && Array.isArray(payload.providers) && payload.providers.length <= 1000 && Array.isArray(payload.keys) && payload.keys.length <= 10000, '备份配置无效');
    const ids = new Set(), slugs = new Set();
    const providers = payload.providers.map(p => {
      requireThat(p && typeof p.id === 'string' && /^[a-zA-Z0-9-]{1,64}$/.test(p.id) && !ids.has(p.id), '备份渠道 ID 无效'); ids.add(p.id);
      const normalized = normalizeProvider(p);
      requireThat(normalized.slug && !slugs.has(normalized.slug), '备份地址标识重复'); slugs.add(normalized.slug);
      return { ...normalized, id: p.id, createdAt: Number(p.createdAt) || Date.now(), updatedAt: Date.now() };
    });
    requireThat(providers.every(p => !ids.has(p.slug)), '备份地址标识与渠道 ID 冲突');
    const keyIds = new Set();
    const keys = payload.keys.map(k => {
      requireThat(k && /^[a-zA-Z0-9-]{1,64}$/.test(k.id) && !keyIds.has(k.id) && /^[a-f0-9]{64}$/.test(k.hash) && typeof k.name === 'string' && k.name.length > 0 && k.name.length <= 80 && typeof k.prefix === 'string' && k.prefix.length <= 80 && typeof k.enabled === 'boolean' && Array.isArray(k.providerIds) && k.providerIds.every(id => ids.has(id)) && (!k.enabled || k.providerIds.length), '备份密钥无效');
      requireThat(k.expiresAt == null || (Number.isFinite(k.expiresAt) && k.expiresAt > 0), '备份到期时间无效');
      requireThat(k.modelAllowlist === undefined || (Array.isArray(k.modelAllowlist) && k.modelAllowlist.length <= 500 && k.modelAllowlist.every(v => typeof v === 'string' && v.length <= 200 && v && !/\s/.test(v))), '备份模型白名单无效');
      for (const field of ['rpm', 'requestLimit', 'concurrency', 'dailyRequests', 'monthlyRequests', 'dailyTokens', 'monthlyTokens', 'dailyBudget', 'monthlyBudget']) requireThat(k[field] === undefined || (typeof k[field] === 'number' && Number.isFinite(k[field]) && k[field] >= 0 && k[field] <= 1e12 && (field.endsWith('Budget') || Number.isInteger(k[field]))), '备份配额无效');
      keyIds.add(k.id);
      return { ...k, providerIds: [...new Set(k.providerIds)] };
    });
    requireThat(Array.isArray(payload.counters || []) && Array.isArray(payload.quotas || []), '备份计数格式无效');
    const counters = (payload.counters || []).filter(k => k && keyIds.has(k.keyId));
    const quotas = (payload.quotas || []).filter(k => k && keyIds.has(k.keyId));
    requireThat(counters.length <= 10000 && quotas.length <= 100000, '备份计数过多');
    for (const c of counters) requireThat(Number.isSafeInteger(c.used) && c.used >= 0 && (c.lastUsedAt == null || Number.isFinite(c.lastUsedAt)), '备份计数无效');
    for (const q of quotas) requireThat(/^\d{4}-\d{2}(-\d{2})?$/.test(q.period) && ['requests', 'tokens', 'cost', 'unknownTokens', 'unknownCost'].every(f => Number.isFinite(q[f]) && q[f] >= 0 && q[f] <= 1e15), '备份配额计数无效');
    return { providers, keys, counters, quotas };
  }
  preview(envelope, password, owner) {
    for (const [id, item] of this.pending) if (item.expires < Date.now()) this.pending.delete(id);
    requireThat(this.pending.size < 20, '待恢复备份过多，请稍后再试', 429);
    const payload = this.validate(decryptBackup(envelope, password)), token = randomUUID();
    const salt = randomBytes(16).toString('hex'), key = derive(password, salt).toString('base64');
    this.pending.set(token, { payload, owner, expires: Date.now() + 300000, safetyKey: { salt, key } });
    return { token, providers: payload.providers.map(p => ({ name: p.name, type: p.type, enabled: p.enabled, models: p.models.length })), keys: payload.keys.length, expiresAt: Date.now() + 300000 };
  }
  restore(token, owner) {
    const item = this.pending.get(token);
    requireThat(item && item.owner === owner && item.expires > Date.now(), '预览已失效，请重新导入');
    // 快照在真正恢复时创建，保留预览之后发生的配置和计数变化。
    this.write(seal(this.payload(), Buffer.from(item.safetyKey.key, 'base64'), item.safetyKey.salt));
    const { providers, keys, counters, quotas } = item.payload;
    for (const key of keys) {
      const current = this.store.state.keys.find(k => k.id === key.id);
      // 较旧的配置备份不能重新激活已经轮换失效的密钥原文。
      if (current?.rotatedAt && current.rotatedAt > (key.rotatedAt || 0)) Object.assign(key, { hash: current.hash, prefix: current.prefix, rotatedAt: current.rotatedAt });
    }
    // 恢复同一密钥时只增加累计值，避免旧备份重置已消耗的额度。
    this.restoring = true;
    try { this.store.database.transaction(() => {
      const db = this.store.database.db;
      for (const c of counters) db.prepare('INSERT INTO counters VALUES(?,?,?) ON CONFLICT(keyId) DO UPDATE SET used=max(used,excluded.used),lastUsedAt=max(coalesce(lastUsedAt,0),coalesce(excluded.lastUsedAt,0))').run(c.keyId, c.used, c.lastUsedAt ?? null);
      for (const q of quotas) db.prepare('INSERT INTO quotas VALUES(?,?,?,?,?,?,?) ON CONFLICT(keyId,period) DO UPDATE SET requests=max(requests,excluded.requests),tokens=max(tokens,excluded.tokens),cost=max(cost,excluded.cost),unknownTokens=max(unknownTokens,excluded.unknownTokens),unknownCost=max(unknownCost,excluded.unknownCost)').run(q.keyId, q.period, q.requests, q.tokens, q.cost, q.unknownTokens, q.unknownCost);
      this.store.transaction(() => { this.store.state.providers = providers; this.store.state.keys = keys; });
    }); } finally { this.restoring = false; }
    this.pending.delete(token);
    return { ok: true };
  }
}
