import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { requireThat } from './errors.js';

export const periods = (now = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = type => parts.find(p => p.type === type).value;
  const day = `${get('year')}-${get('month')}-${get('day')}`;
  return [day, day.slice(0, 7)];
};

export class UsageDatabase {
  constructor(directory) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path.join(directory, 'usage.sqlite'));
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS metadata (name TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS counters (keyId TEXT PRIMARY KEY, used INTEGER NOT NULL DEFAULT 0, lastUsedAt INTEGER);
      CREATE TABLE IF NOT EXISTS quotas (keyId TEXT, period TEXT, requests INTEGER DEFAULT 0, tokens INTEGER DEFAULT 0, cost REAL DEFAULT 0, unknownTokens INTEGER DEFAULT 0, unknownCost INTEGER DEFAULT 0, PRIMARY KEY(keyId, period));
      CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, providerId TEXT, keyId TEXT, model TEXT, status INTEGER, ok INTEGER, errorCode TEXT, durationMs REAL, record TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS requests_time ON requests(ts DESC);
      CREATE INDEX IF NOT EXISTS requests_provider_time ON requests(providerId, ts DESC);
      CREATE INDEX IF NOT EXISTS requests_key_time ON requests(keyId, ts DESC);
      CREATE INDEX IF NOT EXISTS requests_model_time ON requests(model, ts DESC);
      CREATE TABLE IF NOT EXISTS probes (providerId TEXT, model TEXT, ts INTEGER, record TEXT, PRIMARY KEY(providerId, model));`);
  }
  transaction(change) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = change(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  initialize(keys) {
    const insert = this.db.prepare('INSERT OR IGNORE INTO counters(keyId,used,lastUsedAt) VALUES(?,?,?)');
    this.transaction(() => { for (const k of keys) insert.run(k.id, k.used || 0, k.lastUsedAt || null); });
  }
  counter(id) { return this.db.prepare('SELECT used,lastUsedAt FROM counters WHERE keyId=?').get(id) || { used: 0, lastUsedAt: null }; }
  quota(id, period) { return this.db.prepare('SELECT * FROM quotas WHERE keyId=? AND period=?').get(id, period) || { requests: 0, tokens: 0, cost: 0, unknownTokens: 0, unknownCost: 0 }; }
  usage(id) { const [day, month] = periods(); return { ...this.counter(id), daily: this.quota(id, day), monthly: this.quota(id, month) }; }
  reserve(key) {
    const now = Date.now(), spans = periods(new Date(now));
    this.transaction(() => {
      const total = this.counter(key.id);
      requireThat(!key.requestLimit || total.used < key.requestLimit, '该密钥请求额度已用完', 429);
      for (const [i, prefix] of ['daily', 'monthly'].entries()) {
        const usage = this.quota(key.id, spans[i]);
        for (const [field, value] of [['Requests', usage.requests], ['Tokens', usage.tokens], ['Budget', usage.cost]]) {
          const limit = key[prefix + field];
          requireThat(!limit || value < limit, `${prefix === 'daily' ? '今日' : '本月'}${field === 'Requests' ? '请求' : field === 'Tokens' ? 'Token' : '费用'}额度已用完`, 429);
        }
        requireThat(!key[prefix + 'Tokens'] || !usage.unknownTokens, '上游用量未知，无法继续核算 Token 配额', 429);
        requireThat(!key[prefix + 'Budget'] || !usage.unknownCost, '上游费用未知，无法继续核算费用配额', 429);
        this.db.prepare('INSERT INTO quotas(keyId,period,requests) VALUES(?,?,1) ON CONFLICT(keyId,period) DO UPDATE SET requests=requests+1').run(key.id, spans[i]);
      }
      this.db.prepare('INSERT INTO counters(keyId,used,lastUsedAt) VALUES(?,1,?) ON CONFLICT(keyId) DO UPDATE SET used=used+1,lastUsedAt=excluded.lastUsedAt').run(key.id, now);
    });
    return spans;
  }
  settle(keyId, spans, record) {
    const tokens = record.totalTokens ?? (record.promptTokens != null && record.completionTokens != null ? record.promptTokens + record.completionTokens : null);
    // 已受理但缺少用量，或前一次尝试结果不确定时暂停对应配额。
    const unknown = value => Number(Boolean(record.unreportedAttempt || (record.upstreamStarted && value == null)));
    const stmt = this.db.prepare('UPDATE quotas SET tokens=tokens+?,cost=cost+?,unknownTokens=unknownTokens+?,unknownCost=unknownCost+? WHERE keyId=? AND period=?');
    for (const period of spans) stmt.run(tokens ?? 0, record.cost ?? 0, unknown(tokens), unknown(record.cost), keyId, period);
  }
  close() { this.db.close(); }
}
