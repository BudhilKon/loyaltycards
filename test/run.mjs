// Runs the API against an in-memory stand-in for the database: node test/run.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
Object.assign(process.env, { SUPABASE_URL: 'http://db/rest/v1/', SUPABASE_SERVICE_KEY: 'k', SESSION_SECRET: 's'.repeat(32), ADMIN_CODE: 'admin' });
const tables = { shops: [], customers: [] };
const epoch = new Date(0).toISOString();
const defaults = { shops: { fails: 0, locked_until: epoch }, customers: { stamps: 0, redeemed: 0, last_stamp_at: epoch } };
globalThis.fetch = async (url, { method, body }) => {
  const u = new URL(url), name = u.pathname.split('/').pop();
  const match = r => [...u.searchParams].filter(([k]) => !['select', 'order', 'limit'].includes(k)).every(([k, v]) => String(r[k]) === v.slice(3));
  let rows = tables[name].filter(match);
  if (method === 'POST') { const row = { id: crypto.randomUUID(), ...defaults[name], ...JSON.parse(body) }; tables[name].push(row); rows = [row]; }
  if (method === 'PATCH') rows.forEach(r => Object.assign(r, JSON.parse(body)));
  return new Response(JSON.stringify(rows.map(r => ({ ...r }))));
};
const { default: handler } = await import('../api/index.js');
async function call(action, data) {
  let status, json;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json(j) { json = j; } };
  await handler({ method: 'POST', headers: { host: 'x' }, body: { action, ...data } }, res);
  return { status, ...json };
}
const shop = { adminCode: 'admin', name: 'The Loft', slug: 'the-loft', reward: 'Free cut', goal: 2, pin: '123456' };
assert.equal((await call('createShop', { ...shop, adminCode: 'no' })).status, 403);
assert.equal((await call('createShop', shop)).status, 200);
await call('createShop', { ...shop, slug: 'other' });
const { token } = await call('join', { slug: 'the-loft', name: 'Alex' });
const { session } = await call('login', { slug: 'the-loft', pin: '123456' });
assert.equal((await call('stamp', { session: 'bad', token })).status, 401);
const other = await call('login', { slug: 'other', pin: '123456' });
assert.equal((await call('stamp', { session: other.session, token })).status, 404);
assert.equal((await call('redeem', { session, token })).status, 409);
assert.equal((await call('stamp', { session, token })).card.stamps, 1);
assert.equal((await call('stamp', { session, token })).status, 429);
tables.customers[0].last_stamp_at = epoch;
assert.equal((await call('stamp', { session, token })).card.stamps, 2);
assert.equal((await call('redeem', { session, token })).card.stamps, 0);
assert.equal((await call('card', { token })).card.redeemed, 1);
const list = await call('customers', { session });
assert.equal(list.customers.length, 1);
assert.equal(list.customers[0].name, 'Alex');
assert.ok(!JSON.stringify(list).includes(token));
assert.equal((await call('customers', { session: other.session })).customers.length, 0);
assert.equal((await call('customers', { session: 'bad' })).status, 401);
for (let i = 0; i < 5; i++) await call('login', { slug: 'the-loft', pin: '000000' });
assert.equal((await call('login', { slug: 'the-loft', pin: '123456' })).status, 429);
console.log('All checks passed');
