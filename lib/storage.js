import crypto from 'node:crypto';

export const LOGO_BUCKET = 'shop-logos';
const MAX_BYTES = 2 * 1024 * 1024;
const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif'
};

const origin = () => new URL(process.env.SUPABASE_URL.trim()).origin;
const authHeaders = () => {
  const key = process.env.SUPABASE_SERVICE_KEY;
  const h = { apikey: key };
  if (key.startsWith('eyJ')) h.Authorization = `Bearer ${key}`;
  return h;
};

export const logoPublicUrl = path =>
  path ? `${origin()}/storage/v1/object/public/${LOGO_BUCKET}/${path}` : null;

function matchesMagic(buf, mime) {
  if (buf.length < 12) return false;
  if (mime === 'image/png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === 'image/webp') return buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  if (mime === 'image/gif') {
    const hdr = buf.toString('ascii', 0, 6);
    return hdr === 'GIF87a' || hdr === 'GIF89a';
  }
  return false;
}

export function parseLogoDataUrl(dataUrl) {
  const s = String(dataUrl ?? '').trim();
  const m = s.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw Object.assign(new Error('Upload a PNG, JPG, WebP, or GIF image.'), { status: 400 });
  const mime = m[1];
  const buffer = Buffer.from(m[2], 'base64');
  if (!buffer.length || buffer.length > MAX_BYTES) {
    throw Object.assign(new Error('Logo image must be under 2 MB.'), { status: 400 });
  }
  if (!matchesMagic(buffer, mime)) {
    throw Object.assign(new Error('Invalid image file. Upload a valid PNG, JPG, WebP, or GIF.'), { status: 400 });
  }
  return { mime, ext: MIME_EXT[mime], buffer };
}

export async function uploadLogo(slug, dataUrl) {
  const { mime, ext, buffer } = parseLogoDataUrl(dataUrl);
  const path = `${slug}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  const r = await fetch(`${origin()}/storage/v1/object/${LOGO_BUCKET}/${path}`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': mime, 'x-upsert': 'false' },
    body: buffer
  });
  if (!r.ok) {
    throw Object.assign(new Error(`Logo upload failed (${r.status}).`), { status: 502 });
  }
  return path;
}

export async function deleteLogo(path) {
  if (!path) return;
  const r = await fetch(`${origin()}/storage/v1/object/${LOGO_BUCKET}/${path}`, {
    method: 'DELETE',
    headers: authHeaders()
  });
  // 404 means it was already deleted; log unexpected failures without breaking callers.
  if (!r.ok && r.status !== 404) {
    console.error(`Failed to delete old logo "${path}": ${r.status}`);
  }
}
