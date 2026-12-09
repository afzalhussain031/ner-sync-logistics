import { useEffect, useRef, useState } from 'react';
import { get, isOffline, onLive, onNet, patchCachedShipment, postQueued, syncNow } from '../api.js';
import { useApp } from '../App.jsx';
import ShipmentProgress from '../ShipmentProgress.jsx';
import MapView from '../MapView.jsx';
import * as off from '../offline.js';
import { STATUS, confClass, fmtEta, pct, uid, useLoad, EMERGENCY_TYPES } from '../util.js';
import HazardForm from './HazardForm.jsx';

const km = (a, b) => Math.hypot((b[0] - a[0]) * 111, (b[1] - a[1]) * 111 * Math.cos((a[0] * Math.PI) / 180));

export default function Driver() {
  const { graph } = useApp();
  const list = useLoad(() => get('/shipments'));
  const hazards = useLoad(() => get('/hazards'));
  const [selId, setSel] = useState(null);
  const [mode, setMode] = useState('off'); // off | gps | sim
  const [last, setLast] = useState(null);
  const [speed, setSpeed] = useState(0);
  const [recorded, setRecorded] = useState(0);
  const [waiting, setWaiting] = useState(0);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // Delivery Modal State
  const [showDeliveryModal, setShowDeliveryModal] = useState(false);
  const [deliveryData, setDeliveryData] = useState({ recipientName: '', remarks: '' });

  // SOS Emergency Modal State
  const [showSosModal, setShowSosModal] = useState(false);
  const [sosData, setSosData] = useState({ type: 'breakdown', message: '' });
  const [modalErr, setModalErr] = useState('');

  const mine = (list.data || []).filter((s) => s.status !== 'delivered' && s.status !== 'cancelled');
  const cur = mine.find((s) => s._id === selId) || mine.find((s) => s.status === 'in_transit') || mine[0];
  const curRef = useRef(null); curRef.current = cur;
  const sim = useRef({ pos: null, targets: [], key: '' });

  // Reload when server pushes changes or connectivity returns
  useEffect(() => {
    const offs = [
      onLive('shipment', () => list.reload()),
      onLive('reroute', (c) => {
        list.reload();
        hazards.reload();
        setMsg('⚡ Route rerouted by dispatch: ' + c.map((x) => x.ref).join(', '));
      }),
      onLive('hazard', () => hazards.reload()),
      onNet(() => { if (!isOffline()) { list.reload(); hazards.reload(); } }),
    ];
    const t = setInterval(async () => setWaiting(await off.pendingCount()), 1500);
    return () => { offs.forEach((o) => o()); clearInterval(t); };
  }, []); // eslint-disable-line

  async function record(lat, lng, spd = 0) {
    const s = curRef.current;
    if (!s || s.status !== 'in_transit') return;
    try { await off.addPoint({ clientId: uid(), shipmentId: s._id, lat, lng, speed: spd, ts: Date.now() }); }
    catch { stopTracking(); setErr('Could not save GPS on this device. Free browser storage and retry.'); return; }
    setLast({ lat, lng });
    setSpeed(spd);
    setRecorded((n) => n + 1);
    if (!isOffline()) syncNow();
  }

  // GPS / Simulated drive
  const watch = useRef(null), timer = useRef(null);
  function stopTracking() {
    if (watch.current != null) navigator.geolocation.clearWatch(watch.current);
    clearInterval(timer.current);
    timer.current = null;
    watch.current = null;
    setMode('off');
    setSpeed(0);
  }

  function startGps() {
    if (!navigator.geolocation) { setErr('GPS is not available on this device'); return; }
    stopTracking();
    watch.current = navigator.geolocation.watchPosition(
      (p) => record(p.coords.latitude, p.coords.longitude, Math.round((p.coords.speed || 0) * 3.6)),
      (e) => { stopTracking(); setErr('GPS unavailable: ' + e.message + '. Use Simulate Drive for the presentation.'); },
      { enableHighAccuracy: true, maximumAge: 5000 }
    );
    setMode('gps');
  }

  function startSim() {
    stopTracking();
    if (!sim.current.targets.length) {
      sim.current = { pos: null, targets: [], key: '' };
    }
    setMode('sim');
    timer.current = setInterval(() => {
      const s = curRef.current;
      if (!s || s.status !== 'in_transit' || s.route.blocked) { stopTracking(); return; }
      const key = s.route.path.join('>');
      const st = sim.current;
      if (key !== st.key) {
        st.key = key;
        st.targets = s.route.coords.slice();
        if (!st.pos) st.pos = st.targets.shift();
      }
      const t = st.targets[0];
      if (!t) {
        setMsg('Destination reached — tap Confirm Delivery to complete the shipment.');
        stopTracking();
        return;
      }
      const d = km(st.pos, t), step = 2.5; // Accelerated demo; leaves time to explain offline recording.
      if (d <= step) {
        st.pos = t;
        st.targets.shift();
      } else {
        st.pos = [st.pos[0] + ((t[0] - st.pos[0]) * step) / d, st.pos[1] + ((t[1] - st.pos[1]) * step) / d];
      }
      record(st.pos[0], st.pos[1], 42);
    }, 1200);
  }

  useEffect(() => () => stopTracking(), []); // eslint-disable-line

  useEffect(() => {
    if (!showDeliveryModal && !showSosModal) return;
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) {
        setShowDeliveryModal(false);
        setShowSosModal(false);
        setModalErr('');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showDeliveryModal, showSosModal, busy]);

  useEffect(() => { stopTracking(); setLast(null); sim.current = { pos: null, targets: [], key: '' }; setRecorded(0); }, [cur?._id]);

  async function startTrip() {
    if (busy) return; setBusy(true);
    setErr(''); setMsg('');
    try {
      const r = await postQueued(`/shipments/${cur._id}/start`);
      if (r.queued) {
        patchCachedShipment(cur._id, { status: 'in_transit' });
        setMsg('Trip start saved offline — will sync automatically when network returns.');
      }
      sim.current = { pos: null, targets: [], key: '' };
      await list.reload();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  async function submitDelivery(e) {
    e.preventDefault();
    if (busy) return;
    const recipientName = deliveryData.recipientName.trim();
    if (!recipientName) { setModalErr('Recipient name is required.'); return; }
    setBusy(true);
    setErr(''); setModalErr(''); setMsg('');
    try {
      const r = await postQueued(`/shipments/${cur._id}/deliver`, {
        recipientName,
        remarks: deliveryData.remarks.trim(),
      });
      if (r.queued) {
        patchCachedShipment(cur._id, { status: 'delivered' });
        setMsg('Delivery saved on device — will sync when network returns.');
      } else {
        setMsg('Consignment marked as delivered successfully.');
      }
      stopTracking();
      setShowDeliveryModal(false);
      setDeliveryData({ recipientName: '', remarks: '' });
      await list.reload();
    } catch (e2) { setModalErr(e2.message); } finally { setBusy(false); }
  }

  async function triggerEmergency(e) {
    e.preventDefault();
    if (busy) return;
    const message = sosData.message.trim();
    if (!message) { setModalErr('Please describe the emergency or landmark.'); return; }
    setBusy(true);
    setErr(''); setModalErr(''); setMsg('');
    const fallbackNode = cur?.origin ? graph.nodes[cur.origin] : null;
    const lat = last?.lat ?? cur?.lastLocation?.lat ?? fallbackNode?.lat;
    const lng = last?.lng ?? cur?.lastLocation?.lng ?? fallbackNode?.lng;
    try {
      const r = await postQueued('/emergency', {
        shipmentId: cur?._id,
        type: sosData.type,
        message,
        lat,
        lng,
      });
      setShowSosModal(false);
      setSosData({ type: 'breakdown', message: '' });
      setMsg(r.queued
        ? 'SOS saved on this device. It has not been sent yet; reconnect to upload it.'
        : '🚨 SOS Distress signal transmitted! Alert sent to the fleet dashboard. External emergency services are not contacted by this app.'
      );
    } catch (e2) { setModalErr(e2.message); } finally { setBusy(false); }
  }

  if (list.loading) return <div className="center">Loading active driver missions…</div>;

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.5rem' }}>
        <div>
          <h1>My Delivery</h1>
          <p style={{ margin: 0 }}><small>Offline-first burst tracking, automatic hill rerouting, and emergency SOS assistance.</small></p>
        </div>
        <button className="sos" onClick={() => { setModalErr(''); setShowSosModal(true); }}>
          🚨 Emergency SOS
        </button>
      </div>

      {msg && <div className="ok" role="status">{msg}</div>}
      {list.error && <div className="err" role="alert">{list.error} <button className="small ghost" onClick={list.reload}>Retry</button></div>}
      {hazards.error && <div className="err" role="alert">Could not load road alerts: {hazards.error}</div>}
      {err && <div className="err" role="alert">{err}</div>}

      {isOffline() && (
        <div className="note">
          📵 <b>Offline demonstration active.</b> High altitude mountain dead-zone simulation. GPS points and supported actions are saved on this device and uploaded when connectivity returns.
        </div>
      )}

      {!list.error && mine.length === 0 && (
        <div className="card">
          <h2>No Assigned Shipments</h2>
          <small>Ask your fleet operator to assign an active consignment to your driver account, then refresh.</small>
        </div>
      )}

      {mine.length > 1 && (
        <div className="card row">
          <label>
            Switch Active Shipment
            <select value={cur?._id} onChange={(e) => setSel(e.target.value)}>
              {mine.map((s) => (
                <option key={s._id} value={s._id}>{s.ref} — {s.cargo} ({STATUS[s.status]})</option>
              ))}
            </select>
          </label>
        </div>
      )}

      {cur && <ShipmentProgress status={cur.status} />}
      {cur && (
        <div className="grid g2">
          <div className="card">
            <h2><span className="code-tag">{cur.ref}</span> · {cur.cargo}</h2>
            <p style={{ margin: '0 0 .5rem', fontSize: '0.95rem' }}>
              <span className={'pill ' + (cur.status === 'in_transit' ? 'warn' : 'blue')}>{STATUS[cur.status]}</span> &nbsp;
              <b>{(cur.route?.path || []).map((p) => graph.nodes[p]?.name || p).join(' → ')}</b>
            </p>
            <p style={{ margin: '0 0 .8rem', fontSize: '0.9rem' }}>
              {cur.route?.blocked ? (
                <span className="pill bad">Route Blocked — Hold Position</span>
              ) : (
                <>Distance: <b>{cur.route?.km ?? '—'} km</b> · Estimated duration: <b>{fmtEta(cur.route?.etaMinutes)}</b> · Route score: <span className={'pill ' + confClass(cur.route?.confidence)}>{pct(cur.route?.confidence)}</span></>
              )}
            </p>

            {cur.route?.blocked && (
              <div className="err">⚠ All roads ahead are currently blocked by landslides! Hold position safely.</div>
            )}

            {/* Trip Action Controls */}
            {cur.status === 'assigned' && (
              <button disabled={busy || cur.route?.blocked} onClick={startTrip} style={{ width: '100%', marginBottom: '0.75rem' }}>
                ▶ Start Trip
              </button>
            )}

            {cur.status === 'in_transit' && (
              <>
                <div className="row" style={{ marginBottom: '0.75rem' }}>
                  {mode === 'off' && (
                    <>
                      <button disabled={cur.route?.blocked} onClick={startGps}>📍 Real GPS Tracking</button>
                      <button disabled={cur.route?.blocked} className="green" onClick={startSim} title="Simulates real drive telemetry">
                        🧪 Simulate Drive
                      </button>
                    </>
                  )}
                  {mode !== 'off' && (
                    <button className="red" onClick={stopTracking}>
                      ■ Stop Telemetry ({mode === 'gps' ? 'GPS' : 'Simulation'})
                    </button>
                  )}
                </div>

                <button className="green" onClick={() => { setModalErr(''); setShowDeliveryModal(true); }} style={{ width: '100%', marginBottom: '0.75rem' }}>
                  ✔ Confirm Delivery
                </button>
              </>
            )}

            {/* Telemetry Status Box */}
            <div style={{ padding: '0.75rem', background: '#f8fafc', borderRadius: '8px', border: '1px solid var(--line)', marginTop: '0.5rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <small>Tracking Pings Recorded:</small> <b>{recorded}</b>
                </div>
                {speed > 0 && (
                  <span className="pill green">Speed: {speed} km/h</span>
                )}
              </div>
              {last && <small style={{ display: 'block', marginTop: '0.2rem' }}>Last GPS: {last.lat.toFixed(4)}, {last.lng.toFixed(4)}</small>}
              <div style={{ marginTop: '0.4rem' }}>
                <small>Waiting in Outbox: <b>{waiting}</b> item(s)</small>
                {waiting > 0 && !isOffline() && (
                  <button className="small ghost" onClick={() => syncNow()} style={{ marginLeft: '0.5rem' }}>
                    Sync Now
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="card">
            <h2>Delivery Route</h2>
            <MapView
              graph={graph}
              routes={cur.route?.coords?.length ? [{ coords: cur.route.coords, label: cur.ref, origin: cur.origin, destination: cur.destination }] : []}
              hazardEdges={(hazards.data || []).filter((h) => !h.resolved)}
              vehicles={last ? [{ lat: last.lat, lng: last.lng, label: 'You (Truck)' }] : cur.lastLocation ? [{ lat: cur.lastLocation.lat, lng: cur.lastLocation.lng, label: 'Last known' }] : []}
              height={320}
              fitKey={cur._id + (cur.route?.path || []).join()}
            />
          </div>
        </div>
      )}

      {/* Road Hazard Reporting Form */}
      <div className="card">
        <h2>Report Road Hazard on Route</h2>
        <small>Encountered a rockfall, mudslide, or damaged bridge? Report it below to instantly recalculate routes for all regional trucks.</small>
        <HazardForm
          graph={graph}
          onDone={(m) => { setErr(''); setMsg(m); hazards.reload(); list.reload(); }}
          onError={setErr}
        />
      </div>

      {/* Modal: Mark Delivered */}
      {showDeliveryModal && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget && !busy) { setShowDeliveryModal(false); setModalErr(''); } }}
          style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.45)', backdropFilter: 'blur(6px)', display: 'grid', placeItems: 'center', zIndex: 2000, padding: '1rem' }}
        >
          <form className="card" onSubmit={submitDelivery} style={{ maxWidth: '440px', width: '100%', margin: 0, boxShadow: 'var(--shadow-lg)' }}>
            <h2>Confirm Consignment Delivery</h2>
            {modalErr && <div className="err" role="alert">{modalErr}</div>}
            <label>
              Recipient Name / Representative
              <input
                value={deliveryData.recipientName}
                onChange={(e) => setDeliveryData({ ...deliveryData, recipientName: e.target.value })}
                placeholder="e.g. S. Sharma (Warehouse Mgr)"
                required
              />
            </label>
            <label>
              Delivery Notes / Remarks
              <input
                value={deliveryData.remarks}
                onChange={(e) => setDeliveryData({ ...deliveryData, remarks: e.target.value })}
                placeholder="e.g. Received intact with seal unbroken"
              />
            </label>
            <div className="row" style={{ marginTop: '1rem' }}>
              <button disabled={busy} type="submit" className="green">{busy ? 'Confirming…' : 'Confirm Delivery'}</button>
              <button disabled={busy} type="button" className="ghost" onClick={() => { setShowDeliveryModal(false); setModalErr(''); }}>Cancel</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Emergency SOS */}
      {showSosModal && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget && !busy) { setShowSosModal(false); setModalErr(''); } }}
          style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.5)', backdropFilter: 'blur(6px)', display: 'grid', placeItems: 'center', zIndex: 2000, padding: '1rem' }}
        >
          <form className="card" onSubmit={triggerEmergency} style={{ maxWidth: '440px', width: '100%', margin: 0, borderTop: '3px solid var(--bad)', boxShadow: 'var(--shadow-lg)' }}>
            <h2 style={{ color: 'var(--bad)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>🚨 Trigger Emergency SOS Alert</h2>
            <small>Transmits high-priority distress signal to fleet dispatchers and command centres (saved on device while offline).</small>
            {modalErr && <div className="err" role="alert" style={{ marginTop: '0.75rem', marginBottom: 0 }}>{modalErr}</div>}
            <label style={{ marginTop: '0.75rem' }}>
              Emergency Category
              <select value={sosData.type} onChange={(e) => setSosData({ ...sosData, type: e.target.value })}>
                {Object.entries(EMERGENCY_TYPES).map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
            </label>
            <label>
              Situation Details / Landmarks
              <input
                value={sosData.message}
                onChange={(e) => setSosData({ ...sosData, message: e.target.value })}
                placeholder="e.g. Engine stall on steep incline 12km before Haflong"
                required
              />
            </label>
            <div className="row" style={{ marginTop: '1rem' }}>
              <button disabled={busy} type="submit" className="red">{busy ? 'Broadcasting…' : 'Broadcast Distress SOS'}</button>
              <button disabled={busy} type="button" className="ghost" onClick={() => { setShowSosModal(false); setModalErr(''); }}>Close</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
