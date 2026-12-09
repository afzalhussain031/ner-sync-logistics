import { useEffect, useState } from 'react';
import { get, onLive, post } from '../api.js';
import { useApp } from '../App.jsx';
import MapView from '../MapView.jsx';
import { STATUS, confClass, fmtEta, pct, useLoad, roadLabel, when, EMERGENCY_TYPES } from '../util.js';

export default function Dashboard() {
  const { user, graph } = useApp();
  const stats = useLoad(() => get('/analytics'));
  const weather = useLoad(() => get('/weather'));
  const ships = useLoad(() => get('/shipments'));
  const hazards = useLoad(() => get('/hazards'));
  const emergencies = useLoad(() => get('/emergency'));
  const [live, setLive] = useState({});
  const [storm, setStorm] = useState({ node: 'KOH', precipitation: 8 });
  const [err, setErr] = useState('');
  const [stormBusy, setStormBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [refreshingWeather, setRefreshingWeather] = useState(false);
  const canControl = user.role !== 'msme';

  useEffect(() => {
    const offs = [
      onLive('tracking', (p) => setLive((l) => ({ ...l, [p.shipmentId]: p }))),
      onLive('shipment', () => { ships.reload(); stats.reload(); weather.reload(); }),
      onLive('hazard', () => { hazards.reload(); stats.reload(); }),
      onLive('reroute', () => { ships.reload(); stats.reload(); weather.reload(); }),
      onLive('emergency', () => { emergencies.reload(); stats.reload(); }),
      onLive('emergency_resolved', () => { emergencies.reload(); stats.reload(); }),
    ];
    return () => offs.forEach((o) => o());
  }, []); // eslint-disable-line

  const active = (ships.data || []).filter((s) => ['assigned', 'in_transit'].includes(s.status));
  const openHazards = (hazards.data || []).filter((h) => !h.resolved);
  const openEmergencies = (emergencies.data || []).filter((e) => !e.resolved);

  const vehicles = active.filter((s) => s.lastLocation || live[s._id]).map((s) => {
    const p = live[s._id] || s.lastLocation;
    return { lat: p.lat, lng: p.lng, label: `${s.ref} · ${s.cargo}` };
  });

  const routes = active.filter((s) => s.route?.coords?.length).map((s, i) => ({
    coords: s.route.coords,
    label: s.ref,
    color: ['#0f766e', '#2563eb', '#7c3aed', '#059669', '#d97706'][i % 5],
  }));

  const a = stats.data;

  async function simulate(clear) {
    setErr(''); setMsg('');
    if (!clear && (storm.precipitation === '' || Number.isNaN(Number(storm.precipitation)))) {
      setErr('Enter a rain intensity between 0 and 25 mm/h.');
      return;
    }
    setStormBusy(true);
    try {
      const r = await post('/weather/simulate', {
        node: storm.node,
        precipitation: clear ? null : Number(storm.precipitation),
      });
      setMsg(r.rerouted.length ? `Storm simulation updated — ${r.rerouted.length} shipment(s) auto-rerouted` : 'Weather updated — current routes retained');
      weather.reload(); ships.reload(); stats.reload();
    } catch (e) { setErr(e.message); } finally { setStormBusy(false); }
  }

  async function refreshWeather() {
    setErr(''); setMsg(''); setRefreshingWeather(true);
    try {
      await post('/weather/refresh', {});
      await weather.reload();
      await stats.reload();
      setMsg('Live Open-Meteo weather conditions refreshed successfully');
    } catch (e) {
      setErr(e.message);
    } finally {
      setRefreshingWeather(false);
    }
  }

  async function resolveEmergency(id) {
    setErr(''); setMsg('');
    try {
      await post(`/emergency/${id}/resolve`, {});
      setMsg('Emergency alert acknowledged and marked resolved.');
      emergencies.reload();
      stats.reload();
    } catch (e) {
      setErr(e.message);
    }
  }

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.75rem' }}>
        <div>
          <h1>{user.role === 'admin' ? 'Regional Command Centre' : user.role === 'fleet' ? 'Fleet Operations Dashboard' : 'Shipper Dashboard'}</h1>
          <p style={{ margin: 0 }}><small>Live real-time monitoring of freight corridors, microclimate risks, and mountain road blockades across NER.</small></p>
        </div>
        {canControl && (
          <button className="ghost small" onClick={refreshWeather} disabled={refreshingWeather}>
            🔄 {refreshingWeather ? 'Refreshing…' : 'Refresh Live Weather'}
          </button>
        )}
      </div>

      {msg && <div className="ok">{msg}</div>}
      {err && <div className="err" role="alert">{err}</div>}
      {(weather.error || hazards.error || emergencies.error) && <div className="err">Some information could not load. Check the connection and refresh.</div>}
      {active.some(s => s.route?.blocked) && <div className="err" role="alert"><b>Route blocked.</b> One or more deliveries must hold position until a route becomes available.</div>}
      {stats.error && <div className="err">{stats.error}</div>}

      {/* Emergency Distress Alert Banner */}
      {openEmergencies.length > 0 && (
        <div className="sos-banner" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div style={{ fontWeight: 800, fontSize: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span>🚨</span> ACTIVE EMERGENCY SOS ({openEmergencies.length})
          </div>
          {openEmergencies.map((emg) => (
            <div key={emg._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', paddingTop: '0.35rem', borderTop: '1px solid rgba(185, 28, 28, 0.15)' }}>
              <div style={{ fontSize: '0.88rem', flex: '1 1 260px' }}>
                <b>{EMERGENCY_TYPES[emg.type] || emg.type}</b> — Reported by {emg.reportedBy} {emg.phone ? `(${emg.phone})` : ''} · {when(emg.createdAt)}
                {emg.message && <div style={{ color: '#450a0a', fontStyle: 'italic', marginTop: '0.15rem' }}>"{emg.message}"</div>}
              </div>
              {canControl && (
                <button className="small green" onClick={() => resolveEmergency(emg._id)}>
                  ✔ Resolve Alert
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="workflow-guide"><b>Your delivery, step by step</b><span>Book → Assign driver → Start trip → Track → Reroute if needed → Deliver</span></div>
      {/* KPI Stats */}
      {a && (
        <div className="stats">
          <div className="stat">
            <b>{a.total}</b>
            <span>Total Shipments</span>
          </div>
          <div className="stat">
            <b style={{ color: 'var(--blue)' }}>{a.byStatus?.in_transit || 0}</b>
            <span>In Transit</span>
          </div>
<div className="stat">
            <b style={{ color: 'var(--good)' }}>{a.byStatus?.delivered || 0}</b>
            <span>Delivered</span>
          </div>
<div className="stat">
            <b style={{ color: a.activeHazards ? 'var(--bad)' : 'var(--good)' }}>{a.activeHazards}</b>
            <span>Active Road Hazards</span>
          </div>
        </div>
      )}

      {/* Live Network Map */}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.5rem' }}>
          <h2>Live Corridor Map</h2>
          <small>
            <span style={{ color: '#059669' }}>● Start</span> · <span style={{ color: '#7c3aed' }}>● Finish</span> ·
            <span style={{ color: '#dc2626' }}> ⚠ Hazards</span> · 🚚 Live Trucks ({vehicles.length})
          </small>
        </div>
        <MapView
          graph={graph}
          weather={weather.data}
          routes={routes}
          hazardEdges={openHazards}
          vehicles={vehicles}
          emergencies={openEmergencies}
          height={430}
          fitKey={active.map((s) => (s.route?.path || []).join()).join('|') + openEmergencies.length}
        />
      </div>

      {/* Active Shipments & Road Hazards Grid */}
      <div className="grid g2">
        <div className="card">
          <h2>Active Shipments ({active.length})</h2>
          {active.length === 0 ? (
            <p><small>No shipments currently moving. Book a shipment in {user.role === 'msme' ? 'My Shipments' : 'Shipments'}.</small></p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Shipment & Cargo</th>
                  <th>Route Lane</th>
                  <th>Duration</th>
                  <th>Route score</th>
                </tr>
              </thead>
              <tbody>
                {active.map((s) => (
                  <tr key={s._id}>
                    <td>
                      <span className="code-tag">{s.ref}</span><br />
                      <small style={{ display: 'inline-block', marginTop: '0.25rem' }}>{s.cargo}</small>
                    </td>
                    <td>
                      {(s.route?.path || []).map((p) => graph.nodes[p]?.name || p).join(' → ')}
                      <br />
                      <small><span className="pill blue">{STATUS[s.status]}</span> {s.driverName ? `· ${s.driverName}` : ''}</small>
                    </td>
                    <td>{s.route?.blocked ? <span className="pill bad">Blocked</span> : <b>{fmtEta(s.route?.etaMinutes)}</b>}</td>
                    <td>
                      {s.route?.blocked ? (
                        <span className="pill bad">Hold</span>
                      ) : (
                        <span className={'pill ' + confClass(s.route?.confidence)}>
                          {pct(s.route?.confidence)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="card">
          <h2>Active Terrain Alerts ({openHazards.length})</h2>
          {openHazards.length === 0 ? (
            <p><small>No active road hazards reported.</small></p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Road Segment</th>
                  <th>Severity</th>
                </tr>
              </thead>
              <tbody>
                {openHazards.slice(0, 6).map((h) => (
                  <tr key={h._id}>
                    <td>
                      <b>{roadLabel(h.edgeId, graph.nodes)}</b><br />
                      <small style={{ textTransform: 'capitalize' }}>
                        {h.type} · {h.note || 'No notes'} · {h.reportedBy}
                      </small>
                    </td>
                    <td>
                      <span className="sev" style={{ background: h.severity >= 4 ? 'var(--bad)' : 'var(--warn)' }}>
                        {h.severity}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Weather Risk & Storm Simulator Grid */}
      <div className="grid g2">
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
            <h2>Current Weather Conditions</h2>
            <small>Source: {weather.data?.source || 'loading…'}</small>
          </div>
          <table>
            <thead>
              <tr>
                <th>City Node</th>
                <th>Precipitation</th>
                <th>Risk Level</th>
              </tr>
            </thead>
            <tbody>
              {weather.data && Object.values(weather.data.nodes)
                .sort((x, y) => y.risk - x.risk)
                .slice(0, 7)
                .map((n) => (
                  <tr key={n.name}>
                    <td>
                      <b>{n.name}</b>
                      {n.simulated && <small style={{ color: 'var(--warn)' }}> (simulated)</small>}
                    </td>
                    <td>{n.precipitation} mm/h</td>
                    <td style={{ width: '38%' }}>
                      <div className="bar">
                        <div
                          style={{
                            width: `${Math.round(n.risk * 100)}%`,
                            background: n.risk >= 0.6 ? 'var(--bad)' : n.risk >= 0.3 ? 'var(--warn)' : 'var(--good)',
                          }}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>

        {canControl ? (
          <details className="card demo-panel"><summary>Demo: Storm Simulator</summary>
            <h2>Weather scenario</h2>
            <small>Apply simulated rain to demonstrate route and duration changes. Requires a connection to this server.</small>
            <div className="row" style={{ marginTop: '0.85rem' }}>
              <label>
                Target City
                <select value={storm.node} onChange={(e) => setStorm({ ...storm, node: e.target.value })}>
                  {Object.entries(graph.nodes).map(([id, n]) => (
                    <option key={id} value={id}>{n.name} ({id})</option>
                  ))}
                </select>
              </label>
              <label>
                Rain Intensity (mm/h)
                <input
                  type="number"
                  min="0"
                  max="25"
                  value={storm.precipitation}
                  onChange={(e) => setStorm({ ...storm, precipitation: e.target.value })}
                />
              </label>
            </div>
            <div className="row" style={{ marginTop: '0.5rem' }}>
              <button disabled={stormBusy} onClick={() => simulate(false)}>⛈ Apply Storm</button>
              <button disabled={stormBusy} className="green" onClick={() => simulate(true)}>☀ Clear Storm</button>
            </div>
          </details>
        ) : (
          <div className="card">
            <h2>Busiest Freight Corridors</h2>
            {a?.topLanes?.length ? (
              <table>
                <tbody>
                  {a.topLanes.map((l) => (
                    <tr key={l.lane}>
                      <td><b>{l.lane}</b></td>
                      <td><span className="pill gray">{l.count} shipments</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <small>No shipping volume recorded yet.</small>
            )}
          </div>
        )}
      </div>
    </>
  );
}
