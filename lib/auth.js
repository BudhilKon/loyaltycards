import crypto from 'node:crypto';
const sign = s => crypto.createHmac('sha256', process.env.SESSION_SECRET).update(s).digest('base64url');
export const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
export function hashPin(pin, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.scryptSync(pin, salt, 32).toString('hex')}`;
}
export const checkPin = (pin, stored) => same(hashPin(pin, stored.split(':')[0]), stored);
export function makeSession(shopId) {
  const body = `${shopId}.${Date.now() + 12 * 3600e3}`;
  return `${body}.${sign(body)}`;
}
export function readSession(token = '') {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 3) return null;
  const [id, exp, mac] = parts;
  if (!id || id === 'admin') return null;
  return mac && same(mac, sign(`${id}.${exp}`)) && Date.now() < Number(exp) ? id : null;
}
export function makeAdminSession() {
  const body = `admin.${Date.now() + 12 * 3600e3}`;
  return `${body}.${sign(body)}`;
}
export function readAdminSession(token = '') {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 3) return false;
  const [role, exp, mac] = parts;
  return role === 'admin' && Boolean(mac) && same(mac, sign(`admin.${exp}`)) && Date.now() < Number(exp);
}
