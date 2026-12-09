import { useEffect, useState } from 'react';
import { get, onLive, post } from '../api.js';
import { useApp } from '../App.jsx';
import MapView from '../MapView.jsx';
import { roadLabel, useLoad, when } from '../util.js';
import HazardForm from './HazardForm.jsx';

export default function Hazards() {
  const { user, graph } = useApp();
  const list = useLoad(() => get('/hazards'));
  const weather = useLoad(() => get('/weather'));
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [tab, setTab] = useState('active');
  const [resolvingId, setResolvingId] = useState(null);

  useEffect(() => {
    const off = onLive('hazard', () => list.reload());
    return () => off();
  }, []); // eslint-disable-line

  const open = (list.data || []).filter((h) => !h.resolved);
  const closed = (list.data || []).filter((h) => h.resolved);

  async function resolve(id) {
    if (resolvingId) return;
    setResolvingId(id);
    setErr(''); setMsg('');
    try {
      const r = await post(`/hazards/${id}/resolve`, {});
      setMsg(r.rerouted?.length
        ? `Hazard resolved. ${r.rerouted.length} shipment(s) re-planned onto restored road.`
        : 'Hazard resolved. Road marked clear.');
      list.reload();
    } catch (e) { setErr(e.message); }
    finally { setResolvingId(null); }
  }

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.5rem' }}>
        <div>
          <h1>Mountain Terrain & Road Alerts</h1>
          <p style={{ margin: 0 }}><small>Crowd-sourced by drivers, border patrol, and fleet dispatchers across NH-27, NH-6, NH-29, and regional hill passes.</small></p>
        </div>
      </div>

      {msg && <div className="ok">{msg}</div>}
      {list.error && <div className="err">{list.error} <button onClick={list.reload}>Retry</button></div>}
      {err && <div className="err">{err}</div>}

      <div className="grid g2">
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
            <div className="filter-tabs">
              <button
                type="button"
                className={'tab-btn ' + (tab === 'active' ? 'active' : '')}
                onClick={() => setTab('active')}
              >
                Active Hazards ({open.length})
              </button>
              <button
                type="button"
                className={'tab-btn ' + (tab === 'history' ? 'active' : '')}
                onClick={() => setTab('history')}
              >
                Cleared History ({closed.length})
              </button>
            </div>
          </div>

          {tab === 'active' && (
            <>
              {open.length === 0 ? (
                <p style={{ padding: '1rem', color: 'var(--good)', fontWeight: 600 }}>
                  No active hazards reported.
                </p>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Corridor Segment</th>
                      <th>Severity</th>
                      {user.role !== 'msme' && <th>Action</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {open.map((h) => (
                      <tr key={h._id}>
                        <td>
                          <b>{roadLabel(h.edgeId, graph.nodes)}</b><br />
                          <small style={{ textTransform: 'capitalize' }}>
                            <b>{h.type}</b> · {h.note || 'No notes'}
                            <br />
                            Reported by {h.reportedBy} ({when(h.createdAt)})
                          </small>
                        </td>
                        <td>
                          <span className="sev" style={{ background: h.severity >= 4 ? 'var(--bad)' : 'var(--warn)' }}>
                            {h.severity}
                          </span>
                          <div style={{ fontSize: '0.72rem', color: 'var(--mute)', marginTop: '0.15rem' }}>
                            {h.severity >= 4 ? 'Road Closed' : 'Severe Delay'}
                          </div>
                        </td>
                        {user.role !== 'msme' && (
                          <td>
                            <button className="small green" disabled={resolvingId === h._id} onClick={() => resolve(h._id)}>
                              {resolvingId === h._id ? 'Clearing…' : 'Mark Clear'}
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}

          {tab === 'history' && (
            <>
              {closed.length === 0 ? (
                <small>No hazard history recorded yet.</small>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Corridor Segment</th>
                      <th>Incident Type</th>
                      <th>Cleared At</th>
                    </tr>
                  </thead>
                  <tbody>
                    {closed.slice(0, 10).map((h) => (
                      <tr key={h._id}>
                        <td><b>{roadLabel(h.edgeId, graph.nodes)}</b></td>
                        <td><span className="pill gray">{h.type}</span></td>
                        <td><small>{h.resolvedAt ? when(h.resolvedAt) : 'Resolved'}</small></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </div>

        <div className="card">
          <h2>Road Conditions Map</h2>
          <MapView
            graph={graph}
            weather={weather.data}
            hazardEdges={open}
            height={340}
          />
        </div>
      </div>

      <div className="card">
        <h2>Report Road Hazard on Network</h2>
        <small>Reporting a severity 4 or 5 automatically flags the segment as impassable and re-computes Dijkstra paths for every affected truck.</small>
        <HazardForm
          graph={graph}
          onDone={(m) => { setMsg(m); setErr(''); list.reload(); }}
          onError={setErr}
        />
      </div>
    </>
  );
}
