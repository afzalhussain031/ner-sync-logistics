// Live weather from Open-Meteo (free, no key) converted into a 0..1 risk per city.
// Admins can simulate storms for demos (works fully offline).
import { NODES } from './graph.js';

let cache = { at: 0, data: null, source: 'none' };
const TTL = 15 * 60 * 1000;
const riskFrom = (precip, wind) => Math.min(1, precip / 10 + (wind > 50 ? 0.25 : wind > 35 ? 0.1 : 0));

export function resetWeatherCache() {
  cache = { at: 0, data: null, source: 'none' };
}

export async function getWeather(store) {
  if (process.env.DEMO_WEATHER === 'true') {
    const overrides = await store.col('weatherOverrides').find({ active: true });
    return { source: 'Demo weather (controlled conditions)', updatedAt: new Date().toISOString(), nodes: Object.fromEntries(Object.entries(NODES).map(([id,n]) => { const o = overrides.find(x => x.node === id); const precipitation = o?.precipitation ?? 0; return [id, { name: n.name, precipitation, wind: 0, temp: 24, risk: Math.round(riskFrom(precipitation, 0)*100)/100, simulated: true }]; })) };
  }
  const overrides = (await store.col('weatherOverrides').find()).filter((o) => o.active);
  if (!cache.data || Date.now() - cache.at > TTL) {
    const ids = Object.keys(NODES);
    const live = {};
    let source = 'open-meteo';
    try {
      const url = 'https://api.open-meteo.com/v1/forecast?current=precipitation,wind_speed_10m,temperature_2m' +
        '&latitude=' + ids.map((i) => NODES[i].lat).join(',') +
        '&longitude=' + ids.map((i) => NODES[i].lng).join(',');
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      const arr = Array.isArray(json) ? json : [json];
      ids.forEach((id, i) => {
        const c = arr[i]?.current || {};
        live[id] = { precipitation: c.precipitation ?? 0, wind: c.wind_speed_10m ?? 0, temp: c.temperature_2m ?? null };
      });
    } catch {
      source = 'unavailable (using clear-weather defaults)';
      ids.forEach((id) => (live[id] = { precipitation: 0, wind: 0, temp: null }));
    }
    cache = { at: Date.now(), data: live, source };
  }
  const out = {};
  for (const [id, w] of Object.entries(cache.data)) {
    const o = overrides.find((x) => x.node === id);
    const precipitation = o ? o.precipitation : w.precipitation;
    out[id] = {
      name: NODES[id].name, precipitation, wind: w.wind, temp: w.temp,
      risk: Math.round(riskFrom(precipitation, w.wind) * 100) / 100, simulated: !!o,
    };
  }
  return { source: cache.source, updatedAt: new Date(cache.at).toISOString(), nodes: out };
}

export async function nodeRiskMap(store) {
  const w = await getWeather(store);
  return Object.fromEntries(Object.entries(w.nodes).map(([k, v]) => [k, v.risk]));
}

// precipitation === null clears the simulation for that node
export async function simulate(store, node, precipitation) {
  const c = store.col('weatherOverrides');
  const ex = await c.findOne({ node });
  const patch = precipitation === null ? { active: false } : { precipitation: Number(precipitation), active: true };
  if (ex) await c.update(ex._id, patch);
  else if (precipitation !== null) await c.insert({ node, ...patch });
}
