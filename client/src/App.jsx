import { useEffect, useState } from 'react';
import { api } from './api.js';

const EMPTY = { title: '', description: '', severity: 'medium', category: 'availability', service: '' };
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const CATEGORIES = ['availability', 'performance', 'security', 'network', 'database', 'other'];

function Login({ onLogin }) {
  const [email, setEmail] = useState('admin@cloudpulse.dev');
  const [password, setPassword] = useState('password123');
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    try {
      onLogin((await api('/auth/login', { body: { email, password } })).token);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <form onSubmit={submit} className="login">
      <h1>CloudPulse</h1>
      <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
      <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
      {error && <p role="alert">{error}</p>}
      <button>Sign in</button>
    </form>
  );
}

function Dashboard({ token, onLogout }) {
  const [services, setServices] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  const load = () => api('/incidents', { token }).then(setIncidents);

  useEffect(() => {
    api('/services', { token }).then(setServices).catch((e) => setMessage(e.message));
    load().catch((e) => setMessage(e.message));
  }, []);

  const bind = (name) => ({
    value: form[name],
    required: true,
    onChange: (e) => setForm({ ...form, [name]: e.target.value }),
  });
  const options = (list) => list.map((v) => <option key={v}>{v}</option>);

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await api('/incidents', { token, body: form });
      setForm(EMPTY);
      setMessage('Incident created');
      await load();
    } catch (err) {
      setMessage(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <main>
      <header>
        <h1>CloudPulse</h1>
        <button onClick={onLogout}>Sign out</button>
      </header>
      <div className="columns">
        <form onSubmit={submit}>
          <h2>Report an incident</h2>
          <label>Title<input {...bind('title')} minLength={5} maxLength={150} /></label>
          <label>Description<textarea rows="4" {...bind('description')} minLength={10} maxLength={5000} /></label>
          <label>Service
            <select {...bind('service')}>
              <option value="">Choose a service</option>
              {services.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
            </select>
          </label>
          <label>Severity<select {...bind('severity')}>{options(SEVERITIES)}</select></label>
          <label>Category<select {...bind('category')}>{options(CATEGORIES)}</select></label>
          {message && <p role="status">{message}</p>}
          <button disabled={saving}>{saving ? 'Creating...' : 'Create incident'}</button>
        </form>
        <section>
          <h2>Recent incidents</h2>
          {!incidents.length && <p>No incidents yet. New reports appear here.</p>}
          {incidents.map((i) => (
            <article key={i._id} className={i.severity}>
              <h3>{i.title}</h3>
              <p>{i.description}</p>
              <small>{i.service?.name}, {i.severity} severity, {i.status}</small>
            </article>
          ))}
        </section>
      </div>
    </main>
  );
}

export default function App() {
  const [token, setToken] = useState('');
  return token ? <Dashboard token={token} onLogout={() => setToken('')} /> : <Login onLogin={setToken} />;
}
