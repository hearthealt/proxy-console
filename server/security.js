import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derivePassword = promisify(scrypt);

export const hashKey = (value) => createHash('sha256').update(value).digest('hex');
export const newSecret = () => 'sk-pc-' + randomBytes(32).toString('base64url');

export async function hashPassword(value) {
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: (await derivePassword(value, salt, 64)).toString('hex') };
}

export async function verifyPassword(value, admin) {
  if (!admin || typeof value !== 'string' || value.length > 1024) return false;
  const candidate = await derivePassword(value, admin.salt, 64), expected = Buffer.from(admin.hash, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function verifySetupToken(value, expected) {
  return Boolean(expected && typeof value === 'string' && value.length <= 128 &&
    timingSafeEqual(Buffer.from(hashKey(value), 'hex'), Buffer.from(hashKey(expected), 'hex')));
}

export const isLoopback = (ip = '') => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);

export function sessionCookie(value, maxAge, secure = false) {
  return `pc_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

export function sessionToken(req) {
  const value = (req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith('pc_session='))?.slice(11);
  return /^[a-zA-Z0-9_-]{43}$/.test(value) ? value : undefined;
}
