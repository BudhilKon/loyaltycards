import crypto from 'node:crypto';
import { db, dbAll } from '../lib/db.js';
import { same, hashPin, checkPin, makeSession, readSession, makeAdminSession, readAdminSession, makeCustomerSession, readCustomerSession } from '../lib/auth.js';
import { logoPublicUrl, uploadLogo, deleteLogo } from '../lib/storage.js';

const STAMP_COOLDOWN_MIN = 10;
const POINTS_COOLDOWN_MIN = 1;
const REWARD_COOLDOWN_DAYS = 30;
const MAX_POINTS_PER_AWARD = 10000;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const text = (v, max, label) => {
  const s = String(v ?? '').trim();
  if (!s || s.length > max) fail(400, `Enter a ${label} (up to ${max} characters).`);
  return s;
};
const slugOk = v => /^[a-z0-9-]{2,30}$/.test(v ?? '') ? v : fail(400, 'Shop code: 2-30 lowercase letters, numbers or dashes.');
const uuidOk = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v ?? '') ? v : fail(400, 'Invalid customer ID.');
const tokenOk = v => /^[A-Za-z0-9_-]{32}$/.test(v ?? '') ? v : fail(400, 'That is not one of our cards.');
const phoneOk = v => {
  const s = String(v ?? '').trim();
  const digits = s.replace(/\D/g, '');
  if (!s || s.length > 25 || !/^[+\d\s().-]+$/.test(s) || digits.length < 7 || digits.length > 15) {
    fail(400, 'Enter a valid phone number.');
  }
  return s;
};
// Saved numbers look like "+91 98765 43210". Customers may type them with or without the country code.
const samePhone = (saved, typed) => {
  const clean = v => String(v ?? '').replace(/\D/g, '').replace(/^0+/, '');
  const want = clean(typed);
  const [, code, rest] = /^(\+\d+)\s+(.*)$/.exec(saved ?? '') ?? [];
  if (/^\s*(\+|00)/.test(typed)) return clean(saved) === want || (!!code && clean(code) + clean(rest) === want);
  return clean(saved) === want || (!!code && (clean(rest) === want || clean(code) + clean(rest) === want));
};
const emailOk = v => {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s || s.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) {
    fail(400, 'Enter a valid email address.');
  }
  return s;
};
const customerPinOk = v => /^\d{4,6}$/.test(String(v ?? '')) ? String(v) : fail(400, 'PIN must be 4 to 6 digits.');
async function loadCustomerCards(ids) {
  if (!ids.length) return [];
  const rows = await db('GET', `customers?id=in.(${ids.join(',')})&select=id,shop_id,token,name,email,phone,points,redeemed,last_points_at,created_at&order=created_at.desc&limit=100`);
  if (!rows.length) return [];
  const shopIds = [...new Set(rows.map(r => r.shop_id))];
  const shopRows = await db('GET', `shops?id=in.(${shopIds.join(',')})&select=id,slug,name,reward,goal,program_type,rewards,logo_path,color`);
  const shopMap = new Map(shopRows.map(s => [s.id, s]));
  return rows.map(c => {
    const s = shopMap.get(c.shop_id);
    if (!s) return null;
    return {
      token: c.token,
      shop: publicShop(s),
      card: {
        name: c.name,
        email: c.email ?? null,
        points: c.points,
        redeemed: c.redeemed,
        joined: c.created_at,
        lastPoints: Date.parse(c.last_points_at) > 0 ? c.last_points_at : null
      }
    };
  }).filter(Boolean);
}
const shopProgram = s => s.program_type === 'stamps' ? 'stamps' : 'points';
const cooldownMin = s => shopProgram(s) === 'stamps' ? STAMP_COOLDOWN_MIN : POINTS_COOLDOWN_MIN;
const normalizeRewards = s => {
  if (shopProgram(s) === 'stamps') {
    return [{ id: 'default', name: s.reward, cost: s.goal }];
  }
  if (Array.isArray(s.rewards) && s.rewards.length > 0) {
    return [...s.rewards]
      .filter(r => r && r.name && Number.isInteger(Number(r.cost)) && Number(r.cost) >= 1)
      .map(r => ({ id: String(r.id || 'default'), name: String(r.name), cost: Number(r.cost) }))
      .sort((a, b) => a.cost - b.cost);
  }
  return [{ id: 'default', name: s.reward, cost: s.goal }];
};
const nextRewardUpdate = s => {
  if (!s.rewards_updated_at) return null;
  const unlockMs = Date.parse(s.rewards_updated_at) + REWARD_COOLDOWN_DAYS * 86400e3;
  return unlockMs > Date.now() ? new Date(unlockMs).toISOString() : null;
};
const fmtDate = iso => new Date(iso).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
function parseRewardConfig(programType, b) {
  if (programType === 'stamps') {
    const goal = Number(b.goal);
    if (!Number.isInteger(goal) || goal < 2 || goal > 30) fail(400, 'Stamps needed: 2 to 30.');
    return { reward: text(b.reward, 60, 'reward'), goal, rewards: [] };
  }
  if (Array.isArray(b.rewards)) {
    if (b.rewards.length < 1 || b.rewards.length > 10) fail(400, 'Add 1 to 10 rewards.');
    const rewards = b.rewards.map((r, i) => {
      const cost = Number(r?.cost);
      if (!Number.isInteger(cost) || cost < 1 || cost > 100000) {
        fail(400, `Reward ${i + 1}: points must be 1 to 100,000.`);
      }
      const id = typeof r?.id === 'string' && /^[a-z0-9_-]{1,24}$/i.test(r.id) ? r.id : crypto.randomBytes(4).toString('hex');
      return { id, name: text(r?.name, 60, `reward ${i + 1} name`), cost };
    }).sort((a, b) => a.cost - b.cost);
    return { reward: rewards[0].name, goal: rewards[0].cost, rewards };
  }
  const goal = Number(b.goal);
  if (!Number.isInteger(goal) || goal < 1 || goal > 100000) fail(400, 'Points needed: 1 to 100,000.');
  const reward = text(b.reward, 60, 'reward');
  return { reward, goal, rewards: [{ id: crypto.randomBytes(4).toString('hex'), name: reward, cost: goal }] };
}
const publicShop = s => {
  const nextAt = nextRewardUpdate(s);
  return {
    slug: s.slug,
    name: s.name,
    reward: s.reward,
    goal: s.goal,
    color: s.color,
    programType: shopProgram(s),
    rewards: normalizeRewards(s),
    rewardsUpdatedAt: s.rewards_updated_at ?? null,
    nextRewardUpdateAt: nextAt,
    canUpdateRewards: !nextAt,
    logoUrl: logoPublicUrl(s.logo_path)
  };
};
const publicCard = c => ({ name: c.name, points: c.points, redeemed: c.redeemed });
const formatCustomer = c => ({
  id: c.id,
  name: c.name,
  email: c.email ?? null,
  phone: c.phone ?? null,
  hasPin: Boolean(c.pin_hash),
  points: c.points,
  redeemed: c.redeemed,
  joined: c.created_at,
  lastPoints: Date.parse(c.last_points_at) > 0 ? c.last_points_at : null
});
const one = async path => (await db('GET', path))[0];

function requireAdmin(b) {
  if (b.adminSession !== undefined && b.adminSession !== null && b.adminSession !== '') {
    if (readAdminSession(b.adminSession)) return;
    fail(401, 'Please log in again.');
  }
  if (b.adminCode !== undefined && b.adminCode !== '' && same(b.adminCode, process.env.ADMIN_CODE)) return;
  if (b.adminCode === undefined) fail(401, 'Please log in again.');
  fail(403, 'Wrong admin code.');
}

async function staffCard(body) {
  let shop;
  if (body.adminSession !== undefined && body.adminSession !== null && body.adminSession !== '') {
    if (!readAdminSession(body.adminSession)) fail(401, 'Please log in again.');
    shop = await one(`shops?slug=eq.${slugOk(body.slug)}`) ?? fail(404, 'Shop not found.');
  } else {
    const shopId = readSession(body.session) ?? fail(401, 'Please log in again.');
    shop = await one(`shops?id=eq.${shopId}`) ?? fail(401, 'Please log in again.');
  }
  const customer = await one(`customers?token=eq.${tokenOk(body.token)}&shop_id=eq.${shop.id}`)
    ?? fail(404, 'This card does not belong to your shop.');
  return { shop, customer };
}

// Updates only if the row is unchanged since we read it, so two scans cannot both count.
async function change(customer, patch) {
  const [row] = await db('PATCH', `customers?id=eq.${customer.id}&points=eq.${customer.points}&redeemed=eq.${customer.redeemed}`, patch);
  return row ?? fail(409, 'The card just changed. Scan again.');
}

async function result(shop, customer, extra = {}) {
  return { shop: publicShop(shop), card: publicCard(customer), ...extra };
}

const actions = {
  async adminLogin(b) {
    if (!b.adminCode || !same(b.adminCode, process.env.ADMIN_CODE)) fail(403, 'Wrong admin code.');
    return { adminSession: makeAdminSession() };
  },
  async adminShops(b) {
    requireAdmin(b);
    const shops = await dbAll('shops?select=id,slug,name,reward,goal,program_type,rewards,rewards_updated_at,logo_path,color,created_at&order=created_at.desc,id.asc');
    const customers = await dbAll('customers?select=shop_id,points,redeemed&order=id.asc');
    const stats = new Map();
    for (const c of customers) {
      const cur = stats.get(c.shop_id) ?? { customerCount: 0, totalPoints: 0, totalRedeemed: 0 };
      cur.customerCount += 1;
      cur.totalPoints += c.points;
      cur.totalRedeemed += c.redeemed;
      stats.set(c.shop_id, cur);
    }
    return {
      shops: shops.map(s => ({
        ...publicShop(s),
        created: s.created_at,
        ...(stats.get(s.id) ?? { customerCount: 0, totalPoints: 0, totalRedeemed: 0 })
      }))
    };
  },
  async adminCustomers(b) {
    requireAdmin(b);
    const shop = await one(`shops?slug=eq.${slugOk(b.slug)}`) ?? fail(404, 'Shop not found.');
    const rows = await dbAll(`customers?shop_id=eq.${shop.id}&select=id,name,email,phone,pin_hash,points,redeemed,last_points_at,created_at&order=created_at.desc,id.asc`);
    return { shop: publicShop(shop), customers: rows.map(formatCustomer) };
  },
  async deleteCustomer(b) {
    requireAdmin(b);
    const shop = await one(`shops?slug=eq.${slugOk(b.slug)}`) ?? fail(404, 'Shop not found.');
    const [deleted] = await db('DELETE', `customers?id=eq.${uuidOk(b.customerId)}&shop_id=eq.${shop.id}`);
    if (!deleted) fail(404, 'Customer not found.');
    return { deleted: deleted.id };
  },
  async deleteShop(b) {
    requireAdmin(b);
    if (!b.adminCode || !same(b.adminCode, process.env.ADMIN_CODE)) fail(403, 'Enter the correct admin code to remove this shop.');
    const [deleted] = await db('DELETE', `shops?slug=eq.${slugOk(b.slug)}`);
    if (!deleted) fail(404, 'Shop not found.');
    await deleteLogo(deleted.logo_path);
    return { deleted: deleted.slug };
  },
  async createShop(b) {
    requireAdmin(b);
    const pin = /^\d{6}$/.test(b.pin) ? b.pin : fail(400, 'The staff PIN must be 6 digits.');
    const slug = slugOk(b.slug);
    const name = text(b.name, 40, 'shop name');
    const programType = b.programType === 'stamps' ? 'stamps' : (b.programType === 'points' || b.programType === undefined ? 'points' : fail(400, 'Choose stamps or points.'));
    const { reward, goal, rewards } = parseRewardConfig(programType, b);
    if (!b.logo) fail(400, 'Upload a shop logo or banner image.');
    const logoPath = await uploadLogo(slug, b.logo);
    try {
      const [shop] = await db('POST', 'shops', {
        slug,
        name,
        reward,
        goal,
        program_type: programType,
        rewards,
        logo_path: logoPath,
        color: /^#[0-9a-fA-F]{6}$/.test(b.color) ? b.color : '#111111',
        pin_hash: hashPin(pin)
      });
      return { shop: publicShop(shop) };
    } catch (e) {
      await deleteLogo(logoPath);
      if (e.db === 409) fail(409, 'That shop code is taken.');
      throw e;
    }
  },
  async listShops() {
    const shops = await dbAll('shops?select=slug,name,reward,goal,program_type,rewards,logo_path,color&order=name.asc,slug.asc');
    return {
      shops: shops.map(s => ({
        slug: s.slug,
        name: s.name,
        reward: s.reward,
        goal: s.goal,
        color: s.color,
        programType: shopProgram(s),
        rewards: normalizeRewards(s),
        logoUrl: logoPublicUrl(s.logo_path)
      }))
    };
  },
  async shop(b) {
    return { shop: publicShop(await one(`shops?slug=eq.${slugOk(b.slug)}`) ?? fail(404, 'Shop not found.')) };
  },
  async join(b) {
    const shop = await one(`shops?slug=eq.${slugOk(b.slug)}`) ?? fail(404, 'Shop not found.');
    const token = crypto.randomBytes(24).toString('base64url');
    await db('POST', 'customers', {
      shop_id: shop.id,
      token,
      name: text(b.name, 60, 'full name'),
      email: emailOk(b.email),
      phone: phoneOk(b.phone),
      pin_hash: hashPin(customerPinOk(b.pin))
    });
    return { token };
  },
  async customerLogin(b) {
    // `name` holds an email address or a phone number (the field keeps its old name for open pages).
    const identifier = text(b.name, 100, 'email or phone number');
    const pin = String(b.pin ?? '');
    const wrong = 'Wrong email or phone number, or PIN.';
    if (!/^\d{4,6}$/.test(pin)) fail(403, wrong);
    const select = 'customers?select=id,email,phone,pin_hash,fails,locked_until&order=id.asc';
    let found = [];
    if (identifier.includes('@')) {
      found = await dbAll(`${select}&email=eq.${encodeURIComponent(identifier.toLowerCase())}`);
    } else if (/^[+\d\s().-]+$/.test(identifier)) {
      const digits = identifier.replace(/\D/g, '').replace(/^0+/, '');
      if (digits.length >= 7 && digits.length <= 15) {
        // Stored numbers can contain spaces and brackets, so search for the digits in order, then compare exactly.
        found = (await dbAll(`${select}&phone=ilike.*${[...digits].join('*')}*`)).filter(c => samePhone(c.phone, identifier));
      }
    }
    const withPin = found.filter(c => c.pin_hash);
    if (!withPin.length) fail(403, wrong);
    const now = Date.now();
    const unlocked = withPin.filter(c => new Date(c.locked_until) <= now);
    if (!unlocked.length) fail(429, 'Too many tries. Wait 15 minutes.');
    const matchedIds = [];
    for (const c of unlocked) {
      const fails = c.fails + 1;
      const [claimed] = await db('PATCH', `customers?id=eq.${c.id}&fails=eq.${c.fails}`,
        { fails: fails % 5, locked_until: new Date(fails >= 5 ? now + 15 * 60e3 : 0).toISOString() });
      if (!claimed) continue;
      if (checkPin(pin, c.pin_hash)) {
        await db('PATCH', `customers?id=eq.${c.id}`, { fails: 0, locked_until: new Date(0).toISOString() });
        matchedIds.push(c.id);
      }
    }
    if (!matchedIds.length) fail(403, wrong);
    const cards = await loadCustomerCards(matchedIds);
    return {
      customerSession: makeCustomerSession(matchedIds),
      name: cards[0]?.card.name ?? '',
      cards
    };
  },
  async customerDashboard(b) {
    const ids = readCustomerSession(b.customerSession) ?? fail(401, 'Please log in again.');
    const cards = await loadCustomerCards(ids);
    if (!cards.length) fail(401, 'Please log in again.');
    return { name: cards[0].card.name, cards };
  },
  async customerChangePin(b) {
    const ids = readCustomerSession(b.customerSession) ?? fail(401, 'Please log in again.');
    const currentPin = String(b.currentPin ?? '');
    if (!/^\d{4,6}$/.test(currentPin)) fail(403, 'Current PIN is incorrect.');
    const newPin = customerPinOk(b.newPin);
    const rows = await db('GET', `customers?id=in.(${ids.join(',')})&select=id,pin_hash`);
    const matched = rows.filter(c => c.pin_hash && checkPin(currentPin, c.pin_hash));
    if (!matched.length) fail(403, 'Current PIN is incorrect.');
    const nextHash = hashPin(newPin);
    const resetLock = new Date(0).toISOString();
    for (const c of matched) {
      await db('PATCH', `customers?id=eq.${c.id}`, {
        pin_hash: nextHash,
        fails: 0,
        locked_until: resetLock
      });
    }
    return { updated: matched.length };
  },
  async resetCustomerPin(b) {
    const isAdmin = b.adminSession !== undefined && b.adminSession !== null && b.adminSession !== '';
    let shop;
    if (isAdmin) {
      if (!readAdminSession(b.adminSession)) fail(401, 'Please log in again.');
      shop = await one(`shops?slug=eq.${slugOk(b.slug)}`) ?? fail(404, 'Shop not found.');
    } else {
      const shopId = readSession(b.session) ?? fail(401, 'Please log in again.');
      shop = await one(`shops?id=eq.${shopId}`) ?? fail(401, 'Please log in again.');
    }
    const newPin = customerPinOk(b.newPin);
    const id = uuidOk(b.customerId);
    const [updated] = await db('PATCH', `customers?id=eq.${id}&shop_id=eq.${shop.id}`, {
      pin_hash: hashPin(newPin),
      fails: 0,
      locked_until: new Date(0).toISOString()
    });
    if (!updated) fail(404, 'Customer not found.');
    return { updated: updated.id, name: updated.name };
  },
  async card(b) {
    const customer = await one(`customers?token=eq.${tokenOk(b.token)}`) ?? fail(404, 'Card not found.');
    const shop = await one(`shops?id=eq.${customer.shop_id}`);
    return { shop: publicShop(shop), card: publicCard(customer) };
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
    const rows = await dbAll(`customers?shop_id=eq.${shopId}&select=id,name,email,phone,pin_hash,points,redeemed,last_points_at,created_at&order=created_at.desc,id.asc`);
    return { shop: publicShop(shop), customers: rows.map(formatCustomer) };
  },
  async lookup(b) {
    const { shop, customer } = await staffCard(b);
    const waitMs = cooldownMin(shop) * 60e3 - (Date.now() - new Date(customer.last_points_at));
    return {
      shop: publicShop(shop),
      card: publicCard(customer),
      cooldownMinutes: waitMs > 0 ? Math.ceil(waitMs / 60e3) : 0
    };
  },
  async updateRewards(b) {
    const isAdmin = b.adminSession !== undefined && b.adminSession !== null && b.adminSession !== '';
    let shop;
    if (isAdmin) {
      if (!readAdminSession(b.adminSession)) fail(401, 'Please log in again.');
      shop = await one(`shops?slug=eq.${slugOk(b.slug)}`) ?? fail(404, 'Shop not found.');
    } else {
      const shopId = readSession(b.session) ?? fail(401, 'Please log in again.');
      shop = await one(`shops?id=eq.${shopId}`) ?? fail(401, 'Please log in again.');
    }
    if (!isAdmin) {
      const nextAt = nextRewardUpdate(shop);
      if (nextAt) fail(429, `Rewards can only be updated once per month. Next update available on ${fmtDate(nextAt)}.`);
    }
    const patch = parseRewardConfig(shopProgram(shop), b);
    if (!isAdmin) patch.rewards_updated_at = new Date().toISOString();
    const guard = isAdmin
      ? `shops?id=eq.${shop.id}`
      : shop.rewards_updated_at
        ? `shops?id=eq.${shop.id}&rewards_updated_at=eq.${encodeURIComponent(shop.rewards_updated_at)}`
        : `shops?id=eq.${shop.id}&rewards_updated_at=is.null`;
    const [updated] = await db('PATCH', guard, patch);
    if (!updated) fail(409, 'Rewards were just updated. Please refresh.');
    return { shop: publicShop(updated) };
  },
  async updateLogo(b) {
    const isAdmin = b.adminSession !== undefined && b.adminSession !== null && b.adminSession !== '';
    let shop;
    if (isAdmin) {
      if (!readAdminSession(b.adminSession)) fail(401, 'Please log in again.');
      shop = await one(`shops?slug=eq.${slugOk(b.slug)}`) ?? fail(404, 'Shop not found.');
    } else {
      const shopId = readSession(b.session) ?? fail(401, 'Please log in again.');
      shop = await one(`shops?id=eq.${shopId}`) ?? fail(401, 'Please log in again.');
    }
    if (!b.logo) fail(400, 'Upload a shop logo or banner image.');
    const oldPath = shop.logo_path;
    const newPath = await uploadLogo(shop.slug, b.logo);
    let updated;
    try {
      [updated] = await db('PATCH', `shops?id=eq.${shop.id}`, { logo_path: newPath });
    } catch (e) {
      await deleteLogo(newPath);
      throw e;
    }
    if (!updated) {
      await deleteLogo(newPath);
      fail(404, 'Shop not found.');
    }
    if (oldPath && oldPath !== newPath) await deleteLogo(oldPath);
    return { shop: publicShop(updated) };
  },
  async getAbout() {
    const row = await one('site_settings?key=eq.about_developer');
    return { about: row?.value ?? '' };
  },
  async updateAbout(b) {
    requireAdmin(b);
    const value = String(b.about ?? '').trim();
    if (value.length > 1000) fail(400, 'About developer text must be up to 1,000 characters.');
    const existing = await one('site_settings?key=eq.about_developer');
    const now = new Date().toISOString();
    const [row] = existing
      ? await db('PATCH', 'site_settings?key=eq.about_developer', { value, updated_at: now })
      : await db('POST', 'site_settings', { key: 'about_developer', value, updated_at: now });
    return { about: row.value };
  },
  async addPoints(b) {
    const { shop, customer } = await staffCard(b);
    const isStamps = shopProgram(shop) === 'stamps';
    const cd = cooldownMin(shop);
    if (Date.now() - new Date(customer.last_points_at) < cd * 60e3) {
      fail(429, isStamps ? `Already stamped. Wait ${cd} minutes.` : `Points were just added. Wait ${cd} minute.`);
    }
    if (isStamps) {
      if (customer.points >= shop.goal) fail(409, 'Card is full. Redeem the reward first.');
      return result(shop, await change(customer, { points: customer.points + 1, last_points_at: new Date().toISOString() }));
    }
    const amount = Number(b.amount);
    if (!Number.isInteger(amount) || amount < 1 || amount > MAX_POINTS_PER_AWARD) {
      fail(400, `Enter points to add (1 to ${MAX_POINTS_PER_AWARD.toLocaleString()}).`);
    }
    return result(shop, await change(customer, { points: customer.points + amount, last_points_at: new Date().toISOString() }));
  },
  async redeem(b) {
    const { shop, customer } = await staffCard(b);
    if (shopProgram(shop) === 'stamps') {
      if (customer.points < shop.goal) fail(409, `Not full yet: ${customer.points}/${shop.goal}.`);
      return result(shop, await change(customer, { points: 0, redeemed: customer.redeemed + 1 }), {
        redeemedReward: { id: 'default', name: shop.reward, cost: shop.goal }
      });
    }
    const rewards = normalizeRewards(shop);
    const tier = b.rewardId ? rewards.find(r => r.id === b.rewardId) : rewards[0];
    if (!tier) fail(404, 'Reward not found.');
    if (customer.points < tier.cost) {
      fail(409, `Not enough points for "${tier.name}": ${customer.points}/${tier.cost} pts.`);
    }
    return result(shop, await change(customer, { points: customer.points - tier.cost, redeemed: customer.redeemed + 1 }), {
      redeemedReward: tier
    });
  }
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method !== 'POST') fail(405, 'POST only.');
    const body = req.body ?? {};
    if (!Object.hasOwn(actions, body.action)) fail(400, 'Unknown action.');
    if (!process.env.SUPABASE_URL || !process.env.SESSION_SECRET || !process.env.ADMIN_CODE) fail(500, 'Server settings are missing.');
    res.status(200).json(await actions[body.action](body));
  } catch (e) {
    if (!e.status) console.error(e.message);
    res.status(e.status ?? 500).json({ error: e.status ? e.message : 'Something went wrong. Try again.' });
  }
}
