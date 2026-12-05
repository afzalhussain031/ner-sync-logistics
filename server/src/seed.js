import bcrypt from 'bcryptjs';
import { findRoute } from './graph.js';

// Demo accounts (all use password "demo123").
export async function seedIfEmpty(store) {
  const users = store.col('users');
  const count = await users.count();
  if (count === 0) {
    await seedUsers(store);
    if (store.kind !== 'memory') {
      await seedPresentationData(store);
    }
    return true;
  }
  return false;
}

export async function seedUsers(store) {
  const users = store.col('users');
  const hash = await bcrypt.hash('demo123', 8);
  const make = (name, email, role, phone) =>
    users.insert({ name, email, role, phone, password: hash, createdAt: Date.now() });

  const existing = await users.find();
  const emails = new Set(existing.map((u) => u.email));

  if (!emails.has('admin@ner.test')) await make('Admin (MDoNER)', 'admin@ner.test', 'admin', '');
  if (!emails.has('fleet@ner.test')) await make('Bodo Fleet Services', 'fleet@ner.test', 'fleet', '9000000001');
  if (!emails.has('driver@ner.test')) await make('Rahul Das (Driver)', 'driver@ner.test', 'driver', '9000000002');
  if (!emails.has('driver2@ner.test')) await make('Imran Ali (Driver)', 'driver2@ner.test', 'driver', '9000000003');
  if (!emails.has('msme@ner.test')) await make('Assam Tea Traders (MSME)', 'msme@ner.test', 'msme', '9000000004');
}

export async function seedPresentationData(store) {
  await seedUsers(store);
  const users = store.col('users');
  const shipments = store.col('shipments');
  const hazards = store.col('hazards');
  const tracking = store.col('tracking');
  const emergencies = store.col('emergencies');
  const weatherOverrides = store.col('weatherOverrides');

  // Clear existing demonstration transactional data
  const clearCol = async (c) => {
    const all = await c.find();
    for (const item of all) await c.delete(item._id);
  };
  await clearCol(shipments);
  await clearCol(hazards);
  await clearCol(tracking);
  await clearCol(emergencies);
  await clearCol(weatherOverrides);

  const msmeUser = await users.findOne({ email: 'msme@ner.test' });
  const rahulDriver = await users.findOne({ email: 'driver@ner.test' });
  const imranDriver = await users.findOne({ email: 'driver2@ner.test' });

  // 1. Weather Overrides (Monsoon Hill Risk)
  await weatherOverrides.insert({ node: 'KOH', precipitation: 9.5, active: true });
  await weatherOverrides.insert({ node: 'HAF', precipitation: 7.0, active: true });
  await weatherOverrides.insert({ node: 'SHL', precipitation: 4.8, active: true });

  const ctx = {
    nodeRisk: { KOH: 0.95, HAF: 0.7, SHL: 0.48 },
    hazards: [{ edgeId: 'GAU-SHL', severity: 3 }],
  };

  // 2. Realistic Mountain Hazards
  await hazards.insert({
    edgeId: 'GAU-SHL',
    type: 'landslide',
    severity: 3,
    note: 'Rockfall on NH6 near km 48; single-lane convoy active with BRO clearing crew',
    reportedBy: 'Rahul Das (Driver)',
    reporterId: rahulDriver?._id || 'demo-driver',
    resolved: false,
    createdAt: Date.now() - 3600000,
  });

  await hazards.insert({
    edgeId: 'DMP-KOH',
    type: 'flooding',
    severity: 2,
    note: 'Muddy runoff along NH29 uphill climb; caution advised',
    reportedBy: 'Imran Ali (Driver)',
    reporterId: imranDriver?._id || 'demo-driver2',
    resolved: false,
    createdAt: Date.now() - 1800000,
  });

  await hazards.insert({
    edgeId: 'HAF-SLC',
    type: 'road damage',
    severity: 4,
    note: 'Culvert structural reinforcement completed by PWD; normal transit restored',
    reportedBy: 'Bodo Fleet Services',
    reporterId: 'demo-fleet',
    resolved: true,
    resolvedAt: Date.now() - 900000,
    createdAt: Date.now() - 14400000,
  });

  // 3. Active & Completed Regional Shipments
  // Shipment 1: In-Transit (Guwahati -> Silchar with Rahul Das)
  const r1 = findRoute('GAU', 'SLC', ctx);
  const s1 = await shipments.insert({
    ref: 'NER-1001',
    msmeId: msmeUser?._id,
    msmeName: msmeUser?.name || 'Assam Tea Traders (MSME)',
    origin: 'GAU',
    destination: 'SLC',
    cargo: 'Organic CTC Tea (650 kg)',
    weightKg: 650,
    notes: 'Fragile dry consignment; avoid water seepage',
    status: 'in_transit',
    driverId: rahulDriver?._id,
    driverName: rahulDriver?.name,
    route: r1,
    lastLocation: { lat: 25.82, lng: 91.82, speed: 42, ts: Date.now() - 120000 },
    startedAt: Date.now() - 7200000,
    createdAt: Date.now() - 14400000,
    history: [
      { at: Date.now() - 14400000, event: 'Shipment created at Guwahati Depot' },
      { at: Date.now() - 10800000, event: 'Assigned to Rahul Das (Driver)' },
      { at: Date.now() - 7200000, event: 'Trip started from Guwahati' },
      { at: Date.now() - 3600000, event: 'Crossed Nongpoh checkpoint' },
      { at: Date.now() - 1800000, event: 'Reroute evaluated — maintaining safe transit speed' },
    ],
  });

  // Seed GPS tracking points along route for NER-1001
  const points = [
    { clientId: 'demo-pt-1', shipmentId: s1._id, driverId: rahulDriver?._id, lat: 26.14, lng: 91.73, speed: 35, ts: Date.now() - 7200000 },
    { clientId: 'demo-pt-2', shipmentId: s1._id, driverId: rahulDriver?._id, lat: 26.02, lng: 91.78, speed: 40, ts: Date.now() - 5400000 },
    { clientId: 'demo-pt-3', shipmentId: s1._id, driverId: rahulDriver?._id, lat: 25.90, lng: 91.81, speed: 45, ts: Date.now() - 3600000 },
    { clientId: 'demo-pt-4', shipmentId: s1._id, driverId: rahulDriver?._id, lat: 25.82, lng: 91.82, speed: 42, ts: Date.now() - 120000 },
  ];
  for (const pt of points) await tracking.insert(pt);

  // Shipment 2: In-Transit (Jorhat -> Kohima with Imran Ali)
  const r2 = findRoute('JOR', 'KOH', ctx);
  await shipments.insert({
    ref: 'NER-1002',
    msmeId: msmeUser?._id,
    msmeName: msmeUser?.name || 'Assam Tea Traders (MSME)',
    origin: 'JOR',
    destination: 'KOH',
    cargo: 'Bhut Jolokia Chillies & Mountain Spices (320 kg)',
    weightKg: 320,
    notes: 'Temperature-controlled cargo',
    status: 'in_transit',
    driverId: imranDriver?._id,
    driverName: imranDriver?.name,
    route: r2,
    lastLocation: { lat: 26.25, lng: 93.92, speed: 38, ts: Date.now() - 90000 },
    startedAt: Date.now() - 5400000,
    createdAt: Date.now() - 10800000,
    history: [
      { at: Date.now() - 10800000, event: 'Shipment created' },
      { at: Date.now() - 8000000, event: 'Assigned to Imran Ali (Driver)' },
      { at: Date.now() - 5400000, event: 'Trip started from Jorhat Hub' },
      { at: Date.now() - 1800000, event: 'En route via Dimapur' },
    ],
  });

  // Shipment 3: Assigned (Shillong -> Agartala)
  const r3 = findRoute('SHL', 'AGT', ctx);
  await shipments.insert({
    ref: 'NER-1003',
    msmeId: msmeUser?._id,
    msmeName: msmeUser?.name || 'Assam Tea Traders (MSME)',
    origin: 'SHL',
    destination: 'AGT',
    cargo: 'Lakadong High-Curcumin Turmeric (1,100 kg)',
    weightKg: 1100,
    notes: 'Direct transit to Agartala processing plant',
    status: 'assigned',
    driverId: rahulDriver?._id,
    driverName: rahulDriver?.name,
    route: r3,
    lastLocation: null,
    createdAt: Date.now() - 7200000,
    history: [
      { at: Date.now() - 7200000, event: 'Shipment created' },
      { at: Date.now() - 3600000, event: 'Assigned to Rahul Das (Driver)' },
    ],
  });

  // Shipment 4: Pending (Siliguri -> Gangtok)
  const r4 = findRoute('SIL', 'GTK', ctx);
  await shipments.insert({
    ref: 'NER-1004',
    msmeId: msmeUser?._id,
    msmeName: msmeUser?.name || 'Assam Tea Traders (MSME)',
    origin: 'SIL',
    destination: 'GTK',
    cargo: 'Handloom Silk & Cane Handicrafts (450 kg)',
    weightKg: 450,
    notes: 'Corridor dispatch ready',
    status: 'pending',
    driverId: null,
    driverName: null,
    route: r4,
    lastLocation: null,
    createdAt: Date.now() - 3600000,
    history: [
      { at: Date.now() - 3600000, event: 'Shipment booked by Shipper' },
    ],
  });

  // Shipment 5: Delivered (Guwahati -> Itanagar)
  const r5 = findRoute('GAU', 'ITA', ctx);
  await shipments.insert({
    ref: 'NER-1005',
    msmeId: msmeUser?._id,
    msmeName: msmeUser?.name || 'Assam Tea Traders (MSME)',
    origin: 'GAU',
    destination: 'ITA',
    cargo: 'Certified Agro Seeds & Supplies (920 kg)',
    weightKg: 920,
    notes: 'Delivered successfully',
    status: 'delivered',
    driverId: imranDriver?._id,
    driverName: imranDriver?.name,
    route: r5,
    lastLocation: { lat: 27.08, lng: 93.60, speed: 0, ts: Date.now() - 7200000 },
    deliveredAt: Date.now() - 7200000,
    deliveryProof: {
      recipientName: 'T. Riba (Itanagar Depot Supervisor)',
      remarks: 'All 46 containers received intact with seals verified',
      proofNote: 'Verified at destination bay 2',
    },
    startedAt: Date.now() - 21600000,
    createdAt: Date.now() - 28800000,
    history: [
      { at: Date.now() - 28800000, event: 'Shipment created' },
      { at: Date.now() - 25000000, event: 'Assigned to Imran Ali (Driver)' },
      { at: Date.now() - 21600000, event: 'Trip started' },
      { at: Date.now() - 14400000, event: 'Cleared Tezpur transshipment point' },
      { at: Date.now() - 7200000, event: 'Delivered to T. Riba (Itanagar Depot Supervisor)' },
    ],
  });

  // 4. Active Emergency Distress Signal
  await emergencies.insert({
    shipmentId: s1._id,
    type: 'breakdown',
    message: 'Coolant hose leak on steep gradient 18km before Haflong pass; roadside support dispatched',
    lat: 25.32,
    lng: 92.95,
    reportedBy: 'Rahul Das (Driver)',
    reporterId: rahulDriver?._id || 'demo-driver',
    reporterRole: 'driver',
    phone: '9000000002',
    resolved: false,
    createdAt: Date.now() - 1800000,
  });

  return true;
}

// A quiet starting point for the presentation: no shipments, storms or emergencies.
export async function seedCleanDemo(store) {
  await seedUsers(store);
  for (const name of ['shipments', 'tracking', 'hazards', 'emergencies', 'weatherOverrides']) {
    const c = store.col(name);
    for (const doc of await c.find()) await c.delete(doc._id);
  }
}
