// The database returns at most 1,000 rows per request, so read long lists page by page.
// `path` must have a stable order, or rows can repeat or go missing between pages.
export async function dbAll(path) {
  const rows = [];
  for (;;) {
    const page = await db('GET', `${path}&limit=1000&offset=${rows.length}`);
    if (!page.length) return rows;
    rows.push(...page);
  }
}

export async function db(method, path, body) {
  const key = process.env.SUPABASE_SERVICE_KEY;
  const headers = { apikey: key, 'Content-Type': 'application/json', Prefer: 'return=representation' };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  // Use only the host, so a pasted trailing slash or /rest/v1 does no harm.
  const base = new URL(process.env.SUPABASE_URL.trim()).origin;
  const r = await fetch(`${base}/rest/v1/${path}`, { method, headers, body: body && JSON.stringify(body) });
  if (!r.ok) throw Object.assign(new Error(`database ${r.status}: ${await r.text()}`), { db: r.status });
  return r.json();
}
