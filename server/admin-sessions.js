import { randomBytes, randomUUID } from 'node:crypto';
import { HttpError, requireThat } from './errors.js';
import { hashKey, sessionToken } from './security.js';

export class AdminSessions {
  constructor(store, ttlHours = 168) {
    const hours = Number(ttlHours);
    requireThat(Number.isInteger(hours) && hours >= 1 && hours <= 720, 'ADMIN_SESSION_TTL_HOURS 必须是 1–720 的整数', 500);
    this.maxAge = hours * 3600;
    this.store = store;
    this.db = store.database.db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS admin_sessions (
      id TEXT PRIMARY KEY NOT NULL, tokenHash TEXT NOT NULL UNIQUE, adminVersion TEXT NOT NULL,
      createdAt INTEGER NOT NULL, expires INTEGER NOT NULL, client TEXT NOT NULL
    )`);
    this.prune();
  }

  // 绑定管理员密码版本；即使离线重置密码或恢复旧数据，也不认可其他版本的会话。
  version() {
    const admin = this.store.state.admin;
    return admin ? hashKey(`pc-admin-session:${admin.hash}`) : '';
  }

  prune(now = Date.now(), version = this.version()) {
    this.db.prepare('DELETE FROM admin_sessions WHERE expires <= ? OR adminVersion <> ?').run(now, version);
  }

  create(client) {
    const now = Date.now(), version = this.version(), token = randomBytes(32).toString('base64url');
    requireThat(version, '管理员尚未初始化', 403);
    this.store.database.transaction(() => {
      this.prune(now, version);
      requireThat(this.db.prepare('SELECT COUNT(*) AS size FROM admin_sessions').get().size < 1000, '登录会话过多，请稍后重试', 429);
      this.db.prepare('INSERT INTO admin_sessions(id, tokenHash, adminVersion, createdAt, expires, client) VALUES (?, ?, ?, ?, ?, ?)')
        .run(randomUUID(), hashKey(token), version, now, now + this.maxAge * 1000, client);
    });
    return token;
  }

  find(req) {
    const token = sessionToken(req), version = this.version();
    if (!token || !version) return undefined;
    return this.db.prepare('SELECT id FROM admin_sessions WHERE tokenHash = ? AND adminVersion = ? AND expires > ?')
      .get(hashKey(token), version, Date.now());
  }

  requireCurrent(req) {
    const current = this.find(req);
    if (!current) throw new HttpError(401, '登录已失效，请重新登录', 'authentication_required');
    return current;
  }

  list(currentId) {
    return this.db.prepare('SELECT id, createdAt, expires, client FROM admin_sessions WHERE adminVersion = ? AND expires > ? ORDER BY createdAt DESC')
      .all(this.version(), Date.now()).map(row => ({ ...row, current: row.id === currentId }));
  }

  revoke(id) {
    this.db.prepare('DELETE FROM admin_sessions WHERE id = ? AND adminVersion = ?').run(id, this.version());
  }

  revokeOthers(id) {
    this.db.prepare('DELETE FROM admin_sessions WHERE id <> ? AND adminVersion = ?').run(id, this.version());
  }
}
