export const $ = id => document.getElementById(id);
export const say = m => { $('msg').textContent = m; };
export async function api(action, data) {
  const r = await fetch('/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...data }) });
  const j = await r.json().catch(() => ({ error: 'Server error.' }));
  if (!r.ok) throw new Error(j.error);
  return j;
}
export function dots(el, n, goal) {
  el.replaceChildren(...Array.from({ length: goal }, (_, i) => {
    const d = document.createElement('div');
    d.className = i < n ? 'dot on' : 'dot';
    d.textContent = i < n ? '✂' : '';
    return d;
  }));
}
export const isToday = d => {
  if (!d) return false;
  const a = new Date(d), b = new Date();
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
};
export const isAlmostReady = (c, goal) => c.stamps > 0 && c.stamps < goal && (goal - c.stamps) <= 2;
const withinDays = (d, days) => Boolean(d) && (Date.now() - Date.parse(d)) <= days * 86400e3;
export function filterAndSortCustomers(customers, goal, opts) {
  const q = (opts.query ?? '').trim().toLowerCase();
  const minS = opts.minStamps !== '' && opts.minStamps != null ? Number(opts.minStamps) : null;
  const maxS = opts.maxStamps !== '' && opts.maxStamps != null ? Number(opts.maxStamps) : null;
  const filtered = customers.filter(c => {
    if (q && !c.name.toLowerCase().includes(q) && !(c.phone ?? '').toLowerCase().includes(q)) return false;
    if (opts.progress === 'ready' && c.stamps < goal) return false;
    if (opts.progress === 'almost' && !isAlmostReady(c, goal)) return false;
    if (opts.progress === 'building' && (c.stamps <= 0 || c.stamps >= goal || isAlmostReady(c, goal))) return false;
    if (opts.progress === 'active' && (c.stamps <= 0 || c.stamps >= goal)) return false;
    if (opts.progress === 'empty' && c.stamps > 0) return false;
    if (opts.redeemed === 'yes' && c.redeemed <= 0) return false;
    if (opts.redeemed === 'no' && c.redeemed > 0) return false;
    if (opts.lastStamp === 'today' && !isToday(c.lastStamp)) return false;
    if (opts.lastStamp === '7d' && !withinDays(c.lastStamp, 7)) return false;
    if (opts.lastStamp === '30d' && !withinDays(c.lastStamp, 30)) return false;
    if (opts.lastStamp === 'inactive' && c.lastStamp && withinDays(c.lastStamp, 30)) return false;
    if (opts.lastStamp === 'never' && c.lastStamp) return false;
    if (opts.joined === 'today' && !isToday(c.joined)) return false;
    if (opts.joined === '7d' && !withinDays(c.joined, 7)) return false;
    if (opts.joined === '30d' && !withinDays(c.joined, 30)) return false;
    if (minS !== null && c.stamps < minS) return false;
    if (maxS !== null && c.stamps > maxS) return false;
    return true;
  });
  const ts = d => d ? Date.parse(d) : null;
  const cmpName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  const sorters = {
    newest: (a, b) => Date.parse(b.joined) - Date.parse(a.joined),
    oldest: (a, b) => Date.parse(a.joined) - Date.parse(b.joined),
    name_asc: cmpName,
    name_desc: (a, b) => cmpName(b, a),
    stamps_desc: (a, b) => (b.stamps - a.stamps) || cmpName(a, b),
    stamps_asc: (a, b) => (a.stamps - b.stamps) || cmpName(a, b),
    closest: (a, b) => ((goal - a.stamps) - (goal - b.stamps)) || ((ts(b.lastStamp) ?? 0) - (ts(a.lastStamp) ?? 0)),
    redeemed_desc: (a, b) => (b.redeemed - a.redeemed) || (b.stamps - a.stamps) || cmpName(a, b),
    stamped_desc: (a, b) => (ts(b.lastStamp) ?? -1) - (ts(a.lastStamp) ?? -1),
    stamped_asc: (a, b) => (ts(a.lastStamp) ?? -1) - (ts(b.lastStamp) ?? -1)
  };
  return [...filtered].sort(sorters[opts.sort] ?? sorters.newest);
}
export const isDarkColor = hex => {
  const n = parseInt(String(hex).slice(1), 16);
  if (Number.isNaN(n)) return true;
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) < 55;
};
export function renderProgressChart(bodyEl, avgEl, customers, shop, activeProgress, onSelect) {
  const total = customers.length;
  if (!total) {
    avgEl.textContent = '';
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.style.margin = '8px 0 0';
    empty.textContent = 'Chart will appear once customers join.';
    bodyEl.replaceChildren(empty);
    return;
  }
  const avg = (customers.reduce((n, c) => n + c.stamps, 0) / total).toFixed(1);
  avgEl.textContent = `Avg ${avg}/${shop.goal} stamps`;
  const accent = isDarkColor(shop.color) ? '#93c5fd' : shop.color;
  const stages = [
    { key: 'ready', label: 'Reward ready', color: '#8be296', count: customers.filter(c => c.stamps >= shop.goal).length },
    { key: 'almost', label: 'Almost ready', color: '#f0c05a', count: customers.filter(c => isAlmostReady(c, shop.goal)).length },
    { key: 'building', label: 'In progress', color: accent, count: customers.filter(c => c.stamps > 0 && c.stamps < shop.goal && !isAlmostReady(c, shop.goal)).length },
    { key: 'empty', label: 'No stamps', color: '#6b7280', count: customers.filter(c => c.stamps === 0).length }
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
  const li = document.createElement('li');
  li.className = 'shop-card';
  const full = c.stamps >= shop.goal;
  const head = document.createElement('div');
  head.className = 'row-between';
  const name = document.createElement('strong');
  name.textContent = c.name;
  const status = document.createElement('span');
  if (full) {
    status.className = 'pill-ready';
    status.textContent = `${c.stamps}/${shop.goal} · Reward ready`;
  } else {
    status.className = 'badge';
    status.textContent = `${c.stamps}/${shop.goal}`;
  }
  head.append(name, status);
  const bar = document.createElement('div');
  bar.className = 'progress';
  const fill = document.createElement('div');
  fill.style.width = `${Math.min(100, Math.round((c.stamps / shop.goal) * 100))}%`;
  fill.style.background = full ? '#8be296' : (isDarkColor(shop.color) ? '#f4f4f4' : shop.color);
  bar.append(fill);
  const phone = document.createElement('small');
  phone.textContent = `Phone: ${c.phone || 'not provided'}`;
  const info = document.createElement('small');
  info.textContent = `Last stamp: ${dayFn(c.lastStamp)} · Joined: ${dayFn(c.joined)} · Redeemed: ${c.redeemed}`;
  li.append(head, bar, phone, info);
  if (extraEl) li.append(extraEl);
  return li;
}
