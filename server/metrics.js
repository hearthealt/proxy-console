import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { UsageDatabase } from './database.js';

const n = v => typeof v === 'number' && Number.isFinite(v) ? v : 0;
const numericFields = ['promptTokens', 'completionTokens', 'reasoningTokens', 'cachedTokens', 'cacheWriteTokens', 'totalTokens', 'cost'];
const sum = (rows, field) => { const known = rows.filter(r => Number.isFinite(r[field])); return known.length ? known.reduce((s, r) => s + r[field], 0) : null; };
function timeline(oldest, end) {
  const span = Math.max(0, end - oldest), hour = 3600000, day = 24 * hour;
  const step = span > 2 * day ? Math.max(day, Math.ceil(span / (89 * day)) * day) : hour;
  const count = Math.min(90, Math.max(24, Math.ceil(span / step) + 1));
  const start = Math.floor(end / step) * step - (count - 1) * step;
  return { step, start, buckets: Array.from({ length: count }, (_, i) => ({ ts: start + i * step, requests: 0, errors: 0, disconnected: 0, tokens: 0 })) };
}
const summarySql = `count(*) requests, sum(ok=1) success, sum(ok=0 AND coalesce(errorCode,'')!='client_disconnected') errors,
  sum(errorCode='client_disconnected') disconnected, avg(CASE WHEN errorCode='client_disconnected' THEN NULL ELSE ok END) successRate,
  round(avg(durationMs)) avgDurationMs, max(CASE WHEN rn=cast((cnt*95+99)/100 AS INTEGER) THEN durationMs END) p95DurationMs,
  round(avg(json_extract(record,'$.firstTokenMs'))) avgFirstTokenMs,
  ${numericFields.map(f => `sum(json_extract(record,'$.${f}')) ${f}, count(json_extract(record,'$.${f}')) ${f}Samples`).join(',')}`;

function where(params, now = Date.now()) {
  const periods = { '24h': 86400000, '7d': 7 * 86400000, '30d': 30 * 86400000, all: Infinity };
  const from = params.get('from') ? Number(params.get('from')) : now - (periods[params.get('range') || '24h'] ?? 86400000);
  const to = params.get('to') ? Number(params.get('to')) : now;
  const clauses = ['ts>=?', 'ts<=?'], values = [Number.isFinite(from) ? from : 0, Number.isFinite(to) ? to : now];
  for (const field of ['providerId', 'keyId', 'errorCode', 'id']) if (params.get(field)) { clauses.push(`${field}=?`); values.push(params.get(field)); }
  if (params.get('source')) { clauses.push("coalesce(json_extract(record,'$.source'),'client')=?"); values.push(params.get('source')); }
  if (params.get('model')) { clauses.push('instr(lower(model),lower(?))>0'); values.push(params.get('model')); }
  if (params.get('minDuration')) { clauses.push('durationMs>=?'); values.push(Math.max(0, Number(params.get('minDuration')) || 0)); }
  if (params.get('maxDuration')) { clauses.push('durationMs<=?'); values.push(Math.max(0, Number(params.get('maxDuration')) || 0)); }
  const status = params.get('status');
  if (status === 'success') clauses.push('ok=1');
  if (status === 'error') clauses.push("ok=0 AND coalesce(errorCode,'')!='client_disconnected'");
  if (status === 'disconnected') clauses.push("errorCode='client_disconnected'");
  return { sql: clauses.join(' AND '), values };
}

export class Metrics {
  constructor(directory) {
    this.file = path.join(directory, 'usage.ndjson');
    this.database = new UsageDatabase(directory);
    this.db = this.database.db;
    this.insert = this.db.prepare('INSERT OR IGNORE INTO requests VALUES(?,?,?,?,?,?,?,?,?,?)');
    if (!this.db.prepare("SELECT 1 FROM metadata WHERE name='ndjson-migrated'").get()) {
      this.database.transaction(() => {
        if (fs.existsSync(this.file)) {
          const fd = fs.openSync(this.file, 'r'), decoder = new StringDecoder('utf8'), chunk = Buffer.alloc(65536);
          let buffer = '', count;
          const line = value => {
            let r; try { r = JSON.parse(value); } catch { return; } if (!Number.isFinite(r.ts)) return;
            this.append(r);
          };
          try {
            while ((count = fs.readSync(fd, chunk, 0, chunk.length, null))) {
              buffer += decoder.write(chunk.subarray(0, count));
              let end; while ((end = buffer.indexOf('\n')) >= 0) { line(buffer.slice(0, end)); buffer = buffer.slice(end + 1); }
            }
            buffer += decoder.end(); if (buffer.trim()) line(buffer);
          } finally { fs.closeSync(fd); }
        }
        // 旧记录没有预约标志，只迁移已选择上游的请求；保留当前周期的用量。
        for (const format of ['%Y-%m-%d', '%Y-%m']) this.db.exec(`INSERT OR IGNORE INTO quotas(keyId,period,requests,tokens,cost,unknownTokens,unknownCost)
          SELECT keyId,strftime('${format}',ts/1000,'unixepoch','+8 hours'),count(*),coalesce(sum(json_extract(record,'$.totalTokens')),0),coalesce(sum(json_extract(record,'$.cost')),0),sum(json_extract(record,'$.totalTokens') IS NULL),sum(json_extract(record,'$.cost') IS NULL)
          FROM requests WHERE keyId IS NOT NULL AND json_extract(record,'$.upstreamModel') IS NOT NULL GROUP BY keyId,strftime('${format}',ts/1000,'unixepoch','+8 hours')`);
        this.db.prepare("INSERT INTO metadata VALUES('ndjson-migrated','1')").run();
      });
    }
  }
  append(record) {
    const r = { ...record, id: record.id || randomUUID() };
    this.insert.run(r.id, r.ts, r.providerId || null, r.keyId || null, r.model || '', r.status || 0, r.ok ? 1 : 0, r.errorCode || null, r.durationMs ?? null, JSON.stringify(r));
  }
  async read() { return this.db.prepare('SELECT record FROM requests ORDER BY ts').all().map(r => JSON.parse(r.record)); }
  list(params) {
    const { sql, values } = where(params), page = Math.min(1000000, Math.max(1, Math.floor(Number(params.get('page')) || 1))), size = Math.min(100, Math.max(1, Math.floor(Number(params.get('pageSize')) || 20)));
    return {
      total: this.db.prepare(`SELECT count(*) total FROM requests WHERE ${sql}`).get(...values).total,
      records: this.db.prepare(`SELECT record FROM requests WHERE ${sql} ORDER BY ts DESC,id DESC LIMIT ? OFFSET ?`).all(...values, size, (page - 1) * size).map(r => JSON.parse(r.record)),
    };
  }
  stats(params, now = Date.now()) {
    const { sql, values } = where(params, now);
    const grouped = (field) => {
      const group = field ? `coalesce(${field},'unknown')` : "'all'";
      const name = field === 'providerId' ? 'providerName' : field === 'keyId' ? 'keyName' : 'model';
      return this.db.prepare(`WITH filtered AS (SELECT * FROM requests WHERE ${sql}), ranked AS
        (SELECT *,row_number() OVER(PARTITION BY ${group} ORDER BY durationMs IS NULL,durationMs) rn,count(durationMs) OVER(PARTITION BY ${group}) cnt FROM filtered)
        SELECT ${group} id,max(json_extract(record,'$.${name}')) name,${summarySql} FROM ranked ${field ? `GROUP BY ${group}` : ''} ORDER BY requests DESC`).all(...values).map(r => ({ ...r, success: r.success || 0, errors: r.errors || 0, disconnected: r.disconnected || 0 }));
    };
    const until = params.get('to') ? Math.min(now, Number(params.get('to'))) : now;
    const end = Number.isFinite(until) ? until : now;
    const oldest = this.db.prepare(`SELECT min(ts) ts FROM requests WHERE ${sql}`).get(...values).ts ?? end;
    const { step, start, buckets } = timeline(oldest, end);
    for (const r of this.db.prepare(`SELECT cast((ts-?)/? AS INTEGER) i,count(*) requests,sum(ok=0 AND coalesce(errorCode,'')!='client_disconnected') errors,sum(errorCode='client_disconnected') disconnected,sum(json_extract(record,'$.totalTokens')) tokens FROM requests WHERE ${sql} AND ts>=? GROUP BY i`).all(start, step, ...values, start)) if (buckets[r.i]) Object.assign(buckets[r.i], r, { tokens: r.tokens ?? 0 });
    return { ...grouped()[0], buckets, providers: grouped('providerId'), keys: grouped('keyId'), models: grouped('model') };
  }
  *export(params) {
    const { sql, values } = where(params);
    let cursor;
    for (;;) {
      const page = this.db.prepare(`SELECT id,ts,record FROM requests WHERE ${sql}${cursor ? ' AND (ts<? OR (ts=? AND id<?))' : ''} ORDER BY ts DESC,id DESC LIMIT 250`).all(...values, ...(cursor ? [cursor.ts, cursor.ts, cursor.id] : []));
      if (!page.length) return;
      for (const row of page) yield JSON.parse(row.record);
      cursor = page.at(-1);
    }
  }
  pruneRequests(before, batch = 500) {
    return this.db.prepare('DELETE FROM requests WHERE rowid IN (SELECT rowid FROM requests WHERE ts<? ORDER BY ts LIMIT ?)').run(before, batch).changes;
  }
  probe(record) { this.db.prepare('INSERT OR REPLACE INTO probes VALUES(?,?,?,?)').run(record.providerId, record.model, record.ts, JSON.stringify(record)); }
  probes() { return this.db.prepare('SELECT record FROM probes ORDER BY ts DESC').all().map(r => JSON.parse(r.record)); }
  close() { this.database.close(); }
}

export function summarize(records) {
  const durations = records.map(r => r.durationMs).filter(Number.isFinite).sort((a, b) => a - b);
  const first = records.map(r => r.firstTokenMs).filter(Number.isFinite);
  const total = records.length, success = records.filter(r => r.ok).length;
  return {
    requests: total, success, errors: records.filter(r => !r.ok && r.errorCode !== 'client_disconnected').length,
    disconnected: records.filter(r => r.errorCode === 'client_disconnected').length,
    successRate: records.some(r => r.errorCode !== 'client_disconnected') ? success / records.filter(r => r.errorCode !== 'client_disconnected').length : null,
    ...Object.fromEntries(numericFields.flatMap(field => [[field, sum(records, field)], [field + 'Samples', records.filter(r => Number.isFinite(r[field])).length]])),
    avgDurationMs: durations.length ? Math.round(durations.reduce((s, v) => s + v, 0) / durations.length) : null,
    p95DurationMs: durations.length ? durations[Math.ceil(durations.length * 0.95) - 1] : null,
    avgFirstTokenMs: first.length ? Math.round(first.reduce((s, v) => s + v, 0) / first.length) : null,
  };
}

export function filterRecords(records, params, now = Date.now()) {
  const range = params.get('range') || '24h';
  const periods = { '24h': 86400000, '7d': 7 * 86400000, '30d': 30 * 86400000, all: Infinity };
  const from = now - (periods[range] ?? periods['24h']);
  const providerId = params.get('providerId'), keyId = params.get('keyId'), status = params.get('status');
  return records.filter(r => r.ts >= (params.has('from') ? Number(params.get('from')) : from) && r.ts <= (params.has('to') ? Number(params.get('to')) : now) && (!providerId || r.providerId === providerId) && (!keyId || r.keyId === keyId) && (!status || (status === 'success' ? r.ok : status === 'disconnected' ? r.errorCode === 'client_disconnected' : !r.ok && r.errorCode !== 'client_disconnected')) && (!params.get('model') || (r.model || '').toLowerCase().includes(params.get('model').toLowerCase())) && (!params.get('errorCode') || r.errorCode === params.get('errorCode')) && (!params.get('minDuration') || r.durationMs >= Number(params.get('minDuration'))) && (!params.get('maxDuration') || r.durationMs <= Number(params.get('maxDuration'))));
}

export function aggregate(records, now = Date.now()) {
  const grouped = (field) => {
    const map = new Map();
    for (const r of records) { const value = r[field] || 'unknown'; if (!map.has(value)) map.set(value, []); map.get(value).push(r); }
    return [...map.entries()].map(([id, rows]) => ({ id, name: rows.at(-1)[field === 'providerId' ? 'providerName' : field === 'keyId' ? 'keyName' : 'model'] || id, ...summarize(rows) })).sort((a, b) => b.requests - a.requests);
  };
  const oldest = records.reduce((min, r) => Math.min(min, r.ts), now);
  const { step, start, buckets } = timeline(oldest, now);
  for (const r of records) {
    const i = Math.floor((r.ts - start) / step);
    if (buckets[i]) { buckets[i].requests++; if (!r.ok && r.errorCode !== 'client_disconnected') buckets[i].errors++; if (r.errorCode === 'client_disconnected') buckets[i].disconnected++; buckets[i].tokens += n(r.totalTokens); }
  }
  return { ...summarize(records), buckets, providers: grouped('providerId'), keys: grouped('keyId'), models: grouped('model') };
}
