import { useState } from 'react';
import { post, saveSession } from '../api.js';

const DEMO = [
  ['MSME / Shipper', 'msme@ner.test', 'Create freight bookings & track ETAs'],
  ['Fleet Manager', 'fleet@ner.test', 'Assign drivers, resolve hazards & monitor vehicles'],
  ['Truck Driver', 'driver@ner.test', 'Start trip, simulate GPS, test offline dead zones'],
  ['Driver 2', 'driver2@ner.test', 'Secondary regional driver'],
  ['Command Admin (MDoNER)', 'admin@ner.test', 'Regional analytics, storm simulator, road alerts'],
];

export default function Login({ onLogin }) {
  const [mode, setMode] = useState('login');
  const [f, setF] = useState({ name: '', email: '', password: '', role: 'msme', phone: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const r = await post(mode === 'login' ? '/auth/login' : '/auth/register', f);
      saveSession(r.token, r.user);
      onLogin(r.user);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <h1>🏔️ NER-Sync</h1>
      <div className="tag">Offline-First AI Smart Logistics Platform for India's North Eastern Region</div>

      <form className="card" onSubmit={submit}>
        <h2 style={{ textAlign: 'center', marginBottom: '1rem' }}>
          {mode === 'login' ? 'Welcome to NER-Sync' : 'Create an account'}
        </h2>
        {err && <div className="err">{err}</div>}

        {mode === 'register' && (
          <>
            <label>
              Full Name / Enterprise Name
              <input value={f.name} onChange={set('name')} placeholder="e.g. Guwahati Agro Exporters" required />
            </label>
            <label>
              Account Role
              <select value={f.role} onChange={set('role')}>
                <option value="msme">MSME / Shipper</option>
                <option value="driver">Truck Driver</option>
                <option value="fleet">Fleet Logistics Operator</option>
              </select>
            </label>
            <label>
              Phone Number
              <input value={f.phone} onChange={set('phone')} placeholder="+91 98765 43210" />
            </label>
          </>
        )}

        <label>
          Email Address
          <input type="email" value={f.email} onChange={set('email')} placeholder="you@domain.com" required />
        </label>
        <label>
          Password
          <input type="password" value={f.password} onChange={set('password')} minLength={6} placeholder="••••••••" required />
        </label>

        <div style={{ marginTop: '1rem' }}>
          <button disabled={busy} style={{ width: '100%', padding: '0.65rem' }}>
            {busy ? 'Verifying Credentials…' : mode === 'login' ? 'Sign In to Dashboard' : 'Create & Launch Account'}
          </button>
        </div>

        <p style={{ textAlign: 'center', marginTop: '1rem', marginBottom: 0, fontSize: '0.88rem' }}>
          <a
            href="#/login"
            style={{ color: 'var(--primary)', fontWeight: 600, textDecoration: 'none' }}
            onClick={(e) => { e.preventDefault(); setMode(mode === 'login' ? 'register' : 'login'); setErr(''); }}
          >
            {mode === 'login' ? "Don't have an account? Sign up" : 'Already have credentials? Sign in'}
          </a>
        </p>
      </form>

      {mode === 'login' && (
        <div className="card">
          <small style={{ fontWeight: 700, textTransform: 'uppercase', color: 'var(--mute)' }}>
            ⚡ 1-Click Demo Accounts (Password: demo123):
          </small>
          <div className="demo" style={{ marginTop: '0.65rem' }}>
            {DEMO.map(([label, email, desc]) => (
              <button
                key={email}
                type="button"
                onClick={() => setF({ ...f, email, password: 'demo123' })}
                title={desc}
              >
                <b>{label}</b> ({email.split('@')[0]})
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
