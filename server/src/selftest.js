// End-to-end API test using an in-memory store. Run: npm test
import http from 'http';
import assert from 'assert';
import { openStore } from './store.js';
import { createApp } from './app.js';
import { seedIfEmpty } from './seed.js';

process.env.DEMO_WEATHER = 'true';
const store = await openStore({ memory: true });
await seedIfEmpty(store);
const { app } = createApp(store);
const server = http.createServer(app);
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}/api`;

async function call(method, path, body, token) {
  const res = await fetch(base + path, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}
const login = async (email) => (await call('POST', '/auth/login', { email, password: 'demo123' })).body.token;
let n = 0;
const ok = (name) => console.log(`  ✓ ${++n}. ${name}`);

const msme = await login('msme@ner.test'), fleet = await login('fleet@ner.test');
const driver = await login('driver@ner.test'), admin = await login('admin@ner.test');
ok('demo users can sign in');

assert.equal((await call('POST', '/auth/login', { email: 'msme@ner.test', password: 'bad' })).status, 401);
ok('wrong password rejected');
assert.equal((await call('POST', '/demo/seed', { scenario: 'clean' })).status, 401);
assert.equal((await call('POST', '/demo/seed', { scenario: 'clean' }, driver)).status, 403);
ok('demo reset requires an administrator');

// MSME creates a shipment Guwahati -> Silchar
let r = await call('POST', '/shipments', { origin: 'GAU', destination: 'SLC', cargo: 'Tea (200 kg)', weightKg: 200 }, msme);
assert.equal(r.status, 200);
const ship = r.body;
assert.deepEqual(ship.route.path, ['GAU', 'SHL', 'SLC']);
assert(ship.route.confidence > 0.5 && ship.route.etaMinutes > 0);
ok(`shipment ${ship.ref} created, route ${ship.route.path.join('>')} ${ship.route.km}km, confidence ${ship.route.confidence}`);

assert.equal((await call('POST', `/shipments/${ship._id}/assign`, { driverId: 'x' }, msme)).status, 403);
ok('MSME cannot assign drivers (role check)');

const drivers = (await call('GET', '/drivers', null, fleet)).body;
assert.equal((await call('POST', `/shipments/${ship._id}/assign`, { driverId: drivers[0].id }, fleet)).status, 200);
const dTok = drivers[0].email === 'driver@ner.test' ? driver : await login(drivers[0].email);
assert.equal((await call('POST', `/shipments/${ship._id}/start`, {}, dTok)).body.status, 'in_transit');
ok('fleet assigned driver, driver started trip');
const otherDriver = await login('driver2@ner.test');
assert.equal((await call('POST', `/shipments/${ship._id}/cancel`, {}, otherDriver)).status, 403);
assert.equal((await call('POST', `/shipments/${ship._id}/reroute`, {}, otherDriver)).status, 403);
assert.equal((await call('POST', '/tracking/batch', { points: [{ clientId: 'foreign', shipmentId: ship._id, lat: 26, lng: 92, ts: 2000 }] }, otherDriver)).body.saved, 0);
ok('unassigned driver cannot cancel, reroute or inject tracking');

// Offline burst-sync: 3 points, one sent twice -> deduped
const pts = [0, 1, 2].map((i) => ({ clientId: 'c' + i, shipmentId: ship._id, lat: 26.1 - i * 0.1, lng: 91.7, ts: 1000 + i }));
r = await call('POST', '/tracking/batch', { points: pts }, dTok);
assert.equal(r.body.saved, 3);
r = await call('POST', '/tracking/batch', { points: pts }, dTok);
assert.equal(r.body.saved, 0);
ok('burst sync saved 3 points; resending is idempotent');
await call('POST', '/tracking/batch', { points: [{ ...pts[0], clientId: 'late-point', ts: 500 }] }, dTok);
assert.equal((await call('GET', `/shipments/${ship._id}`, null, msme)).body.lastLocation.ts, 1002);
ok('late uploads do not move current location backwards');

// Landslide blocks Guwahati-Shillong -> shipment rerouted
r = await call('POST', '/hazards', { from: 'GAU', to: 'SHL', type: 'landslide', severity: 5, note: 'NH6 blocked' }, dTok);
assert.equal(r.status, 200);
const s2 = (await call('GET', `/shipments/${ship._id}`, null, msme)).body;
assert(!s2.route.path.includes('SHL'), 'should avoid blocked road: ' + s2.route.path);
ok(`landslide reported -> auto reroute ${s2.route.path.join('>')}`);

// resolve hazard -> route returns
await call('POST', `/hazards/${r.body.hazard._id}/resolve`, {}, fleet);
ok('hazard resolved');

// Simulated storm lowers confidence
const before = (await call('POST', '/route/preview', { from: 'GAU', to: 'IMP' }, admin)).body;
await call('POST', '/weather/simulate', { node: 'KOH', precipitation: 9 }, admin);
const after = (await call('POST', '/route/preview', { from: 'GAU', to: 'IMP' }, admin)).body;
assert(after.confidence < before.confidence);
ok(`storm at Kohima: confidence ${before.confidence} -> ${after.confidence}, ETA ${before.etaMinutes} -> ${after.etaMinutes} min`);

assert.equal((await call('POST', `/shipments/${ship._id}/deliver`, {}, dTok)).body.status, 'delivered');
const a = (await call('GET', '/analytics', null, admin)).body;
assert.equal(a.byStatus.delivered, 1);
ok('delivered; analytics OK');

r = await call('POST', '/ai/chat', { question: 'Which roads are blocked?' }, msme);
assert(r.body.answer);
ok(`assistant replied (${r.body.source})`);
const selection = await call('POST', '/ai/chat', { question: `Status of ${ship.ref}` }, msme);
assert.equal(selection.body.context.shipmentRef, ship.ref);
const followup = await call('POST', '/ai/chat', { question: 'What is its duration?', context: selection.body.context }, msme);
assert.match(followup.body.answer, /already delivered/);
const foreignContext = await call('POST', '/ai/chat', { question: 'What is its route?', context: selection.body.context }, otherDriver);
assert.match(foreignContext.body.answer, /allowed to view/);
assert.equal(foreignContext.body.context.shipmentRef, null);
ok('assistant follow-ups retain selected shipment and recheck user access');

// A driver must not start a route when every road out of its origin is blocked.
const pending = (await call('POST', '/shipments', { origin: 'SIL', destination: 'GTK', cargo: 'Safety check' }, msme)).body;
await call('POST', `/shipments/${pending._id}/assign`, { driverId: drivers[0].id }, fleet);
await call('POST', '/hazards', { from: 'SIL', to: 'GTK', severity: 5 }, fleet);
await call('POST', '/hazards', { from: 'GAU', to: 'SIL', severity: 5 }, fleet);
assert.equal((await call('POST', `/shipments/${pending._id}/start`, {}, dTok)).status, 409);
ok('blocked shipment cannot start using an obsolete route');

const alertBody = { type: 'breakdown', message: 'Test SOS', operationId: 'sos-retry' };
const alert1 = (await call('POST', '/emergency', alertBody, dTok)).body;
const alert2 = (await call('POST', '/emergency', alertBody, dTok)).body;
assert.equal(alert1._id, alert2._id);
await call('POST', `/emergency/${alert1._id}/resolve`, {}, fleet);
assert.equal((await call('GET', '/emergency', null, fleet)).body.length, 0);
ok('SOS retries are deduplicated and alerts can be resolved');

await call('POST', '/demo/seed', { scenario: 'clean' }, admin);
assert.equal((await call('GET', '/shipments', null, admin)).body.length, 0);
assert.equal((await call('GET', '/hazards', null, admin)).body.length, 0);
assert.equal((await call('GET', '/emergency', null, admin)).body.length, 0);
ok('clean presentation reset removes demo transactions');

console.log(`\nAll ${n} checks passed`);
server.close();
process.exit(0);
