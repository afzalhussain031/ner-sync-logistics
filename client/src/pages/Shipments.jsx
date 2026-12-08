import { useEffect, useState } from 'react';
import { get, onLive, post } from '../api.js';
import { useApp } from '../App.jsx';
import ShipmentProgress from '../ShipmentProgress.jsx';
import MapView from '../MapView.jsx';
import { STATUS, confClass, fmtEta, pct, useLoad, when } from '../util.js';

const STATUS_PILL = {
  pending: 'gray',
  assigned: 'blue',
  in_transit: 'warn',
  delivered: 'good',
  cancelled: 'bad',
};

export default function Shipments() {
  const { user, graph } = useApp();
  const list = useLoad(() => get('/shipments'));
  const drivers = useLoad(async () => (user.role === 'msme' ? [] : get('/drivers')));
  const hazards = useLoad(() => get('/hazards'));
  const weather = useLoad(() => get('/weather'));
  const [sel, setSel] = useState(null);
  const [filterStatus, setFilterStatus] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [form, setForm] = useState({ origin: 'GAU', destination: 'SLC', cargo: '', weightKg: '', notes: '' });
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [track, setTrack] = useState([]);

  useEffect(() => {
    const offs = ['shipment', 'reroute', 'tracking'].map((e) => onLive(e, () => list.reload()));
    return () => offs.forEach((o) => o());
  }, []); // eslint-disable-line

  useEffect(() => {
    let current = true;
    setPreview(null);
    setPreviewError('');
    if (form.origin === form.destination) {
      setPreviewError('Origin and destination must be different.');
      return;
    }
    post('/route/preview', { from: form.origin, to: form.destination })
      .then((route) => { if (current) { setPreview(route); setPreviewError(''); } })
      .catch((e) => { if (current) { setPreview(null); setPreviewError(e.message || 'No safe route available.'); } });
    return () => { current = false; };
  }, [form.origin, form.destination]);

  const name = (id) => graph.nodes[id]?.name || id;

  const filteredShipments = (list.data || []).filter((s) => {
    if (filterStatus !== 'all' && s.status !== filterStatus) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const match =
        (s.ref && s.ref.toLowerCase().includes(q)) ||
        (s.cargo && s.cargo.toLowerCase().includes(q)) ||
        (s.driverName && s.driverName.toLowerCase().includes(q)) ||
        (s.msmeName && s.msmeName.toLowerCase().includes(q)) ||
        name(s.origin).toLowerCase().includes(q) ||
        name(s.destination).toLowerCase().includes(q);
      if (!match) return false;
    }
    return true;
  });

  const selected = filteredShipments.find((s) => s._id === sel);

  useEffect(() => {
    if (!selected) { setTrack([]); return; }
    get('/tracking/' + selected._id).then(setTrack).catch(() => setTrack([]));
  }, [sel, selected?._id, selected?.lastLocation?.ts]); // eslint-disable-line

  async function create(e) {
    e.preventDefault(); if (busy) return;
    const cargo = form.cargo.trim();
    if (!cargo) { setErr('Describe the cargo'); return; }
    setBusy(true); setErr(''); setMsg('');
    try {
      const s = await post('/shipments', { ...form, cargo, notes: form.notes.trim() });
      setForm({ ...form, cargo: '', weightKg: '', notes: '' });
      await list.reload();
      setSel(s._id);
      setMsg(`Shipment ${s.ref} booked successfully.`);
    } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  }

  async function assign(id, driverId) {
    if (!driverId || busy) return;
    setBusy(true);
    setErr(''); setMsg('');
    try {
      await post(`/shipments/${id}/assign`, { driverId });
      setMsg('Driver assigned successfully.');
      list.reload();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  async function cancelShipment(id) {
    if (busy) return;
    if (!window.confirm('Are you sure you want to cancel this shipment?')) return;
    setBusy(true);
    setErr(''); setMsg('');
    try {
      await post(`/shipments/${id}/cancel`, {});
      setMsg('Shipment cancelled.');
      list.reload();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  async function reroute(id) {
    if (busy) return;
    setBusy(true);
    setErr(''); setMsg('');
    try {
      const updated = await post(`/shipments/${id}/reroute`, {});
      setMsg(`Route recalculated: ${updated.route.path.map((p) => graph.nodes[p]?.name).join(' → ')}`);
      list.reload();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  const canBook = user.role !== 'driver';

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.5rem' }}>
        <div>
          <h1>{user.role === 'msme' ? 'My Shipments' : 'Freight Shipments'}</h1>
          <p style={{ margin: 0 }}><small>Create, dispatch, assign, and inspect intelligent routes across the region.</small></p>
        </div>
      </div>

      {msg && <div className="ok">{msg}</div>}
      {list.error && <div className="err" role="alert">{list.error} <button onClick={list.reload}>Retry</button></div>}
      {user.role !== 'msme' && drivers.error && <div className="err" role="alert">Could not load driver list: {drivers.error}</div>}
      <p><small>Select a shipment row to view its route and timeline.</small></p>
      {err && <div className="err">{err}</div>}

      {/* Booking Form for MSME and Fleet */}
      {canBook && (
        <form className="card" onSubmit={create}>
          <h2>📦 Book New Freight Consignment</h2>
          <button type="button" className="ghost small" onClick={() => setForm({ origin: 'GAU', destination: 'SLC', cargo: 'Assam Tea', weightKg: '200', notes: 'College presentation demo' })}>Use demo: Tea · Guwahati → Silchar · 200 kg</button>
          <div className="row">
            <label>
              Origin Terminal
              <select value={form.origin} onChange={(e) => setForm({ ...form, origin: e.target.value })}>
                {Object.entries(graph.nodes).map(([id, n]) => (
                  <option key={id} value={id}>{n.name} ({id})</option>
                ))}
              </select>
            </label>
            <label>
              Destination Terminal
              <select value={form.destination} onChange={(e) => setForm({ ...form, destination: e.target.value })}>
                {Object.entries(graph.nodes).map(([id, n]) => (
                  <option key={id} value={id}>{n.name} ({id})</option>
                ))}
              </select>
            </label>
            <label>
              Cargo Description
              <input
                value={form.cargo}
                onChange={(e) => setForm({ ...form, cargo: e.target.value })}
                placeholder="e.g. Assam CTC Tea (500 kg)"
                required
              />
            </label>
            <label>
              Gross Weight (kg)
              <input
                type="number"
                min="0"
                value={form.weightKg}
                onChange={(e) => setForm({ ...form, weightKg: e.target.value })}
                placeholder="500"
              />
            </label>
            <label>
              Handling Notes
              <input
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="e.g. Keep dry, fragile consignment"
              />
            </label>
          </div>

          {preview && (
            <div className="note" style={{ marginTop: '0.75rem' }}>
              Route Preview: <b>{preview.path.map(name).join(' → ')}</b> · {preview.km} km · Estimated duration <b>{fmtEta(preview.etaMinutes)}</b> ·
              Route score <span className={'pill ' + confClass(preview.confidence)}>{pct(preview.confidence)}</span>
              {preview.hazardCount > 0 && <span style={{ color: 'var(--bad)', fontWeight: 700 }}> · passes near active terrain hazard!</span>}
            </div>
          )}
          {!preview && previewError && (
            <div className="err" style={{ marginTop: '0.75rem', marginBottom: 0 }}>{previewError}</div>
          )}

          <div style={{ marginTop: '0.75rem' }}>
            <button disabled={busy || !preview}>{busy ? 'Booking…' : 'Book Shipment'}</button> <small>{!preview ? (previewError ? 'Resolve route issue to book.' : 'Calculating route…') : 'Next: a fleet operator assigns your driver.'}</small>
          </div>
        </form>
      )}

      {/* Toolbar: Search & Status Filters */}
      <div className="toolbar">
        <div className="filter-tabs">
          {['all', 'pending', 'assigned', 'in_transit', 'delivered', 'cancelled'].map((st) => (
            <button
              key={st}
              type="button"
              className={'tab-btn ' + (filterStatus === st ? 'active' : '')}
              onClick={() => setFilterStatus(st)}
            >
              {st === 'all' ? 'All Shipments' : STATUS[st] || st}
            </button>
          ))}
        </div>
        <div style={{ minWidth: '220px', flex: '0 1 300px' }}>
          <input
            type="search"
            placeholder="🔍 Search ref, cargo, driver, city…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      {/* Shipments Table */}
      <div className="card">
        <table>
          <thead>
            <tr>
              <th>Shipment Ref</th>
              <th>Cargo</th>
              <th>Corridor Lane</th>
              <th>Status</th>
              <th>Duration & Route</th>
              <th>{user.role === 'msme' ? 'Driver' : 'Driver Assignment'}</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredShipments.map((s) => (
              <tr
                key={s._id}
                className={'click ' + (sel === s._id ? 'selected' : '')}
                onClick={() => setSel(s._id)}
              >
                <td>
                  <span className="code-tag">{s.ref}</span><br />
                  <small style={{ display: 'inline-block', marginTop: '0.25rem' }}>{s.msmeName}</small>
                </td>
                <td>
                  {s.cargo}
                  {s.weightKg ? <><br /><small>{s.weightKg} kg</small></> : null}
                </td>
                <td>
                  <b>{name(s.origin)}</b> → <b>{name(s.destination)}</b>
                </td>
                <td>
                  <span className={'pill ' + STATUS_PILL[s.status]}>{STATUS[s.status]}</span>
                </td>
                <td>
                  {s.status === 'delivered' ? (
                    <small>Delivered {when(s.deliveredAt)}</small>
                  ) : s.status === 'cancelled' ? (
                    <small style={{ color: 'var(--bad)' }}>Cancelled</small>
                  ) : (
                    <>
                      <b>{fmtEta(s.route?.etaMinutes)}</b>
                      {s.route?.blocked && <div className="pill bad" style={{ marginTop: '0.2rem' }}>Blocked</div>}
                    </>
                  )}
                </td>
                <td onClick={(e) => e.stopPropagation()}>
                  {user.role === 'msme' || s.status === 'in_transit' || s.status === 'delivered' || s.status === 'cancelled' ? (
                    s.driverName || '—'
                  ) : (
                    <select
                      disabled={busy}
                      value={s.driverId || ''}
                      onChange={(e) => assign(s._id, e.target.value)}
                      style={{ padding: '0.35rem 0.5rem', fontSize: '0.82rem' }}
                    >
                      <option value="">Assign Driver…</option>
                      {(drivers.data || []).map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                  )}
                </td>
                <td onClick={(e) => e.stopPropagation()}>
                  {(s.status === 'pending' || s.status === 'assigned') && (
                    <button disabled={busy} className="small ghost" style={{ color: 'var(--bad)' }} onClick={() => cancelShipment(s._id)}>
                      Cancel
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {filteredShipments.length === 0 && (
              <tr>
                <td colSpan="7" style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--txt-muted)' }}>
                  No matching shipments found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Selected Shipment Details Inspection */}
      {selected && <ShipmentProgress status={selected.status} />}
      {selected && (
        <div className="grid g2">
          <div className="card">
            <h2>{selected.ref} — Route & Telemetry</h2>
            <MapView
              graph={graph}
              weather={weather.data}
              routes={[
                ...(selected.route?.coords?.length ? [{ coords: selected.route.coords, label: selected.ref, origin: selected.origin, destination: selected.destination }] : []),
                ...(track.length > 1 ? [{ coords: track.map((p) => [p.lat, p.lng]), color: '#e36414', dashed: true }] : []),
              ]}
              hazardEdges={(hazards.data || []).filter((h) => !h.resolved)}
              vehicles={selected.lastLocation ? [{ lat: selected.lastLocation.lat, lng: selected.lastLocation.lng, label: `${selected.ref} (${selected.driverName || 'Truck'})` }] : []}
              height={320}
              fitKey={selected._id + (selected.route?.path || []).join()}
            />

            <div style={{ marginTop: '0.75rem', fontSize: '0.9rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                <div>
                  <b>Corridor:</b> {(selected.route?.path || []).map(name).join(' → ')} ({selected.route?.km ?? '—'} km)
                </div>
                <div>
                  Estimated duration: <b>{fmtEta(selected.route?.etaMinutes)}</b> · Route score: <span className={'pill ' + confClass(selected.route?.confidence)}>{pct(selected.route?.confidence)}</span>
                </div>
              </div>

              {/* City-by-city route breakdown */}
              <div style={{ marginTop: '0.75rem', padding: '0.65rem 0.85rem', background: '#f8fafc', borderRadius: '8px', border: '1px solid var(--line)' }}>
                <small style={{ fontWeight: 700, textTransform: 'uppercase', color: 'var(--txt-muted)' }}>Waypoints & Weather Conditions</small>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.35rem' }}>
                  {(selected.route?.path || []).map((id, idx) => {
                    const w = weather.data?.nodes?.[id];
                    return (
                      <span key={`${id}-${idx}`} style={{ fontSize: '0.8rem', background: '#fff', border: '1px solid var(--line)', padding: '0.2rem 0.5rem', borderRadius: '6px' }}>
                        {idx + 1}. {name(id)} {w ? `(${w.precipitation} mm/h rain)` : ''}
                      </span>
                    );
                  })}
                </div>
              </div>

              {user.role !== 'msme' && selected.status !== 'delivered' && selected.status !== 'cancelled' && (
                <div style={{ marginTop: '0.75rem' }}>
                  <button disabled={busy} className="ghost small" onClick={() => reroute(selected._id)}>
                    ⚡ Recalculate Route
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="card">
            <h2>Shipment Timeline</h2>
            <ul className="timeline">
              {[...selected.history].reverse().map((h, i) => (
                <li key={i}>
                  <b>{h.event}</b>
                  <small>{when(h.at)}</small>
                </li>
              ))}
            </ul>

            {selected.deliveryProof && (
              <div style={{ marginTop: '1rem', padding: '0.75rem', background: 'var(--good-bg)', border: '1px solid #a7f3d0', borderRadius: '8px' }}>
                <b style={{ color: 'var(--good)' }}>✔ Delivery Proof Recorded:</b>
                {selected.deliveryProof.recipientName && <div>Recipient: <b>{selected.deliveryProof.recipientName}</b></div>}
                {selected.deliveryProof.remarks && <div>Remarks: <em>{selected.deliveryProof.remarks}</em></div>}
              </div>
            )}

            {selected.lastLocation && (
              <p style={{ marginTop: '1rem' }}>
                <small>
                  🛰 Last Telemetry GPS Fix: {when(selected.lastLocation.ts)} ({track.length} GPS pings logged)
                </small>
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}
