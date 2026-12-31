// Runs the API against an in-memory stand-in for the database: node test/run.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
Object.assign(process.env, { SUPABASE_URL: 'http://db/rest/v1/', SUPABASE_SERVICE_KEY: 'k', SESSION_SECRET: 's'.repeat(32), ADMIN_CODE: 'admin' });
const tables = { shops: [], customers: [], site_settings: [] };
const storage = new Map();
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const TINY_PNG_2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const epoch = new Date(0).toISOString();
const defaults = { shops: { fails: 0, locked_until: epoch, program_type: 'points', rewards: [], rewards_updated_at: null, logo_path: null }, customers: { email: null, pin_hash: null, fails: 0, locked_until: epoch, points: 0, redeemed: 0, last_points_at: epoch }, site_settings: {} };
globalThis.fetch = async (url, { method, body }) => {
  const u = new URL(url);
  if (u.pathname.startsWith('/storage/v1/object/shop-logos/')) {
    const key = u.pathname.slice('/storage/v1/object/shop-logos/'.length);
    if (method === 'POST') { storage.set(key, body); return new Response(JSON.stringify({ Key: key })); }
    if (method === 'DELETE') {
      if (!storage.has(key)) return new Response('{}', { status: 404 });
      storage.delete(key);
      return new Response('{}');
    }
  }
  const name = u.pathname.split('/').pop();
  const match = r => [...u.searchParams].filter(([k]) => !['select', 'order', 'limit', 'offset'].includes(k)).every(([k, v]) => {
    if (v === 'is.null') return r[k] == null;
    if (v.startsWith('ilike.')) return String(r[k] ?? '').toLowerCase() === decodeURIComponent(v.slice(6)).toLowerCase();
    if (v.startsWith('in.(') && v.endsWith(')')) return v.slice(4, -1).split(',').includes(String(r[k]));
    return String(r[k]) === v.slice(3);
  });
  let rows = tables[name].filter(match);
  if (method === 'POST') {
    const parsed = JSON.parse(body);
    if (name === 'shops' && tables.shops.some(s => s.slug === parsed.slug)) {
      return new Response(JSON.stringify({ message: 'duplicate' }), { status: 409 });
    }
    const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...defaults[name], ...parsed };
    tables[name].push(row);
    rows = [row];
  }
  if (method === 'GET') { // like the real database: never more than 1,000 rows per request
    const offset = Number(u.searchParams.get('offset') ?? 0);
    rows = rows.slice(offset, offset + Math.min(1000, Number(u.searchParams.get('limit') ?? 1000)));
  }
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

// 1. Points shop with multiple rewards + mandatory logo upload
const pointsShop = {
  adminCode: 'admin', name: 'Demo Points', slug: 'pts-shop', programType: 'points', color: '#2b5f8f', pin: '123456',
  logo: TINY_PNG,
  rewards: [
    { name: 'Free haircut', cost: 100 },
    { name: 'Beard trim', cost: 50 },
    { name: 'Full grooming', cost: 200 }
  ]
};
assert.equal((await call('createShop', { ...pointsShop, adminCode: 'no' })).status, 403);
assert.equal((await call('createShop', { ...pointsShop, logo: '' })).status, 400);
assert.equal((await call('createShop', { ...pointsShop, logo: 'data:image/svg+xml;base64,PHN2Zz4=' })).status, 400);
assert.equal((await call('createShop', { ...pointsShop, rewards: [] })).status, 400);
assert.equal((await call('createShop', { ...pointsShop, rewards: [{ name: 'Bad', cost: 0 }] })).status, 400);
const ptsCreated = await call('createShop', pointsShop);
assert.equal(ptsCreated.status, 200);
assert.ok(ptsCreated.shop.logoUrl.includes('/storage/v1/object/public/shop-logos/pts-shop/'));
assert.equal(storage.size, 1);
// Duplicate slug cleans up the newly uploaded logo (zero orphan files!)
assert.equal((await call('createShop', pointsShop)).status, 409);
assert.equal(storage.size, 1);
assert.equal(ptsCreated.shop.programType, 'points');
assert.equal(ptsCreated.shop.goal, 50); // Sorted ascending: cheapest tier first
assert.deepEqual(ptsCreated.shop.rewards.map(r => r.cost), [50, 100, 200]);
const [beard, cut, pack] = ptsCreated.shop.rewards;

assert.equal((await call('join', { slug: 'pts-shop', name: 'Alex Morgan', email: 'bad', phone: '+44 7700 900077', pin: '4821' })).status, 400);
assert.equal((await call('join', { slug: 'pts-shop', name: 'Alex Morgan', email: 'alex@example.com', phone: 'bad', pin: '4821' })).status, 400);
assert.equal((await call('join', { slug: 'pts-shop', name: 'Alex Morgan', email: 'alex@example.com', phone: '+44 7700 900077', pin: '12' })).status, 400);
const { token: ptsTok } = await call('join', { slug: 'pts-shop', name: 'Alex Morgan', email: 'alex@example.com', phone: '+44 7700 900077', pin: '4821' });
const { session: ptsSession } = await call('login', { slug: 'pts-shop', pin: '123456' });
assert.equal((await call('addPoints', { session: ptsSession, token: ptsTok, amount: 0 })).status, 400);
assert.equal((await call('addPoints', { session: ptsSession, token: ptsTok, amount: 120 })).card.points, 120);
assert.equal((await call('addPoints', { session: ptsSession, token: ptsTok, amount: 10 })).status, 429);
// Cannot redeem 200pt pack yet
assert.equal((await call('redeem', { session: ptsSession, token: ptsTok, rewardId: pack.id })).status, 409);
assert.equal((await call('redeem', { session: ptsSession, token: ptsTok, rewardId: 'nonexistent' })).status, 404);
// Redeem 100pt Free haircut -> keeps 20 pts!
const redCut = await call('redeem', { session: ptsSession, token: ptsTok, rewardId: cut.id });
assert.equal(redCut.status, 200);
assert.equal(redCut.card.points, 20);
assert.equal(redCut.card.redeemed, 1);
assert.equal(redCut.redeemedReward.name, 'Free haircut');
// Add 100 more -> 120, redeem 50pt Beard trim -> keeps 70 pts!
tables.customers[0].last_points_at = epoch;
assert.equal((await call('addPoints', { session: ptsSession, token: ptsTok, amount: 100 })).card.points, 120);
const redBeard = await call('redeem', { session: ptsSession, token: ptsTok, rewardId: beard.id });
assert.equal(redBeard.card.points, 70);
assert.equal(redBeard.card.redeemed, 2);

// 2. Stamps shop
const stampShop = { adminCode: 'admin', name: 'Demo Stamps', slug: 'stp-shop', programType: 'stamps', reward: 'Free coffee', goal: 2, color: '#8f4b2b', pin: '123456', logo: TINY_PNG };
assert.equal((await call('createShop', { ...stampShop, goal: 1 })).status, 400);
assert.equal((await call('createShop', { ...stampShop, goal: 31 })).status, 400);
const stpCreated = await call('createShop', stampShop);
assert.equal(stpCreated.status, 200);
assert.equal(stpCreated.shop.programType, 'stamps');
assert.equal(stpCreated.shop.goal, 2);
const { token: stpTok } = await call('join', { slug: 'stp-shop', name: 'Samira Patel', email: 'samira@example.com', phone: '+91 9876543210', pin: '5511' });
// Second shop registration with same name + PIN as Alex Morgan to test cross-shop customer dashboard!
await call('join', { slug: 'stp-shop', name: 'Alex Morgan', email: 'alex@example.com', phone: '+44 7700 900077', pin: '4821' });
const { session: stpSession } = await call('login', { slug: 'stp-shop', pin: '123456' });
// Cross-shop isolation
assert.equal((await call('addPoints', { session: stpSession, token: ptsTok })).status, 404);
// Stamp ignores amount and always adds +1
assert.equal((await call('addPoints', { session: stpSession, token: stpTok, amount: 99 })).card.points, 1);
assert.equal((await call('addPoints', { session: stpSession, token: stpTok })).status, 429);
tables.customers[1].last_points_at = epoch;
assert.equal((await call('addPoints', { session: stpSession, token: stpTok })).card.points, 2);
// Full stamp card rejects more stamps
tables.customers[1].last_points_at = epoch;
assert.equal((await call('addPoints', { session: stpSession, token: stpTok })).status, 409);
// Redeem resets stamp card to 0
const stpRed = await call('redeem', { session: stpSession, token: stpTok });
assert.equal(stpRed.card.points, 0);
assert.equal(stpRed.card.redeemed, 1);

// 3. Admin auth, isolation, listing, customer removal, and shop removal
const { adminSession } = await call('adminLogin', { adminCode: 'admin' });
assert.ok(adminSession);
assert.equal((await call('lookup', { adminSession, slug: 'pts-shop', token: ptsTok })).status, 200);
assert.equal((await call('lookup', { adminSession, slug: 'stp-shop', token: ptsTok })).status, 404);
assert.equal((await call('adminShops', { adminSession: ptsSession })).status, 401);
const shopsList = await call('adminShops', { adminSession });
assert.equal(shopsList.shops.length, 2);
const ps = shopsList.shops.find(s => s.slug === 'pts-shop');
const ss = shopsList.shops.find(s => s.slug === 'stp-shop');
assert.equal(ps.programType, 'points');
assert.equal(ps.totalPoints, 70);
assert.equal(ps.rewards.length, 3);
assert.equal(ss.programType, 'stamps');
assert.equal(ss.totalPoints, 0);

assert.equal((await call('adminCustomers', { adminSession, slug: 'stp-shop' })).customers.length, 2);
const stpCust = (await call('adminCustomers', { adminSession, slug: 'stp-shop' })).customers.find(c => c.name === 'Samira Patel');
assert.equal(stpCust.email, 'samira@example.com');
assert.equal(stpCust.hasPin, true);
assert.ok(!JSON.stringify(stpCust).includes('pin_hash'));
assert.equal((await call('deleteCustomer', { adminSession: stpSession, slug: 'stp-shop', customerId: stpCust.id })).status, 401);
assert.equal((await call('deleteCustomer', { adminSession, slug: 'pts-shop', customerId: stpCust.id })).status, 404);
assert.equal((await call('deleteCustomer', { adminSession, slug: 'stp-shop', customerId: stpCust.id })).status, 200);

// 3b. Customer login across multiple shops + staff-only PIN reset
assert.equal((await call('customerLogin', { name: 'Alex Morgan', pin: '9999' })).status, 403);
const custLogin = await call('customerLogin', { name: 'alex morgan', pin: '4821' });
assert.equal(custLogin.status, 200);
assert.equal(custLogin.cards.length, 2); // BOTH pts-shop and stp-shop!
const custDash = await call('customerDashboard', { customerSession: custLogin.customerSession });
assert.equal(custDash.status, 200);
assert.equal(custDash.cards.length, 2);
assert.equal((await call('customerDashboard', { customerSession: ptsSession })).status, 401);
// Staff can reset PIN ONLY for customers in their own shop
const alexInPts = (await call('customers', { session: ptsSession })).customers.find(c => c.name === 'Alex Morgan');
assert.equal((await call('resetCustomerPin', { session: stpSession, customerId: alexInPts.id, newPin: '7788' })).status, 404);
assert.equal((await call('resetCustomerPin', { session: ptsSession, customerId: alexInPts.id, newPin: '12' })).status, 400);
assert.equal((await call('resetCustomerPin', { session: ptsSession, customerId: alexInPts.id, newPin: '7788' })).status, 200);
// New PIN logs into pts-shop card; old PIN still matches stp-shop card!
assert.equal((await call('customerLogin', { name: 'Alex Morgan', pin: '7788' })).cards.length, 1);
assert.equal((await call('customerLogin', { name: 'Alex Morgan', pin: '4821' })).cards.length, 1);
// Admin can also reset PIN on stp-shop
const alexInStp = (await call('adminCustomers', { adminSession, slug: 'stp-shop' })).customers.find(c => c.name === 'Alex Morgan');
assert.equal((await call('resetCustomerPin', { adminSession, slug: 'stp-shop', customerId: alexInStp.id, newPin: '7788' })).status, 200);
assert.equal((await call('customerLogin', { name: 'Alex Morgan', pin: '7788' })).cards.length, 2);

// Logged-in customer can change their own PIN across all matched shops
const alexSession = (await call('customerLogin', { name: 'Alex Morgan', pin: '7788' })).customerSession;
assert.equal((await call('customerChangePin', { customerSession: ptsSession, currentPin: '7788', newPin: '9090' })).status, 401);
assert.equal((await call('customerChangePin', { customerSession: alexSession, currentPin: '0000', newPin: '9090' })).status, 403);
assert.equal((await call('customerChangePin', { customerSession: alexSession, currentPin: '7788', newPin: '12' })).status, 400);
assert.equal((await call('customerChangePin', { customerSession: alexSession, currentPin: '7788', newPin: '9090' })).updated, 2);
assert.equal((await call('customerLogin', { name: 'Alex Morgan', pin: '7788' })).status, 403);
assert.equal((await call('customerLogin', { name: 'Alex Morgan', pin: '9090' })).cards.length, 2);

// 4. Staff updateRewards once-per-month (30-day) limit + admin bypass
const badUpd = await call('updateRewards', { session: 'bad', reward: 'X', goal: 5 });
assert.equal(badUpd.status, 401);
const updStp = await call('updateRewards', { session: stpSession, reward: 'Free iced coffee', goal: 6 });
assert.equal(updStp.status, 200);
assert.equal(updStp.shop.reward, 'Free iced coffee');
assert.equal(updStp.shop.goal, 6);
assert.equal(updStp.shop.canUpdateRewards, false);
assert.ok(updStp.shop.nextRewardUpdateAt);
// Immediate second staff update must be blocked (429)
assert.equal((await call('updateRewards', { session: stpSession, reward: 'Cheating', goal: 2 })).status, 429);
// Admin can still override anytime
const adminUpd = await call('updateRewards', { adminSession, slug: 'stp-shop', reward: 'Free latte', goal: 5 });
assert.equal(adminUpd.status, 200);
assert.equal(adminUpd.shop.reward, 'Free latte');
// Points shop multi-reward update + second attempt blocked
const updPts = await call('updateRewards', {
  session: ptsSession,
  rewards: [{ id: beard.id, name: 'Express beard trim', cost: 40 }, { name: 'Deluxe cut', cost: 120 }]
});
assert.equal(updPts.status, 200);
assert.equal(updPts.shop.goal, 40);
assert.equal(updPts.shop.rewards.length, 2);
assert.equal(updPts.shop.canUpdateRewards, false);
assert.equal((await call('updateRewards', { session: ptsSession, rewards: [{ name: 'Again', cost: 30 }] })).status, 429);
// Once 31 days pass, staff can update again!
tables.shops.find(s => s.slug === 'stp-shop').rewards_updated_at = new Date(Date.now() - 31 * 86400e3).toISOString();
assert.equal((await call('updateRewards', { session: stpSession, reward: 'Free cappuccino', goal: 7 })).status, 200);

// 5. Logo update deletes old file from storage (both staff & admin), shop delete cleans up its logo
const oldPtsLogo = ptsCreated.shop.logoUrl;
assert.equal((await call('updateLogo', { session: 'bad', logo: TINY_PNG_2 })).status, 401);
const staffLogoUpd = await call('updateLogo', { session: ptsSession, logo: TINY_PNG_2 });
assert.equal(staffLogoUpd.status, 200);
assert.notEqual(staffLogoUpd.shop.logoUrl, oldPtsLogo);
assert.equal(storage.size, 2); // still exactly 1 logo per shop!
const adminLogoUpd = await call('updateLogo', { adminSession, slug: 'pts-shop', logo: TINY_PNG });
assert.equal(adminLogoUpd.status, 200);
assert.equal(storage.size, 2); // old logo deleted!

assert.equal((await call('deleteShop', { adminSession, slug: 'pts-shop' })).status, 403);
assert.equal((await call('deleteShop', { adminSession, adminCode: 'admin', slug: 'pts-shop' })).status, 200);
assert.equal((await call('adminShops', { adminSession })).shops.length, 1);
assert.equal(storage.size, 1); // deleted shop's logo removed from storage!
assert.equal(tables.customers.length, 1); // Alex Morgan remains in stp-shop

for (let i = 0; i < 5; i++) await call('login', { slug: 'stp-shop', pin: '000000' });
assert.equal((await call('login', { slug: 'stp-shop', pin: '123456' })).status, 429);

// 6. Public shop directory (never exposes sensitive fields)
const pubList = await call('listShops', {});
assert.equal(pubList.status, 200);
assert.equal(pubList.shops.length, 1);
assert.equal(pubList.shops[0].slug, 'stp-shop');
assert.ok(!JSON.stringify(pubList).includes('pin_hash'));
assert.ok(!JSON.stringify(pubList).includes('rewards_updated_at'));

// 7. About developer setting (public read, admin-only write)
assert.equal((await call('getAbout', {})).about, '');
assert.equal((await call('updateAbout', { about: 'Nope' })).status, 401);
assert.equal((await call('updateAbout', { adminSession: stpSession, about: 'Nope' })).status, 401);
assert.equal((await call('updateAbout', { adminSession, about: 'a'.repeat(1001) })).status, 400);
assert.equal((await call('updateAbout', { adminSession, about: 'Built by Budhil' })).about, 'Built by Budhil');
assert.equal((await call('getAbout', {})).about, 'Built by Budhil');
assert.equal((await call('updateAbout', { adminSession, about: '  ' })).about, '');
assert.equal((await call('getAbout', {})).about, '');
// 8. More than 1,000 customers: totals and lists stay complete
const shopId = tables.shops[0].id;
const before = (await call('adminShops', { adminSession })).shops[0].customerCount;
const add = extra => { const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...defaults.customers, shop_id: shopId, token: crypto.randomBytes(24).toString('base64url'), ...extra }; tables.customers.push(row); return row; };
for (let i = 0; i < 2500; i++) add({ name: `Bulk ${i}`, points: 1 });
assert.equal((await call('adminShops', { adminSession })).shops[0].customerCount, before + 2500);
assert.equal((await call('adminCustomers', { adminSession, slug: 'stp-shop' })).customers.length, before + 2500);

// 9. Customers who share a name
const { hashPin } = await import('../lib/auth.js');
const people = [];
for (let i = 0; i < 130; i++) people.push(add({ name: 'John Smith', email: `john${i}@example.com`, pin_hash: hashPin('1111') }));
const last = people.at(-1);
const byEmail = await call('customerLogin', { name: ' John129@Example.com ', pin: '1111' });
assert.equal(byEmail.cards.length, 1);
for (let i = 0; i < 8; i++) assert.match((await call('customerLogin', { name: 'John Smith', pin: '0000' })).error, /email address/);
assert.ok(people.every(p => p.fails === 0 && p.locked_until === epoch)); // nobody else gets locked
for (let i = 0; i < 5; i++) assert.equal((await call('customerLogin', { name: last.email, pin: '0000' })).status, 403);
assert.equal((await call('customerLogin', { name: last.email, pin: '1111' })).status, 429);
assert.equal((await call('customerLogin', { name: people[0].email, pin: '1111' })).status, 200);
// An old account without an email still logs in by name, and PIN guesses are still limited
const old = add({ name: 'John Smith', pin_hash: hashPin('2222') });
assert.equal((await call('customerLogin', { name: 'john smith', pin: '2222' })).cards.length, 1);
for (let i = 0; i < 5; i++) await call('customerLogin', { name: 'John Smith', pin: '0000' });
assert.equal((await call('customerLogin', { name: 'John Smith', pin: '2222' })).status, 429);
assert.ok(old.locked_until > epoch);
console.log('All checks passed');
