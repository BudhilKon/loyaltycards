import crypto from 'node:crypto';
import { db } from '../lib/db.js';
import { same, hashPin, checkPin, makeSession, readSession } from '../lib/auth.js';
import { walletReady, saveUrl, updatePass } from '../lib/wallet.js';

const COOLDOWN_MIN = 10;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const text = (v, max, label) => {
  const s = String(v ?? '').trim();
  if (!s || s.length > max) fail(400, `Enter a ${label} (up to ${max} characters).`);
  return s;
};
const slugOk = v => /^[a-z0-9-]{2,30}$/.test(v ?? '') ? v : fail(400, 'Shop code: 2-30 lowercase letters, numbers or dashes.');
const tokenOk = v => /^[A-Za-z0-9_-]{32}$/.test(v ?? '') ? v : fail(400, 'That is not one of our cards.');
const publicShop = s => ({ slug: s.slug, name: s.name, reward: s.reward, goal: s.goal, color: s.color });
const publicCard = c => ({ name: c.name, stamps: c.stamps, redeemed: c.redeemed });
const one = async path => (await db('GET', path))[0];

async function staffCard(body) {
  const shopId = readSession(body.session) ?? fail(401, 'Please log in again.');
  const shop = await one(`shops?id=eq.${shopId}`) ?? fail(401, 'Please log in again.');
  const customer = await one(`customers?token=eq.${tokenOk(body.token)}&shop_id=eq.${shopId}`)
    ?? fail(404, 'This card does not belong to your shop.');
  return { shop, customer };
}

// Updates only if the row is unchanged since we read it, so two scans cannot both count.
async function change(customer, patch) {
  const [row] = await db('PATCH', `customers?id=eq.${customer.id}&stamps=eq.${customer.stamps}&redeemed=eq.${customer.redeemed}`, patch);
  return row ?? fail(409, 'The card just changed. Scan again.');
}

async function result(shop, customer) {
  let warning;
  try { await updatePass(shop, customer); }
  catch (e) { console.error(e.message); warning = 'Saved, but Google Wallet did not update.'; }
  return { shop: publicShop(shop), card: publicCard(customer), warning };
}

const actions = {
  async createShop(b) {
    if (!same(b.adminCode, process.env.ADMIN_CODE)) fail(403, 'Wrong admin code.');
    const pin = /^\d{6}$/.test(b.pin) ? b.pin : fail(400, 'The staff PIN must be 6 digits.');
    const goal = Number(b.goal);
    if (!Number.isInteger(goal) || goal < 2 || goal > 30) fail(400, 'Stamps needed: 2 to 30.');
    try {
      const [shop] = await db('POST', 'shops', {
        slug: slugOk(b.slug), name: text(b.name, 40, 'shop name'), reward: text(b.reward, 60, 'reward'), goal,
        color: /^#[0-9a-fA-F]{6}$/.test(b.color) ? b.color : '#111111', pin_hash: hashPin(pin)
      });
      return { shop: publicShop(shop) };
    } catch (e) { if (e.db === 409) fail(409, 'That shop code is taken.'); throw e; }
  },
  async shop(b) {
    return { shop: publicShop(await one(`shops?slug=eq.${slugOk(b.slug)}`) ?? fail(404, 'Shop not found.')) };
  },
  async join(b) {
    const shop = await one(`shops?slug=eq.${slugOk(b.slug)}`) ?? fail(404, 'Shop not found.');
    const token = crypto.randomBytes(24).toString('base64url');
    await db('POST', 'customers', { shop_id: shop.id, token, name: text(b.name, 30, 'name') });
    return { token };
  },
  async card(b, origin) {
    const customer = await one(`customers?token=eq.${tokenOk(b.token)}`) ?? fail(404, 'Card not found.');
    const shop = await one(`shops?id=eq.${customer.shop_id}`);
    return { shop: publicShop(shop), card: publicCard(customer), walletUrl: walletReady() ? saveUrl(shop, customer, origin) : null };
  },
  async login(b) {
    const shop = await one(`shops?slug=eq.${slugOk(b.slug)}`) ?? fail(403, 'Wrong shop code or PIN.');
    if (new Date(shop.locked_until) > new Date()) fail(429, 'Too many tries. Wait 15 minutes.');
    // Count the attempt before checking it, so parallel guesses cannot skip the limit.
    const fails = shop.fails + 1;
    const [claimed] = await db('PATCH', `shops?id=eq.${shop.id}&fails=eq.${shop.fails}`,
      { fails: fails % 5, locked_until: new Date(fails >= 5 ? Date.now() + 15 * 60e3 : 0).toISOString() });
    if (!claimed) fail(429, 'Try again.');
    if (!checkPin(String(b.pin), shop.pin_hash)) fail(403, 'Wrong shop code or PIN.');
    await db('PATCH', `shops?id=eq.${shop.id}`, { fails: 0, locked_until: new Date(0).toISOString() });
    return { session: makeSession(shop.id), shop: publicShop(shop) };
  },
  async customers(b) {
    const shopId = readSession(b.session) ?? fail(401, 'Please log in again.');
    const shop = await one(`shops?id=eq.${shopId}`) ?? fail(401, 'Please log in again.');
    const rows = await db('GET', `customers?shop_id=eq.${shopId}&select=name,stamps,redeemed,last_stamp_at,created_at&order=created_at.desc&limit=1000`);
    return { shop: publicShop(shop), customers: rows.map(c => ({
      name: c.name, stamps: c.stamps, redeemed: c.redeemed, joined: c.created_at,
      lastStamp: Date.parse(c.last_stamp_at) > 0 ? c.last_stamp_at : null
    })) };
  },
  async stamp(b) {
    const { shop, customer } = await staffCard(b);
    if (customer.stamps >= shop.goal) fail(409, 'Card is full. Redeem the reward first.');
    if (Date.now() - new Date(customer.last_stamp_at) < COOLDOWN_MIN * 60e3) fail(429, `Already stamped. Wait ${COOLDOWN_MIN} minutes.`);
    return result(shop, await change(customer, { stamps: customer.stamps + 1, last_stamp_at: new Date().toISOString() }));
  },
  async redeem(b) {
    const { shop, customer } = await staffCard(b);
    if (customer.stamps < shop.goal) fail(409, `Not full yet: ${customer.stamps}/${shop.goal}.`);
    return result(shop, await change(customer, { stamps: 0, redeemed: customer.redeemed + 1 }));
  }
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method !== 'POST') fail(405, 'POST only.');
    const body = req.body ?? {};
    if (!Object.hasOwn(actions, body.action)) fail(400, 'Unknown action.');
    if (!process.env.SUPABASE_URL || !process.env.SESSION_SECRET || !process.env.ADMIN_CODE) fail(500, 'Server settings are missing.');
    res.status(200).json(await actions[body.action](body, `https://${req.headers.host}`));
  } catch (e) {
    if (!e.status) console.error(e.message);
    res.status(e.status ?? 500).json({ error: e.status ? e.message : 'Something went wrong. Try again.' });
  }
}
