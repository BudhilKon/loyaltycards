import { isStamps, isAlmostReady, isDarkColor, fmtPts, shopRewards } from '/app.js';

const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Smooth animated count-up for numeric KPI values
export function animateNumber(el, target, format = n => n.toLocaleString(), duration = 420) {
  const end = Number(target ?? 0);
  const start = Number(el.dataset.val ?? 0);
  el.dataset.val = String(end);
  if (reduceMotion() || start === end || !Number.isFinite(end)) {
    el.textContent = format(end);
    return;
  }
  const t0 = performance.now();
  const tick = now => {
    const p = Math.min(1, (now - t0) / duration);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = format(Math.round(start + (end - start) * eased));
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// Interactive SVG Circular Progress Ring Gauge
export function renderRingGauge(container, { value, max, color, label, sublabel, size = 148, stroke = 11 }) {
  const pct = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - pct);
  const ns = 'http://www.w3.org/2000/svg';

  const wrap = document.createElement('div');
  wrap.className = 'ring-wrap';
  wrap.style.width = `${size}px`;
  wrap.style.height = `${size}px`;

  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('class', 'ring-svg');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${label} ${sublabel ?? ''} (${Math.round(pct * 100)}%)`.trim());

  const track = document.createElementNS(ns, 'circle');
  track.setAttribute('cx', size / 2);
  track.setAttribute('cy', size / 2);
  track.setAttribute('r', r);
  track.setAttribute('fill', 'none');
  track.setAttribute('stroke', 'rgba(255,255,255,0.09)');
  track.setAttribute('stroke-width', stroke);

  const arc = document.createElementNS(ns, 'circle');
  arc.setAttribute('cx', size / 2);
  arc.setAttribute('cy', size / 2);
  arc.setAttribute('r', r);
  arc.setAttribute('fill', 'none');
  arc.setAttribute('stroke', color);
  arc.setAttribute('stroke-width', stroke);
  arc.setAttribute('stroke-linecap', 'round');
  arc.setAttribute('stroke-dasharray', String(circ));
  arc.setAttribute('stroke-dashoffset', reduceMotion() ? String(offset) : String(circ));
  arc.style.transition = 'stroke-dashoffset 0.7s cubic-bezier(0.2, 0.7, 0.2, 1), stroke 0.25s ease';
  if (pct >= 1) arc.style.filter = 'drop-shadow(0 0 8px rgba(139, 226, 150, 0.45))';

  svg.append(track, arc);

  const center = document.createElement('div');
  center.className = 'ring-center';
  const mainEl = document.createElement('strong');
  mainEl.textContent = label;
  center.append(mainEl);
  if (sublabel) {
    const subEl = document.createElement('span');
    subEl.textContent = sublabel;
    center.append(subEl);
  }

  wrap.append(svg, center);
  container.replaceChildren(wrap);

  if (!reduceMotion()) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      arc.setAttribute('stroke-dashoffset', String(offset));
    }));
  }
}

// Dual interactive chart widget: Stage Donut + Distribution Histogram (both clickable to filter!)
export function renderInteractiveCharts(bodyEl, avgEl, customers, shop, opts, handlers) {
  const total = customers.length;
  const stamps = isStamps(shop);
  if (!total) {
    avgEl.textContent = '';
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.style.margin = '8px 0 0';
    empty.textContent = 'Interactive charts will appear once customers join.';
    bodyEl.replaceChildren(empty);
    return;
  }

  const avgRaw = customers.reduce((n, c) => n + c.points, 0) / total;
  avgEl.textContent = stamps
    ? `Avg ${avgRaw.toFixed(1)}/${shop.goal} stamps`
    : `Avg ${Math.round(avgRaw).toLocaleString()}/${shop.goal.toLocaleString()} pts`;

  const mode = bodyEl.dataset.chartMode || 'donut';
  const tabs = document.createElement('div');
  tabs.className = 'seg-tabs';
  tabs.setAttribute('role', 'tablist');
  for (const [key, label] of [['donut', 'Stage donut'], ['dist', 'Distribution']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.role = 'tab';
    b.setAttribute('aria-selected', String(mode === key));
    b.className = mode === key ? 'active' : '';
    b.textContent = label;
    b.onclick = () => {
      bodyEl.dataset.chartMode = key;
      renderInteractiveCharts(bodyEl, avgEl, customers, shop, opts, handlers);
    };
    tabs.append(b);
  }

  const content = document.createElement('div');
  if (mode === 'donut') {
    const accent = isDarkColor(shop.color) ? '#93c5fd' : shop.color;
    const stages = [
      { key: 'ready', label: 'Reward ready', color: '#8be296', count: customers.filter(c => c.points >= shop.goal).length },
      { key: 'almost', label: 'Almost ready', color: '#f0c05a', count: customers.filter(c => isAlmostReady(c, shop)).length },
      { key: 'building', label: 'In progress', color: accent, count: customers.filter(c => c.points > 0 && c.points < shop.goal && !isAlmostReady(c, shop)).length },
      { key: 'empty', label: stamps ? 'No stamps' : 'No points', color: '#6b7280', count: customers.filter(c => c.points === 0).length }
    ];

    const layout = document.createElement('div');
    layout.className = 'donut-layout';

    const size = 132, stroke = 16, r = (size - stroke) / 2, circ = 2 * Math.PI * r;
    const ns = 'http://www.w3.org/2000/svg';
    const donutWrap = document.createElement('div');
    donutWrap.className = 'ring-wrap';
    donutWrap.style.width = `${size}px`;
    donutWrap.style.height = `${size}px`;
    donutWrap.style.flex = 'none';

    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
    svg.setAttribute('class', 'ring-svg');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', stages.map(s => `${s.label}: ${s.count}`).join(', '));

    const center = document.createElement('div');
    center.className = 'ring-center';
    const cNum = document.createElement('strong');
    cNum.style.fontSize = '1.35rem';
    const cSub = document.createElement('span');
    const setCenter = (n, lbl) => { cNum.textContent = n; cSub.textContent = lbl; };
    const activeStage = stages.find(s => s.key === opts.progress);
    setCenter(activeStage ? String(activeStage.count) : String(total), activeStage ? activeStage.label : 'total');
    center.append(cNum, cSub);

    const bg = document.createElementNS(ns, 'circle');
    bg.setAttribute('cx', size / 2); bg.setAttribute('cy', size / 2); bg.setAttribute('r', r);
    bg.setAttribute('fill', 'none'); bg.setAttribute('stroke', 'rgba(255,255,255,0.06)'); bg.setAttribute('stroke-width', stroke);
    svg.append(bg);

    let acc = 0;
    const arcs = [];
    for (const s of stages) {
      if (!s.count) continue;
      const frac = s.count / total;
      const len = Math.max(0, frac * circ - 2);
      const seg = document.createElementNS(ns, 'circle');
      seg.setAttribute('cx', size / 2); seg.setAttribute('cy', size / 2); seg.setAttribute('r', r);
      seg.setAttribute('fill', 'none'); seg.setAttribute('stroke', s.color);
      seg.setAttribute('stroke-width', opts.progress === s.key ? stroke + 4 : stroke);
      seg.setAttribute('stroke-dasharray', `${len} ${circ}`);
      seg.setAttribute('stroke-dashoffset', String(-acc * circ));
      seg.style.cursor = 'pointer';
      seg.style.transition = 'stroke-width 0.2s ease, opacity 0.2s ease';
      if (opts.progress !== 'any' && opts.progress !== s.key) seg.style.opacity = '0.35';
      seg.onmouseenter = () => {
        setCenter(`${Math.round(frac * 100)}%`, s.label);
        seg.setAttribute('stroke-width', String(stroke + 4));
      };
      seg.onmouseleave = () => {
        setCenter(activeStage ? String(activeStage.count) : String(total), activeStage ? activeStage.label : 'total');
        seg.setAttribute('stroke-width', String(opts.progress === s.key ? stroke + 4 : stroke));
      };
      seg.onclick = () => handlers.onStage(opts.progress === s.key ? 'any' : s.key);
      svg.append(seg);
      arcs.push({ key: s.key, seg });
      acc += frac;
    }
    donutWrap.append(svg, center);

    const rows = document.createElement('div');
    rows.className = 'chart-rows';
    rows.style.flex = '1';
    rows.style.minWidth = '0';
    for (const s of stages) {
      const pct = Math.round((s.count / total) * 100);
      const active = opts.progress === s.key;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chart-row';
      btn.setAttribute('aria-pressed', String(active));
      btn.setAttribute('aria-label', `Filter by ${s.label}: ${s.count}, ${pct}%`);
      btn.onmouseenter = () => setCenter(`${pct}%`, s.label);
      btn.onmouseleave = () => setCenter(activeStage ? String(activeStage.count) : String(total), activeStage ? activeStage.label : 'total');

      const label = document.createElement('span');
      label.className = 'chart-label';
      const dot = document.createElement('span');
      dot.className = 'chart-dot';
      dot.style.background = s.color;
      const txt = document.createElement('span');
      txt.textContent = s.label;
      label.append(dot, txt);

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
      btn.onclick = () => handlers.onStage(active ? 'any' : s.key);
      rows.append(btn);
    }

    layout.append(donutWrap, rows);
    content.append(layout);
  } else {
    // Balance distribution histogram (clickable columns filter Min/Max range!)
    let buckets = [];
    if (stamps && shop.goal <= 12) {
      for (let i = 0; i <= shop.goal; i++) {
        buckets.push({
          label: String(i),
          min: i,
          max: i,
          full: i >= shop.goal,
          count: customers.filter(c => c.points === i).length
        });
      }
    } else {
      const g = stamps
        ? shop.goal
        : Math.max(shop.goal, ...shopRewards(shop).map(r => Number(r.cost) || 0));
      const q1 = Math.max(1, Math.round(g * 0.25));
      const q2 = Math.max(q1 + 1, Math.round(g * 0.5));
      const q3 = Math.max(q2 + 1, Math.round(g * 0.75));
      buckets = [
        ...(stamps
          ? [
              { label: '0', min: 0, max: 0, full: false, count: customers.filter(c => c.points === 0).length },
              { label: `1–${q1 - 1}`, min: 1, max: q1 - 1, full: false, count: customers.filter(c => c.points >= 1 && c.points <= q1 - 1).length }
            ]
          : [
              { label: `0–${q1 - 1}`, min: 0, max: q1 - 1, full: false, count: customers.filter(c => c.points >= 0 && c.points <= q1 - 1).length }
            ]),
        { label: `${q1}–${q2 - 1}`, min: q1, max: q2 - 1, full: false, count: customers.filter(c => c.points >= q1 && c.points <= q2 - 1).length },
        { label: `${q2}–${q3 - 1}`, min: q2, max: q3 - 1, full: false, count: customers.filter(c => c.points >= q2 && c.points <= q3 - 1).length },
        { label: `${q3}–${g - 1}`, min: q3, max: g - 1, full: false, almost: true, count: customers.filter(c => c.points >= q3 && c.points <= g - 1).length },
        { label: `${g}+`, min: g, max: '', full: true, count: customers.filter(c => c.points >= g).length }
      ].filter(b => b.max === '' || b.max >= b.min);
    }

    const maxCount = Math.max(1, ...buckets.map(b => b.count));
    const accent = isDarkColor(shop.color) ? '#93c5fd' : shop.color;
    const hint = document.createElement('p');
    hint.className = 'muted';
    hint.style.cssText = 'font-size:.8rem;margin:4px 0 10px';
    hint.textContent = `Tap any bar to filter customers by ${stamps ? 'stamp count' : 'points range'}.`;

    const grid = document.createElement('div');
    grid.className = 'hist-grid';
    grid.style.gridTemplateColumns = `repeat(${buckets.length}, 1fr)`;

    for (const b of buckets) {
      const isSelected = String(opts.minPoints) === String(b.min) && String(opts.maxPoints) === String(b.max);
      const col = document.createElement('button');
      col.type = 'button';
      col.className = `hist-col${isSelected ? ' active' : ''}`;
      col.setAttribute('aria-pressed', String(isSelected));
      col.setAttribute('aria-label', `${b.label} ${stamps ? 'stamps' : 'pts'}: ${b.count} customer${b.count === 1 ? '' : 's'}`);
      col.title = `${b.label} ${stamps ? 'stamps' : 'pts'}: ${b.count}`;

      const num = document.createElement('span');
      num.className = 'hist-count';
      num.textContent = String(b.count);

      const track = document.createElement('div');
      track.className = 'hist-track';
      const bar = document.createElement('div');
      bar.className = 'hist-bar';
      const h = b.count ? Math.max(10, Math.round((b.count / maxCount) * 100)) : 0;
      bar.style.height = `${h}%`;
      bar.style.background = b.full ? '#8be296' : (b.almost ? '#f0c05a' : accent);
      track.append(bar);

      const lbl = document.createElement('span');
      lbl.className = 'hist-label';
      lbl.textContent = b.label;

      col.append(num, track, lbl);
      col.onclick = () => handlers.onRange(isSelected ? '' : b.min, isSelected ? '' : b.max);
      grid.append(col);
    }
    content.append(hint, grid);
  }

  bodyEl.replaceChildren(tabs, content);
}

// Admin cross-shop interactive comparison bar chart
export function renderShopComparison(container, shops, onOpenShop) {
  if (shops.length < 1) { container.replaceChildren(); container.hidden = true; return; }
  container.hidden = false;
  const metric = container.dataset.metric || 'customers';
  const metrics = [
    ['customers', 'Customers', s => s.customerCount],
    ['balance', 'Balance', s => s.totalPoints],
    ['redeemed', 'Redeemed', s => s.totalRedeemed]
  ];
  const [, metricLabel, getter] = metrics.find(m => m[0] === metric) ?? metrics[0];
  const maxVal = Math.max(1, ...shops.map(getter));

  const head = document.createElement('div');
  head.className = 'row-between';
  const h2 = document.createElement('h2');
  h2.style.margin = '0';
  h2.textContent = 'Shop overview';
  const seg = document.createElement('div');
  seg.className = 'seg-tabs';
  seg.style.margin = '0';
  for (const [k, lbl] of metrics) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = k === metric ? 'active' : '';
    btn.textContent = lbl;
    btn.onclick = () => {
      container.dataset.metric = k;
      renderShopComparison(container, shops, onOpenShop);
    };
    seg.append(btn);
  }
  head.append(h2, seg);

  const rows = document.createElement('div');
  rows.className = 'chart-rows';
  rows.style.marginTop = '12px';
  for (const s of [...shops].sort((a, b) => getter(b) - getter(a))) {
    const v = getter(s);
    const pct = Math.round((v / maxVal) * 100);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chart-row';
    btn.setAttribute('aria-label', `Open ${s.name}: ${v} ${metricLabel}`);
    const lbl = document.createElement('span');
    lbl.className = 'chart-label';
    lbl.style.overflow = 'hidden';
    lbl.style.textOverflow = 'ellipsis';
    const dot = document.createElement('span');
    dot.className = 'chart-dot';
    dot.style.background = isDarkColor(s.color) ? '#f4f4f5' : s.color;
    const txt = document.createElement('span');
    txt.textContent = s.name;
    lbl.append(dot, txt);
    const track = document.createElement('span');
    track.className = 'chart-track';
    const fill = document.createElement('span');
    fill.className = 'chart-fill';
    fill.style.display = 'block';
    fill.style.width = `${pct}%`;
    fill.style.background = isDarkColor(s.color) ? '#93c5fd' : s.color;
    track.append(fill);
    const val = document.createElement('span');
    val.className = 'chart-val';
    val.textContent = metric === 'balance'
      ? (isStamps(s) ? `${v} stp` : `${v.toLocaleString()} pts`)
      : v.toLocaleString();
    btn.append(lbl, track, val);
    btn.onclick = () => onOpenShop(s.slug);
    rows.append(btn);
  }
  container.replaceChildren(head, rows);
}

// Celebratory micro confetti burst for rewards unlocked / redeemed
export function celebrate(originEl = null) {
  if (reduceMotion()) return;
  const rect = originEl?.getBoundingClientRect();
  const cx = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
  const cy = rect ? rect.top + rect.height / 2 : window.innerHeight * 0.35;
  const colors = ['#8be296', '#f0c05a', '#93c5fd', '#f4f4f5', '#f5c28b'];
  const layer = document.createElement('div');
  layer.className = 'confetti-layer';
  document.body.append(layer);
  for (let i = 0; i < 24; i++) {
    const p = document.createElement('span');
    p.className = 'confetti-bit';
    const angle = (Math.PI * 2 * i) / 24 + (Math.random() - 0.5) * 0.35;
    const dist = 55 + Math.random() * 95;
    p.style.left = `${cx}px`;
    p.style.top = `${cy}px`;
    p.style.background = colors[i % colors.length];
    p.style.setProperty('--tx', `${Math.round(Math.cos(angle) * dist)}px`);
    p.style.setProperty('--ty', `${Math.round(Math.sin(angle) * dist - 25)}px`);
    p.style.setProperty('--rot', `${Math.round((Math.random() - 0.5) * 420)}deg`);
    layer.append(p);
  }
  setTimeout(() => layer.remove(), 850);
}

// Interactive "Live Award Preview" helper text for points shops
export function formatAwardPreview(current, delta, shop) {
  const add = Number(delta);
  if (!Number.isInteger(add) || add < 1) return '';
  const next = current + add;
  const rewards = Array.isArray(shop.rewards) ? shop.rewards : [];
  const newlyUnlocked = rewards.filter(r => current < r.cost && next >= r.cost);
  const base = `Preview: ${fmtPts(current)} → ${fmtPts(next)} (+${add.toLocaleString()})`;
  return newlyUnlocked.length
    ? `${base} · Unlocks ${newlyUnlocked.map(r => r.name).join(', ')}!`
    : base;
}
