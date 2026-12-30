import crypto from 'node:crypto';
import { logoPublicUrl } from './storage.js';
const env = process.env;
export const walletReady = () => Boolean(env.GOOGLE_ISSUER_ID && env.GOOGLE_SA_EMAIL && env.GOOGLE_PRIVATE_KEY);
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
function jwt(claims) {
  const data = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64(claims)}`;
  const key = env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n');
  return `${data}.${crypto.sign('RSA-SHA256', Buffer.from(data), key).toString('base64url')}`;
}
const classId = shop => `${env.GOOGLE_ISSUER_ID}.shop_${shop.id}`;
const objectId = c => `${env.GOOGLE_ISSUER_ID}.card_${c.id}`;
const balanceField = (shop, c) => shop.program_type === 'stamps'
  ? { label: 'Stamps', balance: { string: `${c.points}/${shop.goal}` } }
  : { label: 'Points', balance: { string: `${c.points} pts` } };
const rewardSummary = shop => {
  if (shop.program_type === 'stamps' || !Array.isArray(shop.rewards) || !shop.rewards.length) return shop.reward;
  return shop.rewards.map(r => `${r.cost} pts: ${r.name}`).join('\n');
};

export function saveUrl(shop, customer, origin) {
  const image = path => ({ sourceUri: { uri: `${origin}/${path}` } });
  const customLogo = logoPublicUrl(shop.logo_path);
  const logoImg = customLogo ? { sourceUri: { uri: customLogo } } : image('logo.png');
  const heroImg = customLogo ? { sourceUri: { uri: customLogo } } : image('hero.png');
  const loyaltyClass = {
    id: classId(shop), issuerName: shop.name, programName: `${shop.name} rewards`,
    programLogo: logoImg, heroImage: heroImg,
    hexBackgroundColor: shop.color, reviewStatus: 'UNDER_REVIEW'
  };
  const loyaltyObject = {
    id: objectId(customer), classId: classId(shop), state: 'ACTIVE',
    accountName: customer.name, accountId: customer.id.slice(0, 8),
    loyaltyPoints: balanceField(shop, customer),
    barcode: { type: 'QR_CODE', value: customer.token },
    textModulesData: [{ id: 'reward', header: 'Rewards', body: rewardSummary(shop) }]
  };
  const token = jwt({ iss: env.GOOGLE_SA_EMAIL, aud: 'google', typ: 'savetowallet', iat: Math.floor(Date.now() / 1000),
    origins: [origin], payload: { loyaltyClasses: [loyaltyClass], loyaltyObjects: [loyaltyObject] } });
  return `https://pay.google.com/gp/v/save/${token}`;
}

export async function updatePass(shop, customer) {
  if (!walletReady()) return;
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt({ iss: env.GOOGLE_SA_EMAIL, scope: 'https://www.googleapis.com/auth/wallet_object.issuer',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const t = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion })
  });
  if (!t.ok) throw new Error(`google auth ${t.status}`);
  const r = await fetch(`https://walletobjects.googleapis.com/walletobjects/v1/loyaltyObject/${objectId(customer)}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${(await t.json()).access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ loyaltyPoints: balanceField(shop, customer) })
  });
  // 404 means this customer never added the card to Google Wallet.
  if (!r.ok && r.status !== 404) throw new Error(`google wallet ${r.status}`);
}
