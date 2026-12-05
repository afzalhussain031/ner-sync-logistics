// North-Eastern Region road network + hazard/weather-aware routing (Dijkstra).
// Distances are approximate highway km; `terrain` (0-1) is landslide/hill exposure.
export const NODES = {
  GAU: { name: 'Guwahati', lat: 26.1445, lng: 91.7362 },
  SHL: { name: 'Shillong', lat: 25.5788, lng: 91.8933 },
  SIL: { name: 'Siliguri', lat: 26.7271, lng: 88.3953 },
  GTK: { name: 'Gangtok', lat: 27.3389, lng: 88.6065 },
  TEZ: { name: 'Tezpur', lat: 26.6528, lng: 92.7926 },
  JOR: { name: 'Jorhat', lat: 26.7509, lng: 94.2037 },
  DIB: { name: 'Dibrugarh', lat: 27.4728, lng: 94.912 },
  DMP: { name: 'Dimapur', lat: 25.9063, lng: 93.7276 },
  KOH: { name: 'Kohima', lat: 25.6751, lng: 94.1086 },
  IMP: { name: 'Imphal', lat: 24.817, lng: 93.9368 },
  ITA: { name: 'Itanagar', lat: 27.0844, lng: 93.6053 },
  HAF: { name: 'Haflong', lat: 25.1667, lng: 93.0167 },
  SLC: { name: 'Silchar', lat: 24.8333, lng: 92.7789 },
  AIZ: { name: 'Aizawl', lat: 23.7271, lng: 92.7176 },
  AGT: { name: 'Agartala', lat: 23.8315, lng: 91.2868 },
};

const RAW_EDGES = [
  ['GAU', 'SHL', 100, 0.2], ['GAU', 'SIL', 460, 0.1], ['GAU', 'TEZ', 180, 0.05],
  ['GAU', 'DMP', 320, 0.1], ['GAU', 'HAF', 330, 0.35], ['GAU', 'JOR', 310, 0.05],
  ['SIL', 'GTK', 115, 0.3], ['TEZ', 'ITA', 200, 0.2], ['TEZ', 'JOR', 190, 0.05],
  ['JOR', 'DIB', 150, 0.05], ['JOR', 'DMP', 190, 0.1], ['DMP', 'KOH', 74, 0.25],
  ['KOH', 'IMP', 145, 0.3], ['SHL', 'SLC', 270, 0.3], ['HAF', 'SLC', 100, 0.3],
  ['IMP', 'SLC', 300, 0.35], ['SLC', 'AIZ', 180, 0.3], ['SLC', 'AGT', 290, 0.15],
];

export const edgeId = (a, b) => [a, b].sort().join('-');
export const EDGES = RAW_EDGES.map(([a, b, km, terrain]) => ({ id: edgeId(a, b), a, b, km, terrain }));

const adj = {};
EDGES.forEach((e) => {
  (adj[e.a] ||= []).push({ to: e.b, edge: e });
  (adj[e.b] ||= []).push({ to: e.a, edge: e });
});

export function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371, r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r, dLng = (lng2 - lng1) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function nearestNode(lat, lng) {
  let best = null, bd = Infinity;
  for (const [id, n] of Object.entries(NODES)) {
    const d = haversine(lat, lng, n.lat, n.lng);
    if (d < bd) { bd = d; best = id; }
  }
  return best;
}

/**
 * ctx: { nodeRisk: {NODE: 0..1}, hazards: [{edgeId, severity(1-5)}] }
 * Severity >= 4 blocks the road entirely; lower severities and bad weather add cost.
 */
export function findRoute(from, to, ctx = {}) {
  if (!NODES[from] || !NODES[to]) return null;
  const nodeRisk = ctx.nodeRisk || {};
  const hazardByEdge = {};
  (ctx.hazards || []).forEach((h) => {
    hazardByEdge[h.edgeId] = Math.max(hazardByEdge[h.edgeId] || 0, h.severity);
  });
  const edgeRisk = (e) => Math.max(nodeRisk[e.a] || 0, nodeRisk[e.b] || 0);
  const cost = (e) => {
    const sev = hazardByEdge[e.id] || 0;
    if (sev >= 4) return Infinity;
    return e.km * (1 + 2 * edgeRisk(e) + 0.5 * e.terrain + 0.4 * sev);
  };
  const dist = { [from]: 0 }, prev = {}, queue = new Set(Object.keys(NODES));
  while (queue.size) {
    let u = null;
    for (const n of queue) if (dist[n] !== undefined && (u === null || dist[n] < dist[u])) u = n;
    if (u === null) break;
    queue.delete(u);
    if (u === to) break;
    for (const { to: v, edge } of adj[u] || []) {
      if (!queue.has(v)) continue;
      const c = cost(edge);
      if (c === Infinity) continue;
      const nd = dist[u] + c;
      if (dist[v] === undefined || nd < dist[v]) { dist[v] = nd; prev[v] = { u, edge }; }
    }
  }
  if (dist[to] === undefined) return null;
  const path = [to], edges = [];
  for (let n = to; n !== from; n = prev[n].u) { edges.push(prev[n].edge); path.unshift(prev[n].u); }
  edges.reverse();
  return summarize(path, edges, hazardByEdge, edgeRisk);
}

function summarize(path, edges, hazardByEdge, edgeRisk) {
  const km = edges.reduce((s, e) => s + e.km, 0);
  const maxRisk = Math.max(0, ...edges.map(edgeRisk));
  const avgTerrain = km ? edges.reduce((s, e) => s + e.terrain * e.km, 0) / km : 0;
  const hazardCount = edges.filter((e) => hazardByEdge[e.id]).length;
  let hours = 0;
  edges.forEach((e) => {
    const speed = 42 * (1 - 0.55 * edgeRisk(e)) * (1 - 0.3 * e.terrain) * (hazardByEdge[e.id] ? 0.7 : 1);
    hours += e.km / Math.max(speed, 8);
  });
  const confidence = Math.min(0.95, Math.max(0.2, 0.95 - 0.35 * maxRisk - 0.06 * hazardCount - 0.15 * avgTerrain));
  return {
    path, edgeIds: edges.map((e) => e.id), km: Math.round(km),
    etaMinutes: Math.round(hours * 60), confidence: Math.round(confidence * 100) / 100,
    maxRisk: Math.round(maxRisk * 100) / 100, hazardCount,
    coords: path.map((id) => [NODES[id].lat, NODES[id].lng]),
  };
}
