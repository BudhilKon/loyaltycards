// Runs the API against an in-memory stand-in for the database: node test/run.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
Object.assign(process.env, { SUPABASE_URL: 'http://db/rest/v1/', SUPABASE_SERVICE_KEY: 'k', SESSION_SECRET: 's'.repeat(32), ADMIN_CODE: 'admin' });
const tables = { shops: [], customers: [] };
const epoch = new Date(0).toISOString();
const defaults = { shops: { fails: 0, locked_until: epoch }, customers: { points: 0, redeemed: 0, last_points_at: epoch } };
globalThis.fetch = async (url, { method, body }) => {
  const u = new URL(url), name = u.pathname.split('/').pop();
  const match = r => [...u.searchParams].filter(([k]) => !['select', 'order', 'limit'].includes(k)).every(([k, v]) => String(r[k]) === v.slice(3));
  let rows = tables[name].filter(match);
  if (method === 'POST') { const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...defaults[name], ...JSON.parse(body) }; tables[name].push(row); rows = [row]; }
  if (method === 'PATCH') rows.forEach(r => Object.assign(r, JSON.parse(body)));
  if (method === 'DELETE') {
    const ids = new Set(rows.map(r => r.id));
    tables[name] = tables[name].filter(r => !ids.has(r.id));
    if (name === 'shops') tables.customers = tables.customers.filter(c => !ids.has(c.shop_id));
  }
  return new Response(JSON.stringify(rows.map(r => ({ ...r }))));
};
const { default: handler } = await import('../api/index.js');
async function call(action, data) {
  let status, json;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json(j) { json = j; } };
  await handler({ method: 'POST', headers: { host: 'x' }, body: { action, ...data } }, res);
  return { status, ...json };
}
const shop = { adminCode: 'admin', name: 'The Loft', slug: 'the-loft', reward: 'Free cut', goal: 100, pin: '123456' };
assert.equal((await call('createShop', { ...shop, adminCode: 'no' })).status, 403);
assert.equal((await call('createShop', { ...shop, goal: 0 })).status, 400);
assert.equal((await call('createShop', shop)).status, 200);
await call('createShop', { ...shop, slug: 'other' });
assert.equal((await call('join', { slug: 'the-loft', name: 'Alex Morgan', phone: 'bad' })).status, 400);
assert.equal((await call('join', { slug: 'the-loft', name: 'Alex Morgan' })).status, 400);
const { token } = await call('join', { slug: 'the-loft', name: 'Alex Morgan', phone: '+44 7700 900077' });
const { session } = await call('login', { slug: 'the-loft', pin: '123456' });
assert.equal((await call('addPoints', { session: 'bad', token, amount: 10 })).status, 401);
const other = await call('login', { slug: 'other', pin: '123456' });
assert.equal((await call('addPoints', { session: other.session, token, amount: 10 })).status, 404);
assert.equal((await call('addPoints', { session, token, amount: 0 })).status, 400);
assert.equal((await call('addPoints', { session, token, amount: -5 })).status, 400);
assert.equal((await call('addPoints', { session, token, amount: 12.5 })).status, 400);
assert.equal((await call('addPoints', { session, token, amount: 10001 })).status, 400);
assert.equal((await call('redeem', { session, token })).status, 409);
assert.equal((await call('addPoints', { session, token, amount: 45 })).card.points, 45);
assert.equal((await call('addPoints', { session, token, amount: 10 })).status, 429);
tables.customers[0].last_points_at = epoch;
assert.equal((await call('addPoints', { session, token, amount: 80 })).card.points, 125);
// Redeeming subtracts shop.goal (100) and keeps the remaining 25 points!
const redeemed = await call('redeem', { session, token });
assert.equal(redeemed.card.points, 25);
assert.equal(redeemed.card.redeemed, 1);
assert.equal((await call('card', { token })).card.points, 25);
assert.equal((await call('card', { token })).card.redeemed, 1);
const list = await call('customers', { session });
assert.equal(list.customers.length, 1);
assert.equal(list.customers[0].name, 'Alex Morgan');
assert.equal(list.customers[0].phone, '+44 7700 900077');
assert.equal(list.customers[0].points, 25);
assert.ok(!JSON.stringify(list).includes(token));
assert.equal((await call('customers', { session: other.session })).customers.length, 0);
assert.equal((await call('customers', { session: 'bad' })).status, 401);
const looked = await call('lookup', { session, token });
assert.equal(looked.status, 200);
assert.equal(looked.card.name, 'Alex Morgan');
assert.equal(looked.card.points, 25);
assert.equal(looked.card.redeemed, 1);
assert.equal((await call('lookup', { session: other.session, token })).status, 404);
assert.equal((await call('lookup', { session: 'bad', token })).status, 401);

// Admin dashboard, session isolation, shop customer view, create & delete
assert.equal((await call('adminLogin', { adminCode: '' })).status, 403);
assert.equal((await call('adminLogin', { adminCode: 'wrong' })).status, 403);
const { adminSession } = await call('adminLogin', { adminCode: 'admin' });
assert.ok(adminSession);
assert.equal((await call('lookup', { adminSession, slug: 'the-loft', token })).status, 200);
assert.equal((await call('lookup', { adminSession, slug: 'other', token })).status, 404);
assert.equal((await call('lookup', { adminSession: session, slug: 'the-loft', token })).status, 401);
assert.equal((await call('customers', { session: adminSession })).status, 401);
assert.equal((await call('addPoints', { session: adminSession, token, amount: 10 })).status, 401);
assert.equal((await call('adminShops', { adminSession: session })).status, 401);
assert.equal((await call('adminCustomers', { adminSession: session, slug: 'the-loft' })).status, 401);
assert.equal((await call('deleteShop', { adminSession: session, slug: 'other' })).status, 401);
assert.equal((await call('adminShops', {})).status, 401);

const allShops = await call('adminShops', { adminSession });
assert.equal(allShops.status, 200);
assert.equal(allShops.shops.length, 2);
assert.ok(!JSON.stringify(allShops).includes('pin_hash'));
const loft = allShops.shops.find(s => s.slug === 'the-loft');
assert.equal(loft.customerCount, 1);
assert.equal(loft.totalPoints, 25);
assert.equal(loft.totalRedeemed, 1);

const created = await call('createShop', { adminSession, name: 'Fade Co', slug: 'fade-co', reward: 'Free trim', goal: 250, color: '#224466', pin: '654321' });
assert.equal(created.status, 200);
assert.equal(created.shop.slug, 'fade-co');
assert.equal((await call('adminShops', { adminSession })).shops.length, 3);

const adminCust = await call('adminCustomers', { adminSession, slug: 'the-loft' });
assert.equal(adminCust.status, 200);
assert.equal(adminCust.customers.length, 1);
assert.equal(adminCust.customers[0].name, 'Alex Morgan');
assert.equal(adminCust.customers[0].phone, '+44 7700 900077');
assert.equal(adminCust.customers[0].points, 25);
assert.ok(adminCust.customers[0].id);
assert.ok(!JSON.stringify(adminCust).includes(token));
assert.equal((await call('adminCustomers', { adminSession, slug: 'missing-shop' })).status, 404);

// Remove customer checks
const { token: otherTok } = await call('join', { slug: 'other', name: 'Pat Taylor', phone: '9876543210' });
const otherCust = (await call('adminCustomers', { adminSession, slug: 'other' })).customers[0];
assert.equal((await call('deleteCustomer', { adminSession: session, slug: 'other', customerId: otherCust.id })).status, 401);
assert.equal((await call('deleteCustomer', { adminSession, slug: 'the-loft', customerId: otherCust.id })).status, 404);
assert.equal((await call('deleteCustomer', { adminSession, slug: 'other', customerId: 'not-a-uuid' })).status, 400);
assert.equal((await call('deleteCustomer', { adminSession, slug: 'other', customerId: otherCust.id })).status, 200);
assert.equal((await call('adminCustomers', { adminSession, slug: 'other' })).customers.length, 0);
assert.equal((await call('card', { token: otherTok })).status, 404);

assert.equal((await call('deleteShop', { adminSession, adminCode: 'admin', slug: 'missing-shop' })).status, 404);
assert.equal((await call('deleteShop', { adminSession, slug: 'the-loft' })).status, 403);
assert.equal((await call('deleteShop', { adminSession, adminCode: 'wrong', slug: 'the-loft' })).status, 403);
assert.equal((await call('adminShops', { adminSession })).shops.length, 3);
const deleted = await call('deleteShop', { adminSession, adminCode: 'admin', slug: 'the-loft' });
assert.equal(deleted.status, 200);
assert.equal(deleted.deleted, 'the-loft');
assert.equal((await call('adminShops', { adminSession })).shops.length, 2);
assert.equal(tables.customers.length, 0);

for (let i = 0; i < 5; i++) await call('login', { slug: 'other', pin: '000000' });
assert.equal((await call('login', { slug: 'other', pin: '123456' })).status, 429);
console.log('All checks passed');
