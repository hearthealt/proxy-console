import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const hashKey = (value) => createHash('sha256').update(value).digest('hex');
export const newSecret = () => 'sk-pc-' + randomBytes(32).toString('base64url');

export function hashPassword(value) {
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: scryptSync(value, salt, 64).toString('hex') };
}

export function verifyPassword(value, admin) {
  if (!admin || typeof value !== 'string' || value.length > 1024) return false;
  const candidate = scryptSync(value, admin.salt, 64);
  return timingSafeEqual(candidate, Buffer.from(admin.hash, 'hex'));
}

export const isLoopback = (ip = '') => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);

export function sessionCookie(value, secure = false) {
  return `pc_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${value ? 28800 : 0}${secure ? '; Secure' : ''}`;
}

export function sessionId(req) {
  return (req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith('pc_session='))?.slice(11);
}
