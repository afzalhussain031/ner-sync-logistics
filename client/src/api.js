import { io } from 'socket.io-client';
import * as off from './offline.js';

// ---- network state (supports a manual "simulate signal loss" switch for demos) ----
export const net = { forceOffline: false };
export const syncState = { busy: false, message: '', lastAt: null, error: '' };
const cacheKey = path => 'cache:' + (savedUser()?.id || 'guest') + ':' + path;
const listeners = new Set();
export const onNet = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const notify = () => listeners.forEach((f) => f());
export function setForceOffline(v) { net.forceOffline = v; notify(); if (!v) syncNow(); }
export const isOffline = () => net.forceOffline || !navigator.onLine;

export const getToken = () => localStorage.getItem('token');
export const saveSession = (token, user) => { localStorage.setItem('token', token); localStorage.setItem('user', JSON.stringify(user)); };
export const clearSession = () => {
  localStorage.removeItem('token'); localStorage.removeItem('user'); closeSocket();
  net.forceOffline = false;
  Object.assign(syncState, { busy: false, message: '', lastAt: null, error: '' });
  window.dispatchEvent(new Event('session-ended'));
};
export const savedUser = () => { try { return JSON.parse(localStorage.getItem('user')); } catch { return null; } };

export class OfflineError extends Error {}

async function raw(method, path, body) {
  if (isOffline()) throw new OfflineError('You are offline');
  let res;
  try {
    res = await fetch('/api' + path, {
      signal: AbortSignal.timeout(20000),
      method,
      headers: { 'Content-Type': 'application/json', ...(getToken() ? { Authorization: 'Bearer ' + getToken() } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch { throw new OfflineError('Cannot reach server'); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && getToken()) { clearSession(); location.hash = '#/login'; }
  if (!res.ok) { const error = new Error(data.error || 'Request failed'); error.status = res.status; throw error; }
  return data;
}

// GET with offline fallback to the last good response.
export async function get(path) {
  try {
    const d = await raw('GET', path);
    try { localStorage.setItem(cacheKey(path), JSON.stringify(d)); } catch { /* quota */ }
    return d;
  } catch (e) {
    if (e instanceof OfflineError) {
      const c = localStorage.getItem(cacheKey(path));
      if (c) return JSON.parse(c);
    }
    throw e;
  }
}
export const post = (path, body) => raw('POST', path, body);

// POST that is stored in the outbox when offline and replayed on reconnect.
export async function postQueued(path, body = {}) {
  const payload = { ...body, at: Date.now(), operationId: crypto.randomUUID() };
  try { return await raw('POST', path, payload); }
  catch (e) {
    if (e instanceof OfflineError) { await off.addAction({ path, body: payload }); notify(); return { queued: true }; }
    throw e;
  }
}

export function patchCachedShipment(id, patch) {
  try {
    const list = JSON.parse(localStorage.getItem(cacheKey('/shipments')) || '[]');
    localStorage.setItem(cacheKey('/shipments'), JSON.stringify(list.map((s) => (s._id === id ? { ...s, ...patch } : s))));
  } catch { /* ignore */ }
}

// ---- burst synchronisation ----
let syncing = false;
export async function syncNow() {
  if (syncing || !getToken() || isOffline()) return { ok: false };
  syncing = true; syncState.busy = true; syncState.error = ''; notify();
  let uploaded = 0, replayed = 0;
  try {
    const actions = await off.allActions();
    for (const a of actions.filter(a => a.path === '/emergency')) { await raw('POST', a.path, a.body); await off.delAction(a.id); replayed++; }
    const points = (await off.allPoints()).sort((a, b) => a.ts - b.ts);
    while (points.length) {
      const batch = points.splice(0, 200);
      await raw('POST', '/tracking/batch', { points: batch });
      await off.delPoints(batch.map((p) => p.clientId)); uploaded += batch.length;
    }
    for (const a of await off.allActions()) {
      await raw('POST', a.path, a.body);
      await off.delAction(a.id); replayed++;
    }
    if (uploaded || replayed) { syncState.lastAt = Date.now(); syncState.message = `Sync complete — ${uploaded} GPS points and ${replayed} actions uploaded`; window.dispatchEvent(new Event('sync-complete')); }
    return { ok: true };
  } catch (e) { syncState.error = 'Sync paused: ' + e.message + '. Saved items remain on this device; retry when ready.'; return { ok: false }; }
  finally { syncing = false; syncState.busy = false; notify(); }
}
window.addEventListener('online', () => { notify(); syncNow(); });
window.addEventListener('offline', notify);
setInterval(() => { if (!isOffline()) syncNow(); }, 15000);

// ---- live updates (WebSocket) ----
let socket = null;
export function connectSocket() {
  if (socket || !getToken()) return;
  socket = io({ auth: { token: getToken() } });
}
export function closeSocket() { socket?.close(); socket = null; }
export function onLive(event, fn) {
  connectSocket();
  socket?.on(event, fn);
  return () => socket?.off(event, fn);
}
