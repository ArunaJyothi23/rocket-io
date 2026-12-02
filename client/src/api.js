const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
export const apiUrl = (path) => `${BASE}${path}`;

async function call(method, url, body, headers = {}) {
  const r = await fetch(apiUrl(url), { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || `Request failed (${r.status})`); e.status = r.status; e.data = data; throw e; }
  return data;
}
export const api = {
  get: (u, h) => call('GET', u, null, h),
  post: (u, b) => call('POST', u, b),
  del: (u) => call('DELETE', u),
};
