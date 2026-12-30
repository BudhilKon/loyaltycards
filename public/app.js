export const $ = id => document.getElementById(id);
export const say = m => { $('msg').textContent = m; };
export async function api(action, data) {
  const r = await fetch('/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...data }) });
  const j = await r.json().catch(() => ({ error: 'Server error.' }));
  if (!r.ok) throw new Error(j.error);
  return j;
}
export const isStamps = shop => shop?.programType === 'stamps';
export const fmtPts = n => `${Number(n ?? 0).toLocaleString()} pts`;
export const fmtBalance = (n, shop) => isStamps(shop) ? `${Number(n ?? 0)}/${shop.goal}` : fmtPts(n);
export const shopRewardsSummary = shop => {
  if (isStamps(shop)) return `${shop.goal} stamps = ${shop.reward}`;
  const list = shop.rewards?.length ? shop.rewards : [{ name: shop.reward, cost: shop.goal }];
  if (list.length === 1) return `${list[0].cost.toLocaleString()} pts = ${list[0].name}`;
  return `${list.length} rewards · from ${list[0].cost.toLocaleString()} pts`;
};
export const shopRewards = shop => {
  if (isStamps(shop)) return [{ id: 'default', name: shop.reward, cost: shop.goal }];
  if (Array.isArray(shop.rewards) && shop.rewards.length) return [...shop.rewards].sort((a, b) => a.cost - b.cost);
  return [{ id: 'default', name: shop.reward, cost: shop.goal }];
};
export const isToday = d => {
  if (!d) return false;
  const a = new Date(d), b = new Date();
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
};
export const isAlmostReady = (c, shop) => {
  const goal = shop.goal;
  if (c.points <= 0 || c.points >= goal) return false;
  return isStamps(shop) ? (goal - c.points) <= 2 : (c.points / goal) >= 0.75;
};
const withinDays = (d, days) => Boolean(d) && (Date.now() - Date.parse(d)) <= days * 86400e3;
export function filterAndSortCustomers(customers, shop, opts) {
  const goal = shop.goal;
  const q = (opts.query ?? '').trim().toLowerCase();
  const minP = opts.minPoints !== '' && opts.minPoints != null ? Number(opts.minPoints) : null;
  const maxP = opts.maxPoints !== '' && opts.maxPoints != null ? Number(opts.maxPoints) : null;
  const filtered = customers.filter(c => {
    if (q && !c.name.toLowerCase().includes(q) && !(c.phone ?? '').toLowerCase().includes(q) && !(c.email ?? '').toLowerCase().includes(q)) return false;
    if (opts.progress === 'ready' && c.points < goal) return false;
    if (opts.progress === 'almost' && !isAlmostReady(c, shop)) return false;
    if (opts.progress === 'building' && (c.points <= 0 || c.points >= goal || isAlmostReady(c, shop))) return false;
    if (opts.progress === 'empty' && c.points > 0) return false;
    if (opts.redeemed === 'yes' && c.redeemed <= 0) return false;
    if (opts.redeemed === 'no' && c.redeemed > 0) return false;
    if (opts.lastPoints === 'today' && !isToday(c.lastPoints)) return false;
    if (opts.lastPoints === '7d' && !withinDays(c.lastPoints, 7)) return false;
    if (opts.lastPoints === '30d' && !withinDays(c.lastPoints, 30)) return false;
    if (opts.lastPoints === 'inactive' && c.lastPoints && withinDays(c.lastPoints, 30)) return false;
    if (opts.lastPoints === 'never' && c.lastPoints) return false;
    if (opts.joined === 'today' && !isToday(c.joined)) return false;
    if (opts.joined === '7d' && !withinDays(c.joined, 7)) return false;
    if (opts.joined === '30d' && !withinDays(c.joined, 30)) return false;
    if (minP !== null && c.points < minP) return false;
    if (maxP !== null && c.points > maxP) return false;
    return true;
  });
  const ts = d => d ? Date.parse(d) : null;
  const cmpName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  const sorters = {
    newest: (a, b) => Date.parse(b.joined) - Date.parse(a.joined),
    oldest: (a, b) => Date.parse(a.joined) - Date.parse(b.joined),
    name_asc: cmpName,
    name_desc: (a, b) => cmpName(b, a),
    points_desc: (a, b) => (b.points - a.points) || cmpName(a, b),
    points_asc: (a, b) => (a.points - b.points) || cmpName(a, b),
    closest: (a, b) => ((goal - a.points) - (goal - b.points)) || ((ts(b.lastPoints) ?? 0) - (ts(a.lastPoints) ?? 0)),
    redeemed_desc: (a, b) => (b.redeemed - a.redeemed) || (b.points - a.points) || cmpName(a, b),
    earned_desc: (a, b) => (ts(b.lastPoints) ?? -1) - (ts(a.lastPoints) ?? -1),
    earned_asc: (a, b) => (ts(a.lastPoints) ?? -1) - (ts(b.lastPoints) ?? -1)
  };
  return [...filtered].sort(sorters[opts.sort] ?? sorters.newest);
}
export function dots(el, n, goal) {
  el.replaceChildren(...Array.from({ length: goal }, (_, i) => {
    const d = document.createElement('div');
    d.className = i < n ? 'dot on' : 'dot';
    d.textContent = i < n ? '★' : '';
    return d;
  }));
}
export async function readImageAsDataUrl(file) {
  if (!file) throw new Error('Choose an image file.');
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    throw new Error('Upload a PNG, JPG, WebP, or GIF image.');
  }
  const rawUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read that image.'));
    reader.readAsDataURL(file);
  });
  // Keep small files & GIFs intact; resize/compress large photos for fast uploads and minimal storage.
  if (file.type === 'image/gif' || file.size <= 700 * 1024) {
    if (file.size > 2 * 1024 * 1024) throw new Error('GIF must be under 2 MB.');
    return rawUrl;
  }
  const img = await new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('Could not load that image.'));
    i.src = rawUrl;
  });
  const maxDim = 1200;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const outType = file.type === 'image/png' ? 'image/webp' : 'image/jpeg';
  const compressed = canvas.toDataURL(outType, 0.85);
  return compressed.length < rawUrl.length ? compressed : rawUrl;
}
export const isDarkColor = hex => {
  const n = parseInt(String(hex).slice(1), 16);
  if (Number.isNaN(n)) return true;
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) < 55;
};
export function renderProgressChart(bodyEl, avgEl, customers, shop, activeProgress, onSelect) {
  const total = customers.length;
  const stamps = isStamps(shop);
  if (!total) {
    avgEl.textContent = '';
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.style.margin = '8px 0 0';
    empty.textContent = 'Chart will appear once customers join.';
    bodyEl.replaceChildren(empty);
    return;
  }
  const avgRaw = customers.reduce((n, c) => n + c.points, 0) / total;
  avgEl.textContent = stamps
    ? `Avg ${avgRaw.toFixed(1)}/${shop.goal} stamps`
    : `Avg ${Math.round(avgRaw).toLocaleString()}/${shop.goal.toLocaleString()} pts`;
  const accent = isDarkColor(shop.color) ? '#93c5fd' : shop.color;
  const stages = [
    { key: 'ready', label: 'Reward ready', color: '#8be296', count: customers.filter(c => c.points >= shop.goal).length },
    { key: 'almost', label: 'Almost ready', color: '#f0c05a', count: customers.filter(c => isAlmostReady(c, shop)).length },
    { key: 'building', label: 'In progress', color: accent, count: customers.filter(c => c.points > 0 && c.points < shop.goal && !isAlmostReady(c, shop)).length },
    { key: 'empty', label: stamps ? 'No stamps' : 'No points', color: '#6b7280', count: customers.filter(c => c.points === 0).length }
  ];
  const stacked = document.createElement('div');
  stacked.className = 'stacked-bar';
  stacked.setAttribute('role', 'img');
  stacked.setAttribute('aria-label', stages.map(s => `${s.label}: ${s.count}`).join(', '));
  for (const s of stages) {
    if (!s.count) continue;
    const seg = document.createElement('span');
    seg.style.width = `${(s.count / total) * 100}%`;
    seg.style.background = s.color;
    stacked.append(seg);
  }
  const rows = document.createElement('div');
  rows.className = 'chart-rows';
  for (const s of stages) {
    const pct = Math.round((s.count / total) * 100);
    const active = activeProgress === s.key;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chart-row';
    btn.setAttribute('aria-pressed', String(active));
    btn.setAttribute('aria-label', `Filter by ${s.label}: ${s.count} customer${s.count === 1 ? '' : 's'}, ${pct} percent`);
    const label = document.createElement('span');
    label.className = 'chart-label';
    const dot = document.createElement('span');
    dot.className = 'chart-dot';
    dot.style.background = s.color;
    const text = document.createElement('span');
    text.textContent = s.label;
    label.append(dot, text);
    const track = document.createElement('span');
    track.className = 'chart-track';
    const fill = document.createElement('span');
    fill.className = 'chart-fill';
    fill.style.display = 'block';
    fill.style.width = `${pct}%`;
    fill.style.background = s.color;
    track.append(fill);
    const val = document.createElement('span');
    val.className = 'chart-val';
    val.textContent = `${s.count} (${pct}%)`;
    btn.append(label, track, val);
    btn.onclick = () => onSelect(active ? 'any' : s.key);
    rows.append(btn);
  }
  bodyEl.replaceChildren(stacked, rows);
}
export function buildCustomerCard(c, shop, dayFn, extraEl = null) {
  const stamps = isStamps(shop);
  const rewards = shopRewards(shop);
  const unlocked = rewards.filter(r => c.points >= r.cost).length;
  const full = unlocked >= 1;
  const li = document.createElement('li');
  li.className = 'shop-card';
  const head = document.createElement('div');
  head.className = 'row-between';
  const name = document.createElement('strong');
  name.textContent = c.name;
  const status = document.createElement('span');
  if (full) {
    status.className = 'pill-ready';
    if (stamps) status.textContent = `${c.points}/${shop.goal} · Reward ready`;
    else if (rewards.length > 1) status.textContent = `${fmtPts(c.points)} · ${unlocked} reward${unlocked === 1 ? '' : 's'} unlocked`;
    else {
      const mult = Math.floor(c.points / shop.goal);
      status.textContent = `${fmtPts(c.points)} · ${mult > 1 ? `${mult}× ` : ''}Reward ready`;
    }
  } else {
    status.className = 'badge';
    status.textContent = stamps ? `${c.points}/${shop.goal}` : `${c.points.toLocaleString()}/${shop.goal.toLocaleString()} pts`;
  }
  head.append(name, status);
  const bar = document.createElement('div');
  bar.className = 'progress';
  const fill = document.createElement('div');
  const target = !stamps ? (rewards.find(r => c.points < r.cost)?.cost ?? shop.goal) : shop.goal;
  fill.style.width = `${Math.min(100, Math.round((c.points / target) * 100))}%`;
  fill.style.background = full ? '#8be296' : (isDarkColor(shop.color) ? '#f4f4f4' : shop.color);
  bar.append(fill);
  const email = document.createElement('small');
  email.textContent = `Email: ${c.email || 'not provided'}`;
  const phone = document.createElement('small');
  phone.textContent = `Phone: ${c.phone || 'not provided'}`;
  const info = document.createElement('small');
  const lastLabel = stamps ? 'Last stamp' : 'Last earned';
  info.textContent = `${lastLabel}: ${dayFn(c.lastPoints)} · Joined: ${dayFn(c.joined)} · Redeemed: ${c.redeemed}`;
  li.append(head, bar, email, phone, info);
  if (extraEl) li.append(extraEl);
  return li;
}
export function renderRewardsTierList(el, shop, balance = null, onRedeem = null) {
  const list = shopRewards(shop);
  el.replaceChildren(...list.map(r => {
    const row = document.createElement('div');
    const unlocked = balance !== null && balance >= r.cost;
    row.className = `reward-tier${unlocked ? ' unlocked' : ''}`;
    const info = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = r.name;
    const cost = document.createElement('small');
    cost.textContent = balance === null
      ? `${r.cost.toLocaleString()} pts`
      : unlocked
      ? `${r.cost.toLocaleString()} pts · ${fmtPts(balance - r.cost)} kept after redeeming`
      : `${r.cost.toLocaleString()} pts · ${(r.cost - balance).toLocaleString()} pts to go`;
    info.append(name, cost);
    row.append(info);
    if (onRedeem) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn-sm${unlocked ? ' btn-ready' : ' btn-secondary'}`;
      btn.textContent = unlocked ? `Redeem (-${r.cost.toLocaleString()})` : 'Locked';
      btn.disabled = !unlocked;
      btn.onclick = () => onRedeem(r);
      row.append(btn);
    } else if (balance !== null) {
      const tag = document.createElement('span');
      tag.className = unlocked ? 'pill-ready' : 'badge';
      tag.textContent = unlocked ? 'Ready' : `${(r.cost - balance).toLocaleString()} left`;
      row.append(tag);
    }
    return row;
  }));
}
export function applyDashboardLabels(shop) {
  const stamps = isStamps(shop);
  $('statBalanceLabel').textContent = stamps ? 'Active stamps' : 'Active points';
  $('chartTitle').textContent = stamps ? 'Stamp progress breakdown' : 'Points progress breakdown';
  $('filterToday').textContent = stamps ? 'Stamped today' : 'Earned today';
  $('sortPointsDesc').textContent = stamps ? 'Sort: Most stamps' : 'Sort: Most points';
  $('sortPointsAsc').textContent = stamps ? 'Sort: Fewest stamps' : 'Sort: Fewest points';
  $('sortEarnedDesc').textContent = stamps ? 'Sort: Recently stamped' : 'Sort: Recently earned';
  $('sortEarnedAsc').textContent = stamps ? 'Sort: Least recently stamped' : 'Sort: Least recently earned';
  $('fLastPointsLabel').textContent = stamps ? 'Last stamp' : 'Last earned';
  $('fLastPointsNever').textContent = stamps ? 'Never stamped' : 'Never earned';
  $('fRangeLabel').textContent = stamps ? 'Stamps range' : 'Points range';
  $('fProgress').options[4].textContent = stamps ? 'Empty card (0 stamps)' : 'No points (0 pts)';
  if (stamps) {
    $('fProgress').options[1].textContent = `Reward ready (${shop.goal}/${shop.goal})`;
    $('fProgress').options[2].textContent = shop.goal <= 2 ? 'Almost ready (1 left)' : 'Almost ready (1–2 left)';
    $('fProgress').options[3].textContent = shop.goal > 3 ? `In progress (1–${shop.goal - 3})` : 'In progress';
    $('fMinPoints').max = shop.goal;
    $('fMaxPoints').max = shop.goal;
  } else {
    const minAlmost = Math.max(1, Math.ceil(shop.goal * 0.75));
    $('fProgress').options[1].textContent = `Reward ready (${shop.goal.toLocaleString()}+ pts)`;
    $('fProgress').options[2].textContent = minAlmost < shop.goal ? `Almost ready (${minAlmost}–${shop.goal - 1} pts)` : 'Almost ready (75%+)';
    $('fProgress').options[3].textContent = minAlmost > 1 ? `In progress (1–${minAlmost - 1} pts)` : 'In progress';
    $('fMinPoints').removeAttribute('max');
    $('fMaxPoints').removeAttribute('max');
  }
}
