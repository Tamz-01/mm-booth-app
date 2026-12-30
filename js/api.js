import { DB_URL, DB_KEY } from './config.js';

// Calls one database function.
// Throws {retry:true} when it is worth sending again (no internet, server busy),
// {retry:false} when the server refused the data itself.
export async function rpc(fn, args = {}) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 20000);
  try {
    const r = await fetch(`${DB_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: DB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal: stop.signal,
      cache: 'no-store',
    });
    if (r.ok) return await r.json();
    throw Object.assign(new Error(`HTTP ${r.status}`), { retry: ![400, 409, 422].includes(r.status) });
  } catch (e) {
    if (e.retry === undefined) e.retry = true;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export const uuid = () => crypto.randomUUID ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c =>
    (+c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> +c / 4).toString(16));

export const store = {
  get(k, fallback = null) {
    try { const v = localStorage.getItem('mm.' + k); return v === null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  // Returns false when the phone could not keep the data (storage full or blocked).
  set(k, v) {
    try { localStorage.setItem('mm.' + k, JSON.stringify(v)); return true; } catch { return false; }
  },
  del(k) { try { localStorage.removeItem('mm.' + k); } catch { /* nothing to remove */ } },
};
