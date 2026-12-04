// Cloudflare Workers の API との通信
import { API } from './config.js';

const base = String(API || '').replace(/\/+$/, '');
let token = null;
const TOKEN_RE = /^[0-9a-f]{16,128}$/i;
try { token = localStorage.getItem('taikai-token'); } catch (e) {}
if (!token) {
  token = [...crypto.getRandomValues(new Uint8Array(24))].map(x => x.toString(16).padStart(2, '0')).join('');
  try { localStorage.setItem('taikai-token', token); } catch (e) {}
}

async function call(path, body) {
  const r = await fetch(base + path, body ? {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ token, ...body })
  } : undefined);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error || String(r.status)); e.status = r.status; throw e; }
  return d;
}

function poll(fn, cb, ms) {
  let on = true, t = null;
  const tick = async () => {
    if (!on) return;
    try { const d = await fn(); if (on) cb(d); } catch (e) {} // 止めたあとに届いた応答は捨てる
    if (on) t = setTimeout(tick, document.hidden ? ms * 4 : ms);
  };
  tick();
  return () => { on = false; clearTimeout(t); };
}

let apiVer = null;
export const apiVersion = () => apiVer;
export async function init() {
  if (!base) return null;
  const h = await call('/health');
  apiVer = h.ver || null;
  return token;
}
// 主催者の引き継ぎ：この端末の鍵を書き出す・別の端末の鍵に置き換える
export const getToken = () => token;
export function setToken(t) {
  t = String(t || '').trim();
  if (!TOKEN_RE.test(t)) return false;
  try { localStorage.setItem('taikai-token', t); } catch (e) { return false; }
  token = t; return true;
}
export const watchOpenRooms = cb => poll(() => call('/rooms'), cb, 10000);
export const myRooms = () => call('/mine', {});
export const loadRoom = id => call('/load', { id }).catch(() => null);
export async function publish({ roomId, name, pass, titles, authors, open, startAt, endAt }) {
  return call('/save', { id: roomId || null, name, pass, titles, authors, open, startAt, endAt });
}
export const setOpen = (id, open) => call('/open', { id, open });
export const deleteRoom = id => call('/delete', { id });
export async function watchSubs(id, pass, cb) { return poll(() => call('/subs', { id }), cb, 5000); }
export async function enter(id, pass) {
  try { const d = await call('/enter', { id, pass }); return { key: pass, titles: d.titles, ids: d.ids || null, roster: d.roster || [], mine: d.mine, startAt: d.startAt, endAt: d.endAt, now: d.now }; }
  catch (e) { if (e.status === 403 || e.status === 404) return null; throw e; }
}
export const submit = (id, key, name, scores, ids) => call('/submit', { id, pass: key, name, scores, ids: ids || undefined });
