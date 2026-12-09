import { useState } from 'react';
import { postQueued } from '../api.js';

export const HAZARD_TYPES = ['landslide', 'flooding', 'road damage', 'bridge closed', 'accident', 'snow / fog'];

export default function HazardForm({ graph, onDone, onError }) {
  const [f, setF] = useState({ edge: graph.edges[0]?.id || '', type: 'landslide', severity: 4, note: '' });
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (busy || !f.edge) return;
    setBusy(true);
    onError('');
    const [from, to] = f.edge.split('-');
    try {
      const r = await postQueued('/hazards', { from, to, type: f.type, severity: Number(f.severity), note: f.note.trim() });
      setF({ ...f, note: '' });
      onDone(r.queued ? 'Hazard saved on device — it will be sent when you have signal.'
        : `Hazard reported.${r.rerouted?.length ? ` ${r.rerouted.length} shipment(s) were rerouted automatically.` : ''}`);
    } catch (e2) { onError(e2.message); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} style={{ marginTop: '.6rem' }}>
      <div className="row">
        <label>Road<select value={f.edge} onChange={(e) => setF({ ...f, edge: e.target.value })}>
          {graph.edges.map((e) => <option key={e.id} value={e.id}>{graph.nodes[e.a].name} – {graph.nodes[e.b].name}</option>)}</select></label>
        <label>Type<select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
          {HAZARD_TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
        <label>Severity (4-5 = road closed)<select value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}>
          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}{n >= 4 ? ' – blocked' : n === 3 ? ' – serious delay' : ' – minor'}</option>)}</select></label>
      </div>
      <label>Notes<input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="e.g. Rocks on road near km 42" /></label>
      <button disabled={busy}>⚠ Report hazard</button>
    </form>
  );
}
