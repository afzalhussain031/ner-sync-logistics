import { useEffect, useState, useCallback } from 'react';

export const fmtEta = (min) => {
  if (min == null) return '—';
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
};
export const pct = (x) => (x == null ? '—' : Math.round(x * 100) + '%');
export const STATUS = {
  pending: 'Pending',
  assigned: 'Assigned',
  in_transit: 'In Transit',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};
export const EMERGENCY_TYPES = {
  breakdown: 'Vehicle Breakdown',
  landslide_trapped: 'Trapped by Landslide / Blockade',
  medical: 'Medical Emergency',
  accident: 'Road Accident',
  weather_alert: 'Extreme Weather Hazard',
};
export const confClass = (c) => (c >= 0.75 ? 'good' : c >= 0.5 ? 'warn' : 'bad');
export const when = (ts) => new Date(ts).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(16).slice(2));

// Load async data; returns {data, error, loading, reload}
export function useLoad(fn, deps = []) {
  const [state, set] = useState({ data: null, error: null, loading: true });
  const reload = useCallback(async () => {
    try { set((s) => ({ ...s, data: s.data, error: null, loading: s.data == null })); set({ data: await fn(), error: null, loading: false }); }
    catch (e) { set((s) => ({ data: s.data, error: e.message, loading: false })); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { reload(); window.addEventListener('sync-complete', reload); return () => window.removeEventListener('sync-complete', reload); }, [reload]);
  return { ...state, reload };
}

export const roadLabel = (edgeId, nodes) => edgeId.split('-').map((n) => nodes[n]?.name || n).join(' – ');
