import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { NODES, EDGES, edgeId, findRoute, nearestNode } from './graph.js';
import { getWeather, nodeRiskMap, simulate, resetWeatherCache } from './weather.js';
import { askAssistant } from './ai.js';
import { seedPresentationData, seedCleanDemo } from './seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROLES = ['msme', 'driver', 'fleet', 'admin'];
const secret = () => process.env.JWT_SECRET || 'dev-secret';
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const pub = (u) => ({ id: u._id, name: u.name, email: u.email, role: u.role, phone: u.phone || '' });

export function createApp(store, io = { emit() {} }) {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  const users = store.col('users'), shipments = store.col('shipments');
  const tracking = store.col('tracking'), hazards = store.col('hazards');
  const emergencies = store.col('emergencies');

  // ---------- helpers ----------
  const auth = wrap(async (req, res, next) => {
    const h = req.headers.authorization || '';
    try {
      const { id } = jwt.verify(h.replace('Bearer ', ''), secret());
      const u = await users.findOne({ _id: id });
      if (!u) throw new Error('no user');
      req.user = u;
      next();
    } catch { res.status(401).json({ error: 'Please sign in again' }); }
  });
  const need = (...roles) => (req, res, next) =>
    roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Not allowed for your role' });

  const routeCtx = async () => ({
    nodeRisk: await nodeRiskMap(store),
    hazards: await hazards.find({ resolved: false }),
  });
  const nextRef = async () => 'NER-' + String((await shipments.count()) + 1001);

  async function computeRoute(from, to) {
    return findRoute(from, to, await routeCtx());
  }

  async function visibleShipments(user) {
    const all = await shipments.find({}, { sort: { createdAt: -1 } });
    if (user.role === 'msme') return all.filter((s) => s.msmeId === user._id);
    if (user.role === 'driver') return all.filter((s) => s.driverId === user._id);
    return all;
  }

  // Re-plan every active shipment (after a new hazard / storm). Returns changed refs.
  async function replanActive() {
    const ctx = await routeCtx();
    const changed = [];
    for (const s of await shipments.find()) {
      if (!['assigned', 'in_transit'].includes(s.status)) continue;
      const from = s.status === 'in_transit' && s.lastLocation
        ? nearestNode(s.lastLocation.lat, s.lastLocation.lng) : s.origin;
      const r = findRoute(from, s.destination, ctx);
      const oldPath = s.route?.path?.join('>');
      const history = s.history || [];
      if (!r) {
        await shipments.update(s._id, { route: { ...s.route, blocked: true }, history: [...history, { at: Date.now(), event: 'No safe route available — hold position' }] });
        changed.push({ ref: s.ref, blocked: true });
      } else if (r.path.join('>') !== oldPath) {
        await shipments.update(s._id, { route: r, history: [...history, { at: Date.now(), event: `Rerouted via ${r.path.map((p) => NODES[p].name).join(' → ')}` }] });
        changed.push({ ref: s.ref, path: r.path, previousKm: s.route?.km, km: r.km, etaMinutes: r.etaMinutes });
      } else {
        await shipments.update(s._id, { route: r });
      }
    }
    io.emit('shipment', {});
    if (changed.length) io.emit('reroute', changed);
    return changed;
  }

  // ---------- auth ----------
  app.post('/api/auth/register', wrap(async (req, res) => {
    const { name, email, password, role = 'msme', phone } = req.body || {};
    if (!name || !email || !password || password.length < 6) return res.status(400).json({ error: 'Name, email and a 6+ character password are required' });
    if (!['msme', 'driver', 'fleet'].includes(role)) return res.status(400).json({ error: 'Invalid role' });
    if (await users.findOne({ email: email.toLowerCase() })) return res.status(409).json({ error: 'Email already registered' });
    const u = await users.insert({ name, email: email.toLowerCase(), phone, role, password: await bcrypt.hash(password, 8), createdAt: Date.now() });
    res.json({ token: jwt.sign({ id: u._id }, secret(), { expiresIn: '7d' }), user: pub(u) });
  }));

  app.post('/api/auth/login', wrap(async (req, res) => {
    const { email = '', password = '' } = req.body || {};
    const u = await users.findOne({ email: email.toLowerCase() });
    if (!u || !(await bcrypt.compare(password, u.password))) return res.status(401).json({ error: 'Wrong email or password' });
    res.json({ token: jwt.sign({ id: u._id }, secret(), { expiresIn: '7d' }), user: pub(u) });
  }));

  app.get('/api/auth/me', auth, (req, res) => res.json({ user: pub(req.user) }));

  // ---------- reference data ----------
  app.get('/api/graph', auth, (req, res) => res.json({ nodes: NODES, edges: EDGES }));
  app.get('/api/weather', auth, wrap(async (req, res) => res.json(await getWeather(store))));
  app.post('/api/weather/simulate', auth, need('admin', 'fleet'), wrap(async (req, res) => {
    const { node, precipitation = null } = req.body || {};
    if (!NODES[node]) return res.status(400).json({ error: 'Unknown node' });
    await simulate(store, node, precipitation === '' ? null : precipitation);
    const changed = await replanActive();
    res.json({ ok: true, rerouted: changed });
  }));
  app.post('/api/weather/refresh', auth, need('admin', 'fleet'), wrap(async (req, res) => {
    resetWeatherCache();
    const w = await getWeather(store);
    const changed = await replanActive();
    res.json({ ok: true, weather: w, rerouted: changed });
  }));

  app.post('/api/route/preview', auth, wrap(async (req, res) => {
    const { from, to } = req.body || {};
    const r = await computeRoute(from, to);
    r ? res.json(r) : res.status(404).json({ error: 'No safe route between these locations right now' });
  }));

  app.get('/api/drivers', auth, need('fleet', 'admin'), wrap(async (req, res) => {
    res.json((await users.find({ role: 'driver' })).map(pub));
  }));

  // ---------- shipments ----------
  app.get('/api/shipments', auth, wrap(async (req, res) => {
    let list = await visibleShipments(req.user);
    const { status, q } = req.query || {};
    if (status && status !== 'all') list = list.filter((s) => s.status === status);
    if (q) {
      const term = q.toLowerCase();
      list = list.filter((s) =>
        (s.ref && s.ref.toLowerCase().includes(term)) ||
        (s.cargo && s.cargo.toLowerCase().includes(term)) ||
        (s.driverName && s.driverName.toLowerCase().includes(term)) ||
        (s.msmeName && s.msmeName.toLowerCase().includes(term)) ||
        (NODES[s.origin]?.name || '').toLowerCase().includes(term) ||
        (NODES[s.destination]?.name || '').toLowerCase().includes(term)
      );
    }
    res.json(list);
  }));

  app.get('/api/shipments/:id', auth, wrap(async (req, res) => {
    const s = (await visibleShipments(req.user)).find((x) => x._id === req.params.id);
    if (!s) return res.status(404).json({ error: 'Shipment not found' });
    res.json(s);
  }));

  app.post('/api/shipments', auth, need('msme', 'fleet', 'admin'), wrap(async (req, res) => {
    const { origin, destination, cargo, weightKg, notes } = req.body || {};
    if (!NODES[origin] || !NODES[destination] || origin === destination) return res.status(400).json({ error: 'Choose two different valid locations' });
    if (!cargo) return res.status(400).json({ error: 'Describe the cargo' });
    const route = await computeRoute(origin, destination);
    if (!route) return res.status(409).json({ error: 'No safe route currently exists between these locations' });
    const s = await shipments.insert({
      ref: await nextRef(), msmeId: req.user._id, msmeName: req.user.name, origin, destination,
      cargo, weightKg: Number(weightKg) || 0, notes: notes || '', status: 'pending', driverId: null, driverName: null,
      route, lastLocation: null, createdAt: Date.now(),
      history: [{ at: Date.now(), event: 'Shipment created' }],
    });
    io.emit('shipment', { id: s._id });
    res.json(s);
  }));

  app.post('/api/shipments/:id/assign', auth, need('fleet', 'admin'), wrap(async (req, res) => {
    const s = await shipments.findOne({ _id: req.params.id });
    const d = await users.findOne({ _id: req.body?.driverId, role: 'driver' });
    if (!s || !d) return res.status(404).json({ error: 'Shipment or driver not found' });
    if (s.status !== 'pending' && s.status !== 'assigned') return res.status(409).json({ error: 'Shipment already started' });
    const u = await shipments.update(s._id, { driverId: d._id, driverName: d.name, status: 'assigned', history: [...s.history, { at: Date.now(), event: `Assigned to ${d.name}` }] });
    io.emit('shipment', { id: s._id });
    res.json(u);
  }));

  app.post('/api/shipments/:id/cancel', auth, wrap(async (req, res) => {
    const s = await shipments.findOne({ _id: req.params.id });
    if (!s) return res.status(404).json({ error: 'Shipment not found' });
    if (req.user.role === 'driver' || (req.user.role === 'msme' && s.msmeId !== req.user._id)) return res.status(403).json({ error: 'Not allowed' });
    if (s.status === 'in_transit' || s.status === 'delivered') return res.status(409).json({ error: 'Active or delivered shipments cannot be cancelled' });
    const u = await shipments.update(s._id, { status: 'cancelled', history: [...s.history, { at: Date.now(), event: `Cancelled by ${req.user.name}` }] });
    io.emit('shipment', { id: s._id });
    res.json(u);
  }));

  const driverOwn = async (req, res) => {
    const s = await shipments.findOne({ _id: req.params.id });
    if (!s || (s.driverId !== req.user._id && req.user.role === 'driver')) { res.status(404).json({ error: 'Shipment not found' }); return null; }
    return s;
  };

  app.post('/api/shipments/:id/start', auth, need('driver'), wrap(async (req, res) => {
    const s = await driverOwn(req, res); if (!s) return;
    if (s.status === 'in_transit' && req.body?.operationId && s.startOperationId === req.body.operationId) return res.json(s);
    if (s.status !== 'assigned') return res.status(409).json({ error: 'Shipment is not ready to start' });
    const route = await computeRoute(s.origin, s.destination);
    if (!route) return res.status(409).json({ error: 'No safe route is available. Resolve the blockage before starting.' });
    const u = await shipments.update(s._id, { status: 'in_transit', startOperationId: req.body?.operationId, route, startedAt: Date.now(), history: [...s.history, { at: req.body?.at || Date.now(), event: 'Trip started' }] });
    io.emit('shipment', { id: s._id });
    res.json(u);
  }));

  app.post('/api/shipments/:id/deliver', auth, need('driver'), wrap(async (req, res) => {
    const s = await driverOwn(req, res); if (!s) return;
    if (s.status === 'delivered' && req.body?.operationId && s.deliveryOperationId === req.body.operationId) return res.json(s);
    if (s.status !== 'in_transit') return res.status(409).json({ error: 'Trip has not started' });
    const { recipientName = '', remarks = '', proofNote = '' } = req.body || {};
    const deliveryProof = { recipientName, remarks, proofNote };
    const eventText = recipientName ? `Delivered to ${recipientName}${remarks ? ` (${remarks})` : ''}` : 'Delivered';
    const u = await shipments.update(s._id, {
      status: 'delivered', deliveryOperationId: req.body?.operationId,
      deliveredAt: Date.now(),
      deliveryProof,
      history: [...s.history, { at: req.body?.at || Date.now(), event: eventText }],
    });
    io.emit('shipment', { id: s._id });
    res.json(u);
  }));

  app.post('/api/shipments/:id/reroute', auth, need('driver', 'fleet', 'admin'), wrap(async (req, res) => {
    const s = await shipments.findOne({ _id: req.params.id });
    if (!s) return res.status(404).json({ error: 'Not found' });
    if (req.user.role === 'driver' && s.driverId !== req.user._id) return res.status(403).json({ error: 'This shipment is assigned to another driver' });
    const from = s.status === 'in_transit' && s.lastLocation ? nearestNode(s.lastLocation.lat, s.lastLocation.lng) : s.origin;
    const r = await computeRoute(from, s.destination);
    if (!r) return res.status(409).json({ error: 'No safe route right now — hold position' });
    const updated = await shipments.update(s._id, { route: r, history: [...s.history, { at: Date.now(), event: 'Route recalculated' }] });
    io.emit('shipment', { id: s._id });
    io.emit('reroute', [{ ref: s.ref, path: r.path }]);
    res.json(updated);
  }));

  // ---------- tracking (burst-sync endpoint used by offline queue) ----------
  app.post('/api/tracking/batch', auth, need('driver'), wrap(async (req, res) => {
    const points = Array.isArray(req.body?.points) ? req.body.points.slice(0, 2000) : [];
    let saved = 0;
    const latest = {};
    for (const p of points) {
      if (!p.clientId || typeof p.lat !== 'number' || typeof p.lng !== 'number') continue;
      if (!await shipments.findOne({ _id: p.shipmentId, driverId: req.user._id })) continue;
      if (await tracking.findOne({ clientId: p.clientId })) continue; // idempotent
      await tracking.insert({ clientId: p.clientId, shipmentId: p.shipmentId, driverId: req.user._id, lat: p.lat, lng: p.lng, speed: p.speed || 0, ts: p.ts || Date.now() });
      if (!latest[p.shipmentId] || p.ts > latest[p.shipmentId].ts) latest[p.shipmentId] = p;
      saved++;
    }
    for (const [sid, p] of Object.entries(latest)) {
      const s = await shipments.findOne({ _id: sid, driverId: req.user._id });
      if (s && (!s.lastLocation || p.ts >= s.lastLocation.ts)) {
        await shipments.update(sid, { lastLocation: { lat: p.lat, lng: p.lng, ts: p.ts, speed: p.speed || 0 } });
        io.emit('tracking', { shipmentId: sid, ref: s.ref, lat: p.lat, lng: p.lng, ts: p.ts });
      }
    }
    res.json({ saved, received: points.length });
  }));

  app.get('/api/tracking/:shipmentId', auth, wrap(async (req, res) => {
    const s = (await visibleShipments(req.user)).find((x) => x._id === req.params.shipmentId);
    if (!s) return res.status(404).json({ error: 'Not found' });
    res.json(await tracking.find({ shipmentId: s._id }, { sort: { ts: 1 }, limit: 1000 }));
  }));

  // ---------- hazards ----------
  app.get('/api/hazards', auth, wrap(async (req, res) => {
    res.json(await hazards.find({}, { sort: { createdAt: -1 } }));
  }));

  app.post('/api/hazards', auth, wrap(async (req, res) => {
    const { from, to, type = 'landslide', severity = 3, note = '' } = req.body || {};
    const id = edgeId(from, to);
    if (!EDGES.find((e) => e.id === id)) return res.status(400).json({ error: 'That is not a road in the network' });
    if (req.body?.operationId) { const existing = await hazards.findOne({ operationId: req.body.operationId, reporterId: req.user._id }); if (existing) return res.json({ hazard: existing, rerouted: [] }); }
    const sev = Math.min(5, Math.max(1, Number(severity) || 3));
    const h = await hazards.insert({ operationId: req.body?.operationId, edgeId: id, type, severity: sev, note, reportedBy: req.user.name, reporterId: req.user._id, resolved: false, createdAt: Date.now() });
    io.emit('hazard', h);
    const rerouted = await replanActive();
    res.json({ hazard: h, rerouted });
  }));

  app.post('/api/hazards/:id/resolve', auth, need('driver', 'fleet', 'admin'), wrap(async (req, res) => {
    const h = await hazards.update(req.params.id, { resolved: true, resolvedAt: Date.now() });
    if (!h) return res.status(404).json({ error: 'Not found' });
    io.emit('hazard', h);
    res.json({ hazard: h, rerouted: await replanActive() });
  }));

  // ---------- emergencies (SOS & road incidents) ----------
  app.get('/api/emergency', auth, wrap(async (req, res) => {
    const activeOnly = req.query.active !== 'false';
    const filter = activeOnly ? { resolved: false } : {};
    res.json(await emergencies.find(filter, { sort: { createdAt: -1 }, limit: 500 }));
  }));

  app.post('/api/emergency', auth, wrap(async (req, res) => {
    const { shipmentId, type = 'breakdown', message = '', lat, lng } = req.body || {};
    if (req.body?.operationId) { const existing = await emergencies.findOne({ operationId: req.body.operationId, reporterId: req.user._id }); if (existing) return res.json(existing); }
    const emg = await emergencies.insert({
      operationId: req.body?.operationId,
      shipmentId: shipmentId || null,
      type, // 'breakdown' | 'medical' | 'landslide_trapped' | 'accident' | 'weather_alert'
      message,
      lat: typeof lat === 'number' ? lat : null,
      lng: typeof lng === 'number' ? lng : null,
      reportedBy: req.user.name,
      reporterId: req.user._id,
      reporterRole: req.user.role,
      phone: req.user.phone || '',
      resolved: false,
      createdAt: Date.now(),
    });
    io.emit('emergency', emg);
    res.json(emg);
  }));

  app.post('/api/emergency/:id/resolve', auth, need('fleet', 'admin', 'driver'), wrap(async (req, res) => {
    const emg = await emergencies.update(req.params.id, { resolved: true, resolvedAt: Date.now(), resolvedBy: req.user.name });
    if (!emg) return res.status(404).json({ error: 'Emergency alert not found' });
    io.emit('emergency_resolved', emg);
    res.json(emg);
  }));

  // ---------- analytics ----------
  app.get('/api/analytics', auth, need('fleet', 'admin', 'msme'), wrap(async (req, res) => {
    const list = await visibleShipments(req.user);
    const byStatus = { pending: 0, assigned: 0, in_transit: 0, delivered: 0, cancelled: 0 };
    const lanes = {};
    let conf = 0, confN = 0, km = 0, totalWeightKg = 0;
    list.forEach((s) => {
      if (byStatus[s.status] !== undefined) byStatus[s.status]++;
      else byStatus[s.status] = 1;
      totalWeightKg += Number(s.weightKg) || 0;
      const lane = `${NODES[s.origin]?.name || s.origin} → ${NODES[s.destination]?.name || s.destination}`;
      lanes[lane] = (lanes[lane] || 0) + 1;
      if (s.route?.confidence) { conf += s.route.confidence; confN++; }
      if (s.status === 'delivered') km += s.route?.km || 0;
    });
    const active = await hazards.find({ resolved: false });
    const activeEmergencies = await emergencies.find({ resolved: false });
    const w = await getWeather(store);
    res.json({
      total: list.length, byStatus, avgConfidence: confN ? Math.round((conf / confN) * 100) / 100 : null,
      deliveredKm: km, totalWeightKg, activeHazards: active.length, activeEmergencies: activeEmergencies.length,
      topLanes: Object.entries(lanes).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([lane, count]) => ({ lane, count })),
      riskNodes: Object.values(w.nodes).filter((n) => n.risk > 0.2).map((n) => ({ name: n.name, risk: n.risk })),
      drivers: req.user.role === 'msme' ? undefined : await users.count({ role: 'driver' }),
    });
  }));

  // ---------- AI assistant ----------
  app.post('/api/ai/chat', auth, wrap(async (req, res) => {
    const question = String(req.body?.question || '').slice(0, 500);
    if (!question) return res.status(400).json({ error: 'Ask a question' });
    res.json(await askAssistant({
      question, user: req.user, shipments: await visibleShipments(req.user),
      conversation: { shipmentRef: String(req.body?.context?.shipmentRef || '').slice(0, 32), intent: String(req.body?.context?.intent || '').slice(0, 32) },
      hazards: await hazards.find({ resolved: false }),
      emergencies: await emergencies.find({ resolved: false }),
      weather: await getWeather(store),
    }));
  }));

  app.get('/api/health', (req, res) => res.json({ ok: true, db: store.kind }));

  app.post('/api/demo/seed', auth, need('admin'), wrap(async (req, res) => {
    if (req.body?.scenario === 'clean') await seedCleanDemo(store);
    else await seedPresentationData(store);
    io.emit('shipment', {});
    io.emit('hazard', {});
    io.emit('emergency', {});
    io.emit('reroute', []);
    res.json({ ok: true, message: 'Presentation demo data populated successfully!' });
  }));

  // ---------- serve built client in production ----------
  const dist = path.join(__dirname, '..', '..', 'client', 'dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^\/(?!api|socket\.io).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use((err, req, res, next) => { // eslint-disable-line
    console.error(err);
    if (!res.headersSent && typeof res.status === 'function') {
      res.status(500).json({ error: 'Something went wrong on the server' });
    }
  });

  return { app, replanActive };
}
