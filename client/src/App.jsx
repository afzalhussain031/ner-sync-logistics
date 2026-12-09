import { useEffect, useState, createContext, useContext } from 'react';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { clearSession, clearSyncNotice, get, getToken, isOffline, onNet, savedUser, setForceOffline, net, syncNow, connectSocket, post, syncState, onLive } from './api.js';
import { pendingDetails } from './offline.js';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Shipments from './pages/Shipments.jsx';
import Driver from './pages/Driver.jsx';
import Hazards from './pages/Hazards.jsx';
import Assistant from './pages/Assistant.jsx';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

const NAV = {
  msme: [['/', 'Dashboard'], ['/shipments', 'My Shipments'], ['/hazards', 'Road Alerts'], ['/assistant', 'Assistant']],
  fleet: [['/', 'Dashboard'], ['/shipments', 'Shipments'], ['/hazards', 'Road Alerts'], ['/assistant', 'Assistant']],
  admin: [['/', 'Command Centre'], ['/shipments', 'Shipments'], ['/hazards', 'Road Alerts'], ['/assistant', 'Assistant']],
  driver: [['/driver', 'My Delivery'], ['/hazards', 'Road Alerts'], ['/assistant', 'Assistant']],
};

function Shell({ user, graph, onLogout }) {
  const [details, setDetails] = useState({ points: 0, actions: 0 });
  const [demoOpen, setDemoOpen] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState('');
  const [routeNotice, setRouteNotice] = useState(null);
  const [pending, setPending] = useState(0);
  const [offline, setOffline] = useState(isOffline());
  const refresh = async () => {
    setOffline(isOffline());
    try { const counts = await pendingDetails(); setPending(counts.points + counts.actions); setDetails(counts); }
    catch { setResetError('Browser storage is unavailable. Enable site storage to use offline recording.'); }
  };
  useEffect(() => { refresh(); const off = onNet(refresh); const t = setInterval(refresh, 2000); return () => { off(); clearInterval(t); }; }, []);
  useEffect(() => { const socket = onLive('reroute', changes => { if (changes.length) setRouteNotice(changes); }); return socket; }, []);
  const home = user.role === 'driver' ? '/driver' : '/';

  return (
    <div className="shell">
      <header className="top">
        <div className="brand"><img src="/icon.svg" alt="" width="28" /> NER-Sync <span>Logistics</span></div>
        <nav>{NAV[user.role].map(([to, label]) => <NavLink key={to} to={to} end={to === '/'}>{label}</NavLink>)}</nav>
        <div className="right">
          <span className={'pill net-pill ' + (offline ? 'bad' : 'good')}>
            <span className="status-dot" aria-hidden="true" />
            {offline ? 'Offline' : 'Online'}
          </span>
          {pending > 0 && <button className="pill warn" onClick={() => syncNow()} title="Send saved data now">{pending} waiting to sync</button>}
          <button className="ghost small" onClick={() => setDemoOpen(v => !v)} aria-expanded={demoOpen}>Demo controls</button>
          <span className="who">{user.name}<small>{user.role}</small></span>
          <button className="ghost" onClick={onLogout}>Sign out</button>
        </div>
      </header>
      <main>
        {demoOpen && <section className="card demo-panel"><h2>Presentation controls</h2><p><small>Book → Assign → Start → Track offline → Reroute → Deliver. Prototype: 15 cities and 18 road connections.</small></p>
          {user.role === 'driver' && <label className="toggle"><input type="checkbox" checked={net.forceOffline} onChange={e => setForceOffline(e.target.checked)} />Demo: simulate signal loss</label>}
          <p><small>Use Simulate Drive in My Delivery. Fleet and admin can apply a storm from the dashboard.</small></p>
          {user.role === 'admin' && <button disabled={resetBusy || offline} onClick={async () => { if (!window.confirm('Clear shipments, tracking and alerts for a clean presentation?')) return; setResetBusy(true); setResetError(''); try { await post('/demo/seed', { scenario: 'clean' }); window.location.reload(); } catch(e) { setResetError(e.message); setResetBusy(false); } }}>{resetBusy ? 'Preparing…' : 'Start clean demo'}</button>}
          {resetError && <div className="err" role="alert">{resetError}</div>}
        </section>}
        {(offline || pending > 0 || syncState.message || syncState.error) && <section className={'sync-banner ' + (offline ? 'offline-banner' : '')} role="status" aria-live="polite">{!offline && !syncState.busy && pending === 0 && <button className="ghost small" style={{ float: 'right' }} onClick={clearSyncNotice} aria-label="Dismiss sync status">×</button>}<strong>{offline ? 'Offline — saving on this device' : syncState.busy ? 'Uploading saved information…' : pending ? 'Saved on device — waiting to sync' : syncState.message}</strong><div>{details.points} GPS points · {details.actions} actions waiting {syncState.lastAt && <span> · Last sync: {new Date(syncState.lastAt).toLocaleTimeString()}</span>}</div>{syncState.error && <div className="err">{syncState.error}</div>}</section>}
        {routeNotice && <section className="route-notice" role="status"><button className="ghost small" style={{float:'right'}} onClick={() => setRouteNotice(null)} aria-label="Dismiss route update">×</button><strong>Route update</strong>{routeNotice.map((r,i) => <div key={i}><b>{r.ref}</b>: {r.blocked ? 'No safe route available — hold position.' : (r.path || []).map(p => graph.nodes[p]?.name || p).join(' → ')}{r.km != null && <small> · {r.previousKm} km → {r.km} km · Estimated duration {Math.floor(r.etaMinutes/60)}h {r.etaMinutes%60}m</small>}</div>)}</section>}
        <Routes>
          <Route path="/" element={user.role === 'driver' ? <Navigate to="/driver" /> : <Dashboard />} />
          <Route path="/shipments" element={user.role === 'driver' ? <Navigate to="/driver" /> : <Shipments />} />
          <Route path="/driver" element={user.role === 'driver' ? <Driver /> : <Navigate to={home} />} />
          <Route path="/hazards" element={<Hazards />} />
          <Route path="/assistant" element={<Assistant />} />
          <Route path="*" element={<Navigate to={home} />} />
        </Routes>
      </main>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState(getToken() ? savedUser() : null);
  const [graph, setGraph] = useState(null);
  const nav = useNavigate();
  const [graphError, setGraphError] = useState('');
  const loadGraph = () => { setGraphError(''); get('/graph').then(setGraph).catch(e => setGraphError(e.message)); };
  useEffect(() => { const ended = () => { setUser(null); setGraph(null); nav('/login'); }; window.addEventListener('session-ended', ended); return () => window.removeEventListener('session-ended', ended); }, []);

  useEffect(() => {
    if (!user) return;
    connectSocket();
    loadGraph();
    syncNow();
  }, [user]);

  const logout = () => { clearSession(); setUser(null); nav('/login'); };
  if (!user) return <Login onLogin={(u) => { setUser(u); nav(u.role === 'driver' ? '/driver' : '/'); }} />;
  if (!graph) return <div className="center"><div><p>{graphError || 'Loading road network…'}</p>{graphError && <><button onClick={loadGraph}>Retry</button> <button className="ghost" onClick={logout}>Sign out</button></>}</div></div>;
  return <Ctx.Provider value={{ user, graph }}><Shell user={user} graph={graph} onLogout={logout} /></Ctx.Provider>;
}
