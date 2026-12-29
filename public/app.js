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
