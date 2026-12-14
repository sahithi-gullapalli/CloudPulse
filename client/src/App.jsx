import { useCallback, useEffect, useReducer, useState } from 'react';
import { api } from './api.js';
import {
  getAssigneeId,
  getAssigneeLabel,
  incidentFeedbackReducer,
  initialIncidentFeedback,
} from './incidentDetailState.js';

const EMPTY_INCIDENT = {
  title: '',
  description: '',
  severity: 'medium',
  category: 'availability',
  service: '',
};
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const CATEGORIES = ['availability', 'performance', 'security', 'network', 'database', 'other'];
const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: 'grid' },
  { id: 'incidents', label: 'Incidents', icon: 'alert' },
  { id: 'services', label: 'Services', icon: 'layers' },
  { id: 'monitoring', label: 'Monitoring', icon: 'activity' },
  { id: 'activity', label: 'Activity', icon: 'activity' },
  { id: 'analytics', label: 'Analytics', icon: 'chart' },
];
const STATUS_ORDER = ['open', 'investigating', 'monitoring', 'resolved', 'closed'];
const INCIDENT_TRANSITIONS = {
  open: ['investigating'],
  investigating: ['monitoring'],
  monitoring: ['investigating', 'resolved'],
};
const STATUS_LABELS = {
  open: 'Open',
  investigating: 'Investigating',
  monitoring: 'Monitoring',
  resolved: 'Resolved',
  closed: 'Closed · legacy',
};
const HEALTH_LABELS = {
  operational: 'Operational',
  degraded: 'Degraded',
  down: 'Down',
};

function Icon({ name, size = 18 }) {
  const paths = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
    alert: <><path d="M10.3 4.3 2.8 17.2A1.8 1.8 0 0 0 4.4 20h15.2a1.8 1.8 0 0 0 1.6-2.8L13.7 4.3a2 2 0 0 0-3.4 0Z" /><path d="M12 9v4m0 3h.01" /></>,
    layers: <><path d="m12 3 9 5-9 5-9-5 9-5Z" /><path d="m3 12 9 5 9-5M3 16l9 5 9-5" /></>,
    activity: <><path d="M3 12h4l3-8 4 16 3-8h4" /></>,
    chart: <><path d="M4 19V5m0 14h17" /><path d="m7 15 4-4 3 2 5-7" /></>,
    cloud: <><path d="M7.5 18H6a4 4 0 1 1 .8-7.9A6 6 0 0 1 18 9a4.5 4.5 0 0 1 0 9h-1" /><path d="m9 15 3-3 3 3m-3-3v8" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
    menu: <><path d="M4 6h16M4 12h16M4 18h16" /></>,
    close: <><path d="m6 6 12 12M18 6 6 18" /></>,
    arrow: <><path d="M5 12h14m-6-6 6 6-6 6" /></>,
    chevron: <path d="m9 18 6-6-6-6" />,
    refresh: <><path d="M20 7v5h-5" /><path d="M4 17v-5h5" /><path d="M5.6 9a7 7 0 0 1 11.6-2L20 12M4 12l2.8 5a7 7 0 0 0 11.6-2" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    logout: <><path d="M10 17l5-5-5-5m5 5H3" /><path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    server: <><rect x="3" y="4" width="18" height="7" rx="2" /><rect x="3" y="13" width="18" height="7" rx="2" /><path d="M7 7.5h.01M7 16.5h.01M11 8h6m-6 9h6" /></>,
    filter: <><path d="M4 6h16M7 12h10m-7 6h4" /></>,
  };

  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name] || paths.grid}
    </svg>
  );
}

function Brand({ compact = false }) {
  return (
    <div className={`brand ${compact ? 'brand-compact' : ''}`}>
      <span className="brand-mark"><Icon name="cloud" size={22} /></span>
      <span className="brand-name">cloud<span>pulse</span></span>
    </div>
  );
}

function LoadingState({ label = 'Loading data' }) {
  return (
    <div className="state-card" role="status">
      <span className="spinner" />
      <span>{label}</span>
    </div>
  );
}

function EmptyState({ icon = 'layers', title, children }) {
  return (
    <div className="empty-state">
      <span className="empty-icon"><Icon name={icon} size={22} /></span>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}

function ErrorBanner({ message, onRetry }) {
  if (!message) return null;
  return (
    <div className="error-banner" role="alert">
      <span>{message}</span>
      {onRetry && <button className="text-button" onClick={onRetry}>Try again</button>}
    </div>
  );
}

function StatusBadge({ status }) {
  return <span className={`badge status-${status}`}>{STATUS_LABELS[status] || status}</span>;
}

function SeverityBadge({ severity }) {
  return <span className={`severity-label severity-${severity}`}>{severity}</span>;
}

function HealthIndicator({ status }) {
  return (
    <span className={`health-indicator health-${status}`}>
      <span className="health-dot" />
      {HEALTH_LABELS[status] || status}
    </span>
  );
}

function formatDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value));
}

function countBy(items, field, values) {
  return values.reduce((counts, value) => {
    counts[value] = items.filter((item) => item[field] === value).length;
    return counts;
  }, {});
}

function AuthVisual() {
  return (
    <aside className="login-visual" aria-hidden="true">
      <div className="visual-orbit orbit-one" />
      <div className="visual-orbit orbit-two" />
      <div className="visual-orbit orbit-three" />
      <div className="visual-cloud"><Icon name="cloud" size={74} /></div>
      <div className="visual-card visual-card-top">
        <span className="visual-pulse" />
        <div><strong>All systems operational</strong><small>Cloud infrastructure overview</small></div>
      </div>
      <div className="visual-card visual-card-bottom">
        <span className="visual-icon"><Icon name="activity" size={19} /></span>
        <div><strong>Incident response</strong><small>Stay ahead of service disruptions</small></div>
      </div>
      <span className="visual-caption">One calm place to manage the unexpected.</span>
    </aside>
  );
}

function Login({ onLogin, onCreateAccount, successMessage, initialEmail }) {
  const [email, setEmail] = useState(initialEmail || 'admin@cloudpulse.dev');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      const result = await api('/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      onLogin(result);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="login-panel">
        <div className="login-brand"><Brand /></div>
        <div className="login-copy">
          <span className="eyebrow">INCIDENT OPERATIONS</span>
          <h1>Clarity when every minute matters.</h1>
          <p>Sign in to monitor cloud services, coordinate response, and keep your team moving.</p>
        </div>
        <form className="login-form" onSubmit={submit}>
          <h2>Welcome back</h2>
          <p className="muted">Enter your credentials to access your workspace.</p>
          {successMessage && <p className="form-success" role="status">{successMessage}</p>}
          <label className="field">
            <span>Email address</span>
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <label className="field">
            <span>Password</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button button-primary button-wide" disabled={loading}>
            {loading ? <><span className="spinner spinner-light" /> Signing in…</> : 'Sign in'}
          </button>
          <p className="auth-switch">
            New to CloudPulse?{' '}
            <button type="button" className="text-button" onClick={onCreateAccount}>Create account</button>
          </p>
        </form>
        <p className="login-footer">Secure access · CloudPulse Incident Management</p>
      </section>
      <AuthVisual />
    </main>
  );
}

function CreateAccount({ onRegistered, onSignIn }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const result = await api('/auth/register', {
        method: 'POST',
        body: { name, email, password },
      });
      onRegistered(result.user.email);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="login-panel">
        <div className="login-brand"><Brand /></div>
        <div className="login-copy">
          <span className="eyebrow">INCIDENT OPERATIONS</span>
          <h1>Bring your team into focus.</h1>
          <p>Create an account to coordinate cloud incident response with CloudPulse.</p>
        </div>
        <form className="login-form register-form" onSubmit={submit}>
          <h2>Create your account</h2>
          <p className="muted">New accounts start with Viewer access.</p>
          <label className="field">
            <span>Full name</span>
            <input
              type="text"
              autoComplete="name"
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
            />
          </label>
          <label className="field">
            <span>Email address</span>
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <label className="field">
            <span>Password</span>
            <input
              type="password"
              autoComplete="new-password"
              minLength={8}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
            <em>At least 8 characters, with uppercase, lowercase, and a number.</em>
          </label>
          <label className="field">
            <span>Confirm password</span>
            <input
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              required
            />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button button-primary button-wide" disabled={loading}>
            {loading ? <><span className="spinner spinner-light" /> Creating account…</> : 'Create account'}
          </button>
          <p className="auth-switch">
            Already have an account?{' '}
            <button type="button" className="text-button" onClick={onSignIn}>Sign in</button>
          </p>
        </form>
        <p className="login-footer">Secure access · CloudPulse Incident Management</p>
      </section>
      <AuthVisual />
    </main>
  );
}

function MetricCard({ label, value, note, icon, tone = 'blue' }) {
  return (
    <article className="metric-card">
      <div className="metric-top">
        <span className="metric-label">{label}</span>
        <span className={`metric-icon tone-${tone}`}><Icon name={icon} size={19} /></span>
      </div>
      <strong className="metric-value">{value}</strong>
      <span className="metric-note">{note}</span>
    </article>
  );
}

function SectionHeading({ title, description, action }) {
  return (
    <div className="section-heading">
      <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
      {action}
    </div>
  );
}

function IncidentRows({ incidents, onSelect, compact = false }) {
  if (!incidents.length) {
    return <EmptyState icon="alert" title="No incidents to show">New incidents will appear here.</EmptyState>;
  }
  return (
    <div className={`incident-list ${compact ? 'incident-list-compact' : ''}`}>
      {incidents.map((incident) => (
        <button className="incident-row" key={incident._id} onClick={() => onSelect(incident._id)}>
          <span className={`incident-severity-mark mark-${incident.severity}`} />
          <span className="incident-row-main">
            <strong>{incident.title}</strong>
            <small>{incident.service?.name || 'Unknown service'} <span className="dot-separator">·</span> {formatDate(incident.createdAt)}</small>
            <span className="incident-row-assignee">
              {incident.assignedTo == null || incident.assignedTo === ''
                ? 'Unassigned'
                : `Assigned · ${getAssigneeLabel(incident.assignedTo)}`}
            </span>
          </span>
          <SeverityBadge severity={incident.severity} />
          <StatusBadge status={incident.status} />
          <Icon name="chevron" size={16} />
        </button>
      ))}
    </div>
  );
}

function ActivityTimeline({ activities, loading, error }) {
  if (loading) return <LoadingState label="Loading incident activity" />;
  if (error) return <ErrorBanner message={error} />;
  if (!activities.length) {
    return <EmptyState icon="activity" title="No activity recorded">Activity will appear here as this incident changes.</EmptyState>;
  }
  return (
    <ol className="timeline">
      {activities.map((activity) => (
        <li key={activity._id} className="timeline-item">
          <span className={`timeline-marker marker-${activity.action?.replace('incident_', '')}`} />
          <div className="timeline-content">
            <div className="timeline-title">
              <strong>{activity.message}</strong>
              <time>{formatDate(activity.createdAt)}</time>
            </div>
            <p>{activity.actor?.name || 'Team member'} <span className="role-pill">{activity.actor?.role || 'user'}</span></p>
            {activity.details?.changes?.length > 0 && (
              <div className="change-summary">
                {activity.details.changes.map((change, index) => (
                  <span key={`${change.field}-${index}`}>
                    {change.field}: <b>{change.before ?? '—'}</b> <Icon name="arrow" size={12} /> <b>{change.after ?? '—'}</b>
                  </span>
                ))}
              </div>
            )}
            {activity.details?.reason && <p className="timeline-note">Reason: {activity.details.reason}</p>}
            {activity.details?.resolutionNotes && <p className="timeline-note">Resolution: {activity.details.resolutionNotes}</p>}
            {activity.details?.rootCause && <p className="timeline-note">Root cause: {activity.details.rootCause}</p>}
            {activity.details?.previousResolution && (
              <div className="timeline-note">
                <strong>Previous resolution:</strong> {activity.details.previousResolution.resolutionNotes || 'No resolution notes'}
                {activity.details.previousResolution.rootCause && <p>Root cause: {activity.details.previousResolution.rootCause}</p>}
                {activity.details.previousResolution.resolvedAt && <p>Resolved {formatDate(activity.details.previousResolution.resolvedAt)}</p>}
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

function DashboardHome({ services, incidents, activities, activityLoading, activityError, onSelectIncident, onNavigate }) {
  const statusCounts = countBy(incidents, 'status', STATUS_ORDER);
  const severityCounts = countBy(incidents, 'severity', SEVERITIES);
  const healthCounts = countBy(services, 'healthStatus', ['operational', 'degraded', 'down']);
  const serviceHealth = services.slice(0, 5);
  const totalSampled = incidents.length;
  const recentActivity = [...activities].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 5);

  return (
    <div className="page-stack">
      <section className="welcome-strip">
        <div>
          <span className="eyebrow">YOUR OPERATIONS AT A GLANCE</span>
          <h2>Good to see you.</h2>
          <p>Here’s the latest view of your cloud services and incident response.</p>
        </div>
        <button className="button button-dark" onClick={() => onNavigate('incidents')}>
          View incidents <Icon name="arrow" size={16} />
        </button>
      </section>

      <section className="metric-grid" aria-label="Service metrics">
        <MetricCard label="Active services" value={services.length} note="Across all environments" icon="layers" tone="blue" />
        <MetricCard label="Open incidents" value={statusCounts.open || 0} note="In latest incident records" icon="alert" tone="amber" />
        <MetricCard label="Investigating" value={statusCounts.investigating || 0} note="In latest incident records" icon="search" tone="violet" />
        <MetricCard label="Critical severity" value={severityCounts.critical || 0} note="In latest incident records" icon="activity" tone="red" />
      </section>

      <section className="dashboard-grid">
        <div className="panel panel-incidents">
          <SectionHeading
            title="Recent incidents"
            description={`Showing ${totalSampled} of the latest incidents provided by the API (up to 50).`}
            action={<button className="text-button" onClick={() => onNavigate('incidents')}>View all <Icon name="arrow" size={14} /></button>}
          />
          <IncidentRows incidents={incidents.slice(0, 5)} onSelect={onSelectIncident} compact />
        </div>
        <div className="panel panel-health">
          <SectionHeading title="Service health" description={`${services.length} active services`} />
          <div className="health-summary">
            {['operational', 'degraded', 'down'].map((status) => (
              <div key={status} className="health-summary-item">
                <HealthIndicator status={status} />
                <strong>{healthCounts[status] || 0}</strong>
              </div>
            ))}
          </div>
          {serviceHealth.length ? (
            <div className="health-service-list">
              {serviceHealth.map((service) => (
                <div className="health-service-row" key={service._id}>
                  <span className={`service-monogram service-${service.healthStatus}`}>{service.name.slice(0, 1).toUpperCase()}</span>
                  <span className="health-service-name"><strong>{service.name}</strong><small>{service.environment}</small></span>
                  <HealthIndicator status={service.healthStatus} />
                </div>
              ))}
            </div>
          ) : <EmptyState icon="layers" title="No active services">Active services will appear here.</EmptyState>}
        </div>
      </section>

      <section className="dashboard-grid dashboard-grid-bottom">
        <div className="panel">
          <SectionHeading title="Incident status" description={`Breakdown of ${totalSampled} latest incident records`} />
          <div className="breakdown-list">
            {STATUS_ORDER.map((status) => {
              const count = statusCounts[status] || 0;
              const width = totalSampled ? (count / totalSampled) * 100 : 0;
              return (
                <div className="breakdown-row" key={status}>
                  <div className="breakdown-label"><StatusBadge status={status} /><span>{count}</span></div>
                  <div className="bar-track"><span className={`bar-fill bar-${status}`} style={{ width: `${width}%` }} /></div>
                </div>
              );
            })}
          </div>
          <div className="breakdown-divider" />
          <SectionHeading title="Severity" description="Incidents by severity in the same sample" />
          <div className="breakdown-list">
            {SEVERITIES.map((severity) => {
              const count = severityCounts[severity] || 0;
              const width = totalSampled ? (count / totalSampled) * 100 : 0;
              return (
                <div className="breakdown-row" key={severity}>
                  <div className="breakdown-label"><SeverityBadge severity={severity} /><span>{count}</span></div>
                  <div className="bar-track"><span className={`bar-fill bar-severity-${severity}`} style={{ width: `${width}%` }} /></div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="panel">
          <SectionHeading title="Recent activity" description="Events from your latest incidents" action={<button className="text-button" onClick={() => onNavigate('activity')}>Activity <Icon name="arrow" size={14} /></button>} />
          {activityLoading ? <LoadingState label="Loading activity summary" /> : activityError
            ? <ErrorBanner message={activityError} />
            : recentActivity.length
              ? <div className="activity-summary-list">{recentActivity.map((item) => (
                <div className="activity-summary-row" key={item._id}>
                  <span className="activity-summary-icon"><Icon name="activity" size={15} /></span>
                  <div><strong>{item.message}</strong><small>{item.actor?.name || 'Team member'} · {formatDate(item.createdAt)}</small></div>
                </div>
              ))}</div>
              : <EmptyState icon="activity" title="No activity yet">Incident events appear here when available.</EmptyState>}
        </div>
      </section>
    </div>
  );
}

function CreateIncidentForm({ services, token, onCreated }) {
  const [form, setForm] = useState(EMPTY_INCIDENT);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');

  function setField(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccessMessage('');
    try {
      await api('/incidents', { token, body: form });
      setForm(EMPTY_INCIDENT);
      setSuccessMessage('Incident created successfully.');
      onCreated();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="panel create-form" onSubmit={submit}>
      <SectionHeading title="Report an incident" description="Create an incident for an active service." />
      <label className="field"><span>Title</span><input value={form.title} onChange={(event) => setField('title', event.target.value)} minLength={5} maxLength={150} required /></label>
      <label className="field"><span>Description</span><textarea rows="4" value={form.description} onChange={(event) => setField('description', event.target.value)} minLength={10} maxLength={5000} required /></label>
      <label className="field"><span>Service</span>
        <select value={form.service} onChange={(event) => setField('service', event.target.value)} required>
          <option value="">Choose a service</option>
          {services.map((service) => <option key={service._id} value={service._id}>{service.name}</option>)}
        </select>
      </label>
      <div className="form-two-col">
        <label className="field"><span>Severity</span><select value={form.severity} onChange={(event) => setField('severity', event.target.value)}>{SEVERITIES.map((severity) => <option key={severity}>{severity}</option>)}</select></label>
        <label className="field"><span>Category</span><select value={form.category} onChange={(event) => setField('category', event.target.value)}>{CATEGORIES.map((category) => <option key={category}>{category}</option>)}</select></label>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {successMessage && <p className="form-success" role="status">{successMessage}</p>}
      {!services.length && <p className="form-hint">No active services are available for incident creation.</p>}
      <button className="button button-primary button-wide" disabled={saving || !services.length}>
        {saving ? 'Creating incident…' : <><Icon name="plus" size={16} /> Create incident</>}
      </button>
    </form>
  );
}

function IncidentDetail({ incidentId, token, user, services, onRefresh, onClose }) {
  const [incident, setIncident] = useState(null);
  const [activities, setActivities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [{ actionError, actionMessage }, dispatchFeedback] = useReducer(
    incidentFeedbackReducer,
    initialIncidentFeedback
  );
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState(null);
  const [assigneeId, setAssigneeId] = useState('');
  const [targetStatus, setTargetStatus] = useState('');
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [resolutionRootCause, setResolutionRootCause] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const loadDetails = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [detail, history] = await Promise.all([
        api(`/incidents/${incidentId}`, { token }),
        api(`/incidents/${incidentId}/activities`, { token }),
      ]);
      setIncident(detail);
      setActivities(history);
      dispatchFeedback({ type: 'details-refreshed' });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [incidentId, token]);

  useEffect(() => {
    loadDetails();
  }, [loadDetails]);

  function beginEdit() {
    setEditForm({
      title: incident.title,
      description: incident.description,
      severity: incident.severity,
      category: incident.category,
      service: String(incident.service?._id || incident.service || ''),
      rootCause: incident.rootCause || '',
    });
    dispatchFeedback({ type: 'mutation-started' });
    setEditing(true);
  }

  async function submitMutation(path, method, body, successMessage, confirmMessage) {
    if (saving || (confirmMessage && !window.confirm(confirmMessage))) return;
    setSaving(true);
    dispatchFeedback({ type: 'mutation-started' });
    try {
      await api(path, { token, method, body });
      dispatchFeedback({ type: 'mutation-succeeded', message: successMessage });
      setEditing(false);
      setAssigneeId('');
      setTargetStatus('');
      setResolutionNotes('');
      setResolutionRootCause('');
      setReopenReason('');
      await Promise.all([loadDetails(), onRefresh()]);
    } catch (requestError) {
      if (requestError.status === 409) {
        await Promise.all([loadDetails(), onRefresh()]);
        dispatchFeedback({
          type: 'mutation-failed',
          message: `${requestError.message} The latest incident state has been reloaded.`,
        });
      } else {
        dispatchFeedback({ type: 'mutation-failed', message: requestError.message });
      }
    } finally {
      setSaving(false);
    }
  }

  function submitEdit(event) {
    event.preventDefault();
    const original = {
      title: incident.title,
      description: incident.description,
      severity: incident.severity,
      category: incident.category,
      service: String(incident.service?._id || incident.service || ''),
      rootCause: incident.rootCause || '',
    };
    const changes = Object.fromEntries(
      Object.entries(editForm).filter(([field, value]) => value !== original[field])
    );
    if (!Object.keys(changes).length) {
      setEditing(false);
      dispatchFeedback({ type: 'no-changes' });
      return;
    }
    return submitMutation(
      `/incidents/${incidentId}`,
      'PATCH',
      changes,
      'Incident details updated.',
    );
  }

  function submitAssignment(event) {
    event.preventDefault();
    if (!assigneeId.trim()) {
      dispatchFeedback({
        type: 'mutation-failed',
        message: 'Enter an existing Admin or Engineer user ID.',
      });
      return;
    }
    return submitMutation(
      `/incidents/${incidentId}/assignment`,
      'PATCH',
      { assignedTo: assigneeId.trim() },
      'Incident assignment updated.',
      'Confirm assigning this incident to the selected user?',
    );
  }

  function assignToSelf() {
    return submitMutation(
      `/incidents/${incidentId}/assignment`,
      'PATCH',
      { assignedTo: user.id },
      'Incident assigned to you.',
      user.role === 'engineer'
        ? 'Claim this unassigned incident for yourself?'
        : 'Assign this incident to your Admin account?',
    );
  }

  function unassignIncident() {
    return submitMutation(
      `/incidents/${incidentId}/assignment`,
      'PATCH',
      { unassign: true },
      'Incident unassigned.',
      'Remove the current assignee from this incident?',
    );
  }

  function changeStatus(event) {
    event.preventDefault();
    if (!targetStatus) {
      dispatchFeedback({ type: 'mutation-failed', message: 'Choose a next status.' });
      return;
    }
    const body = { status: targetStatus };
    if (targetStatus === 'resolved') {
      body.resolutionNotes = resolutionNotes;
      if (resolutionRootCause.trim()) body.rootCause = resolutionRootCause.trim();
    }
    return submitMutation(
      `/incidents/${incidentId}/status`,
      'PATCH',
      body,
      targetStatus === 'resolved' ? 'Incident resolved.' : 'Incident status updated.',
      targetStatus === 'resolved' ? 'Resolve this incident with the entered resolution notes?' : '',
    );
  }

  function reopenIncident(event) {
    event.preventDefault();
    return submitMutation(
      `/incidents/${incidentId}/reopen`,
      'POST',
      { reason: reopenReason },
      'Incident reopened for investigation.',
      'Reopen this incident and clear its current resolution fields?',
    );
  }

  if (loading) {
    return (
      <div className="modal-backdrop" role="presentation">
        <section className="detail-modal" role="dialog" aria-modal="true" aria-labelledby="detail-title">
          <div className="detail-modal-header"><h2 id="detail-title">Incident details</h2><button className="icon-button" aria-label="Close incident details" onClick={onClose}><Icon name="close" /></button></div>
          <LoadingState label="Loading incident details and activity" />
        </section>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="detail-modal" role="dialog" aria-modal="true" aria-labelledby="detail-title">
        <div className="detail-modal-header">
          <div><span className="eyebrow">INCIDENT DETAILS</span><h2 id="detail-title">{incident?.title || 'Incident'}</h2></div>
          <button className="icon-button" aria-label="Close incident details" onClick={onClose}><Icon name="close" /></button>
        </div>
        {error ? <ErrorBanner message={error} onRetry={loadDetails} /> : incident && (
          <>
            <div className="detail-meta">
              <StatusBadge status={incident.status} />
              <SeverityBadge severity={incident.severity} />
              <span>{incident.service?.name || 'Unknown service'}</span>
              <span>Reported {formatDate(incident.createdAt)}</span>
            </div>
            <p className="detail-description">{incident.description}</p>
            <div className="detail-facts">
              <div><span>Category</span><strong>{incident.category}</strong></div>
              <div><span>Service</span><strong>{incident.service?.name || 'Unknown service'}</strong></div>
              <div><span>Reported by</span><strong>{incident.reportedBy?.name || 'Unknown'}{incident.reportedBy?.role ? ` · ${incident.reportedBy.role}` : ''}</strong></div>
              <div><span>Assigned to</span><strong>{getAssigneeLabel(incident.assignedTo)}</strong></div>
              <div><span>Severity / status</span><strong>{incident.severity} · {STATUS_LABELS[incident.status] || incident.status}</strong></div>
              {incident.rootCause && <div><span>Root cause</span><strong>{incident.rootCause}</strong></div>}
              {incident.resolutionNotes && <div className="detail-resolution"><span>Resolution</span><strong>{incident.resolutionNotes}</strong></div>}
              {incident.resolvedAt && <div><span>Resolved date</span><strong>{formatDate(incident.resolvedAt)}</strong></div>}
            </div>

            {actionError && <ErrorBanner message={actionError} />}
            {actionMessage && <p className="form-success" role="status">{actionMessage}</p>}

            {incident.status === 'closed' ? (
              <p className="workflow-note">This is a legacy closed incident. It is available for review but cannot be changed.</p>
            ) : (
              <div className="incident-actions-grid">
                {(user.role === 'admin' ||
                  (user.role === 'engineer' && getAssigneeId(incident.assignedTo) === user.id)) && (
                  <section className="workflow-card">
                    <div className="workflow-card-heading"><div><h3>Incident details</h3><p>Update approved incident fields.</p></div></div>
                    {!editing
                      ? <button className="button button-secondary" onClick={beginEdit} disabled={saving}>Edit incident</button>
                      : (
                        <form className="workflow-form" onSubmit={submitEdit}>
                          <label className="field"><span>Title</span><input value={editForm.title} onChange={(event) => setEditForm({ ...editForm, title: event.target.value })} minLength={5} maxLength={150} required /></label>
                          <label className="field"><span>Description</span><textarea rows="3" value={editForm.description} onChange={(event) => setEditForm({ ...editForm, description: event.target.value })} minLength={10} maxLength={5000} required /></label>
                          <div className="form-two-col">
                            <label className="field"><span>Severity</span><select value={editForm.severity} onChange={(event) => setEditForm({ ...editForm, severity: event.target.value })}>{SEVERITIES.map((severity) => <option key={severity}>{severity}</option>)}</select></label>
                            <label className="field"><span>Category</span><select value={editForm.category} onChange={(event) => setEditForm({ ...editForm, category: event.target.value })}>{CATEGORIES.map((category) => <option key={category}>{category}</option>)}</select></label>
                          </div>
                          <label className="field"><span>Service</span>
                            <select value={editForm.service} onChange={(event) => setEditForm({ ...editForm, service: event.target.value })} required>
                              {incident.service && !services.some((service) => service._id === String(incident.service._id || incident.service)) && (
                                <option value={String(incident.service._id || incident.service)} disabled>{incident.service.name || 'Current service'} (archived)</option>
                              )}
                              {services.map((service) => <option key={service._id} value={service._id}>{service.name}</option>)}
                            </select>
                          </label>
                          <label className="field"><span>Root cause <em>Optional</em></span><textarea rows="2" maxLength={5000} value={editForm.rootCause} onChange={(event) => setEditForm({ ...editForm, rootCause: event.target.value })} /></label>
                          <div className="workflow-button-row">
                            <button type="button" className="button button-secondary" onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
                            <button className="button button-primary" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
                          </div>
                        </form>
                      )}
                  </section>
                )}

                {(user.role === 'admin' ||
                  (user.role === 'engineer' && incident.assignedTo == null)) && (
                  <section className="workflow-card">
                    <div className="workflow-card-heading"><div><h3>Assignment</h3><p>{user.role === 'admin' ? 'Assign to an eligible team member.' : 'Claim this unassigned incident.'}</p></div></div>
                    {user.role === 'admin' ? (
                      <>
                        <form className="workflow-form" onSubmit={submitAssignment}>
                          <label className="field"><span>Assignee user ID</span><input value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)} placeholder="24-character user ID" maxLength={24} pattern="[a-fA-F0-9]{24}" title="Enter a valid 24-character user ID" /></label>
                          <p className="form-hint">No user directory is available. The server verifies the user exists and has an Admin or Engineer role.</p>
                          <button className="button button-primary" disabled={saving || !assigneeId.trim()}>{saving ? 'Updating…' : 'Assign user'}</button>
                        </form>
                        <div className="workflow-button-row workflow-secondary-actions">
                          <button className="button button-secondary" onClick={assignToSelf} disabled={saving}>Assign to me</button>
                          {incident.assignedTo != null && <button className="button button-danger" onClick={unassignIncident} disabled={saving}>Unassign</button>}
                        </div>
                      </>
                    ) : (
                      <button className="button button-primary" onClick={assignToSelf} disabled={saving}>{saving ? 'Claiming…' : 'Claim for me'}</button>
                    )}
                  </section>
                )}

                {(user.role === 'admin' ||
                  (user.role === 'engineer' && getAssigneeId(incident.assignedTo) === user.id)) && (
                  <section className="workflow-card">
                    <div className="workflow-card-heading"><div><h3>Status workflow</h3><p>Move the incident through an approved transition.</p></div><StatusBadge status={incident.status} /></div>
                    {incident.status === 'resolved' ? (
                      <form className="workflow-form" onSubmit={reopenIncident}>
                        <label className="field"><span>Reopen reason</span><textarea rows="2" minLength={1} maxLength={5000} value={reopenReason} onChange={(event) => setReopenReason(event.target.value)} required /></label>
                        <p className="form-hint">Reopening clears resolution fields; the previous resolution remains in activity history.</p>
                        <button className="button button-secondary" disabled={saving || !reopenReason.trim()}>{saving ? 'Reopening…' : 'Reopen to Investigating'}</button>
                      </form>
                    ) : (
                      <form className="workflow-form" onSubmit={changeStatus}>
                        <label className="field"><span>Next status</span>
                          <select value={targetStatus} onChange={(event) => setTargetStatus(event.target.value)} required>
                            <option value="">Choose next status</option>
                            {(INCIDENT_TRANSITIONS[incident.status] || []).map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
                          </select>
                        </label>
                        {targetStatus === 'resolved' && (
                          <>
                            <label className="field"><span>Resolution notes</span><textarea rows="3" minLength={1} maxLength={5000} value={resolutionNotes} onChange={(event) => setResolutionNotes(event.target.value)} required /></label>
                            <label className="field"><span>Root cause <em>Optional</em></span><textarea rows="2" maxLength={5000} value={resolutionRootCause} onChange={(event) => setResolutionRootCause(event.target.value)} /></label>
                          </>
                        )}
                        <button className="button button-primary" disabled={saving || !targetStatus || (targetStatus === 'resolved' && !resolutionNotes.trim())}>{saving ? 'Updating…' : targetStatus === 'resolved' ? 'Resolve incident' : 'Update status'}</button>
                      </form>
                    )}
                  </section>
                )}
              </div>
            )}

            <div className="detail-history">
              <SectionHeading title="Activity history" description="Chronological audit history for this incident." />
              <ActivityTimeline activities={activities} />
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function IncidentsPage({ incidents, services, token, user, loading, error, onRetry, onRefresh, onSelectIncident }) {
  const canCreate = user.role === 'admin' || user.role === 'engineer';
  return (
    <div className="page-stack">
      <div className="page-intro-row">
        <div><span className="eyebrow">INCIDENT RESPONSE</span><h2>Incidents</h2><p>Review and coordinate your most recent cloud incidents.</p></div>
        <button className="button button-secondary" onClick={onRefresh} disabled={loading}><Icon name="refresh" size={16} /> Refresh</button>
      </div>
      <ErrorBanner message={error} onRetry={onRetry} />
      <div className={`incidents-layout ${canCreate ? '' : 'incidents-readonly'}`}>
        <section className="panel">
          <SectionHeading title="Latest incidents" description={`Showing ${incidents.length} incident records · API limit 50.`} />
          {loading ? <LoadingState label="Loading incidents" /> : (
            <IncidentRows incidents={incidents} onSelect={onSelectIncident} />
          )}
        </section>
        {canCreate
          ? <CreateIncidentForm services={services} token={token} onCreated={onRefresh} />
          : <aside className="readonly-note"><span className="metric-icon tone-blue"><Icon name="check" /></span><div><strong>Read-only access</strong><p>Your Viewer role can review incidents and activity history.</p></div></aside>}
      </div>
    </div>
  );
}

function ServiceForm({ service, token, onSaved, onCancel }) {
  const [form, setForm] = useState({
    name: service?.name || '',
    description: service?.description || '',
    provider: service?.provider || 'other',
    environment: service?.environment || 'development',
    healthStatus: service?.healthStatus || 'operational',
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await api(service ? `/services/${service._id}` : '/services', {
        token,
        method: service ? 'PATCH' : 'POST',
        body: form,
      });
      onSaved();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="panel create-form" onSubmit={submit}>
      <SectionHeading title={service ? 'Edit service' : 'Create service'} description="Changes are validated by the CloudPulse service API." />
      <label className="field"><span>Name</span><input value={form.name} maxLength={120} onChange={(event) => setForm({ ...form, name: event.target.value })} required /></label>
      <label className="field"><span>Description</span><textarea rows="3" maxLength={2000} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
      <div className="form-two-col">
        <label className="field"><span>Provider</span><select value={form.provider} onChange={(event) => setForm({ ...form, provider: event.target.value })}>{['aws', 'azure', 'gcp', 'other'].map((value) => <option key={value} value={value}>{value.toUpperCase()}</option>)}</select></label>
        <label className="field"><span>Environment</span><select value={form.environment} onChange={(event) => setForm({ ...form, environment: event.target.value })}>{['development', 'staging', 'production'].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
      </div>
      <label className="field"><span>Health status</span><select value={form.healthStatus} onChange={(event) => setForm({ ...form, healthStatus: event.target.value })}>{['operational', 'degraded', 'down'].map((value) => <option key={value} value={value}>{HEALTH_LABELS[value]}</option>)}</select></label>
      {service && <p className="form-hint">If monitoring is enabled for this service, manual health changes are rejected until monitoring is disabled.</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="workflow-button-row">
        <button className="button button-primary" disabled={saving}>{saving ? 'Saving…' : service ? 'Save changes' : 'Create service'}</button>
        <button type="button" className="button button-secondary" onClick={onCancel} disabled={saving}>Cancel</button>
      </div>
    </form>
  );
}

function ServicesPage({ services, loading, error, onRetry, token, user, onRefresh }) {
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState('');
  const [archiving, setArchiving] = useState('');
  const isAdmin = user.role === 'admin';
  const counts = countBy(services, 'healthStatus', ['operational', 'degraded', 'down']);
  return (
    <div className="page-stack">
      <div className="page-intro-row">
        <div><span className="eyebrow">CLOUD INVENTORY</span><h2>Services</h2><p>Health overview of active services across your environments.</p></div>
        <div className="workflow-button-row">
          <span className="total-pill"><Icon name="layers" size={16} /> {services.length} active</span>
          {isAdmin && <button className="button button-primary" onClick={() => { setCreating(true); setEditing(null); setActionError(''); }}><Icon name="plus" size={15} /> Add service</button>}
        </div>
      </div>
      <ErrorBanner message={error} onRetry={onRetry} />
      <ErrorBanner message={actionError} />
      {creating && <ServiceForm token={token} onSaved={() => { setCreating(false); onRefresh(); }} onCancel={() => setCreating(false)} />}
      {editing && <ServiceForm key={editing._id} service={editing} token={token} onSaved={() => { setEditing(null); onRefresh(); }} onCancel={() => setEditing(null)} />}
      <section className="service-health-cards">
        {['operational', 'degraded', 'down'].map((status) => (
          <div className="service-health-card" key={status}>
            <HealthIndicator status={status} /><strong>{counts[status] || 0}</strong><small>active services</small>
          </div>
        ))}
      </section>
      <section className="panel">
        <SectionHeading title="Active services" description="Service health and environment details from the CloudPulse API." />
        {loading ? <LoadingState label="Loading services" /> : services.length ? (
          <div className="service-table-wrap">
            <table className="data-table">
              <thead><tr><th>Service</th><th>Provider</th><th>Environment</th><th>Health</th>{isAdmin && <th>Actions</th>}</tr></thead>
              <tbody>{services.map((service) => (
                <tr key={service._id}>
                  <td><span className={`service-monogram service-${service.healthStatus}`}>{service.name.slice(0, 1).toUpperCase()}</span><span className="table-main"><strong>{service.name}</strong><small>{service.description || 'No description'}</small></span></td>
                  <td><span className="provider-label">{service.provider?.toUpperCase()}</span></td>
                  <td><span className="environment-label">{service.environment}</span></td>
                  <td><HealthIndicator status={service.healthStatus} /></td>
                    {isAdmin && <td><div className="workflow-button-row">
                      <button className="button button-secondary button-small" onClick={() => { setEditing(service); setCreating(false); setActionError(''); }}>Edit</button>
                      <button className="button button-danger button-small" disabled={archiving === service._id} onClick={async () => {
                        if (!window.confirm(`Archive ${service.name}? Existing incidents will be retained.`)) return;
                        setArchiving(service._id);
                        setActionError('');
                        try {
                          await api(`/services/${service._id}`, { token, method: 'DELETE' });
                          await onRefresh();
                        } catch (requestError) {
                          setActionError(requestError.message);
                        } finally {
                          setArchiving('');
                        }
                      }}>{archiving === service._id ? 'Archiving…' : 'Archive'}</button>
                    </div></td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <EmptyState icon="layers" title="No active services">Active services will appear here when available.</EmptyState>}
      </section>
    </div>
  );
}

function ActivityPage({ incidents, token }) {
  const [selectedId, setSelectedId] = useState(incidents[0]?._id || '');
  const [activities, setActivities] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!incidents.some((incident) => incident._id === selectedId)) {
      setSelectedId(incidents[0]?._id || '');
    }
  }, [incidents, selectedId]);

  useEffect(() => {
    if (!selectedId) {
      setActivities([]);
      return undefined;
    }
    let active = true;
    setLoading(true);
    setError('');
    api(`/incidents/${selectedId}/activities`, { token })
      .then((result) => { if (active) setActivities(result); })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [selectedId, token]);

  return (
    <div className="page-stack">
      <div className="page-intro-row">
        <div><span className="eyebrow">AUDIT TRAIL</span><h2>Activity</h2><p>Choose an incident to view its recorded history.</p></div>
        <label className="activity-picker"><span>Incident</span>
          <select value={selectedId} onChange={(event) => setSelectedId(event.target.value)} disabled={!incidents.length}>
            {!incidents.length && <option value="">No incidents available</option>}
            {incidents.map((incident) => <option key={incident._id} value={incident._id}>{incident.title}</option>)}
          </select>
        </label>
      </div>
      <section className="panel activity-panel">
        <SectionHeading title="Incident activity" description="Events are provided by the incident history API." />
        {error && <ErrorBanner message={error} />}
        {!incidents.length
          ? <EmptyState icon="activity" title="No incidents available">Create or report an incident before reviewing its activity.</EmptyState>
          : <ActivityTimeline activities={activities} loading={loading} error="" />}
      </section>
      <p className="api-limitation-note">The current backend exposes history per incident; a global activity feed is not available.</p>
    </div>
  );
}

const MONITORING_METRICS = [
  { key: 'cpuPercent', label: 'CPU', unit: '%' },
  { key: 'memoryPercent', label: 'Memory', unit: '%' },
  { key: 'storagePercent', label: 'Storage', unit: '%' },
  { key: 'latencyMs', label: 'Latency', unit: 'ms' },
  { key: 'networkInBytesPerSecond', label: 'Network ingress', unit: 'B/s' },
  { key: 'networkOutBytesPerSecond', label: 'Network egress', unit: 'B/s' },
  { key: 'databaseConnections', label: 'Database connections', unit: '' },
  { key: 'databaseQueryLatencyMs', label: 'DB query latency', unit: 'ms' },
];

function metricDisplay(value, unit) {
  if (!Number.isFinite(Number(value))) return '—';
  const formatted = Number(value).toLocaleString(undefined, { maximumFractionDigits: 1 });
  if (unit === 'B/s' && Number(value) >= 1000000) {
    return `${(Number(value) / 1000000).toFixed(1)} MB/s`;
  }
  return `${formatted}${unit ? ` ${unit}` : ''}`;
}

function MonitoringPage({ services, token, user, onSelectIncident, onRefresh }) {
  const [serviceId, setServiceId] = useState(services[0]?._id || '');
  const [config, setConfig] = useState(null);
  const [checks, setChecks] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [acknowledging, setAcknowledging] = useState('');
  const isAdmin = user.role === 'admin';
  const selectedService = services.find((service) => service._id === serviceId);

  useEffect(() => {
    if (!services.some((service) => service._id === serviceId)) {
      setServiceId(services[0]?._id || '');
    }
  }, [services, serviceId]);

  const load = useCallback(async () => {
    if (!serviceId) {
      setConfig(null);
      setChecks([]);
      setAlerts([]);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [nextConfig, nextChecks, activeAlerts, acknowledgedAlerts] = await Promise.all([
        api(`/monitoring/services/${serviceId}/config`, { token }),
        api(`/monitoring/services/${serviceId}/checks`, { token }),
        api(`/monitoring/services/${serviceId}/alerts?status=active`, { token }),
        api(`/monitoring/services/${serviceId}/alerts?status=acknowledged`, { token }),
      ]);
      setConfig(nextConfig);
      setChecks(nextChecks);
      setAlerts([...activeAlerts, ...acknowledgedAlerts]);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [serviceId, token]);
  useEffect(() => { load(); }, [load]);

  const updateThreshold = (metric, level, value) => {
    setConfig((current) => ({
      ...current,
      thresholds: {
        ...current.thresholds,
        [metric]: { ...current.thresholds[metric], [level]: value === '' ? '' : Number(value) },
      },
    }));
  };

  async function saveConfig(nextEnabled = config.enabled) {
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const thresholds = Object.fromEntries(MONITORING_METRICS.map(({ key }) => [
        key,
        {
          degraded: Number(config.thresholds[key].degraded),
          down: Number(config.thresholds[key].down),
        },
      ]));
      const updated = await api(`/monitoring/services/${serviceId}/config`, {
        token,
        method: 'PUT',
        body: { enabled: nextEnabled, thresholds },
      });
      setConfig(updated);
      setMessage(nextEnabled ? 'Monitoring configuration saved and enabled.' : 'Monitoring disabled.');
      await Promise.all([load(), onRefresh()]);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  async function acknowledge(alert) {
    setAcknowledging(alert._id);
    setError('');
    setMessage('');
    try {
      await api(`/monitoring/alerts/${alert._id}/acknowledge`, { token, method: 'PATCH' });
      setMessage('Alert acknowledged.');
      await load();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setAcknowledging('');
    }
  }

  const latest = checks[0];
  const activeAlerts = alerts.filter((alert) => ['active', 'acknowledged'].includes(alert.status));
  const thresholdRows = config?.thresholds
    ? MONITORING_METRICS.map((metric) => ({ ...metric, thresholds: config.thresholds[metric.key] }))
    : [];

  return (
    <div className="page-stack">
      <div className="page-intro-row monitoring-page-intro">
        <div><span className="eyebrow">SIMULATED TELEMETRY</span><h2>Monitoring</h2><p>Metric samples and threshold alerts from the monitoring simulator.</p></div>
        <div className="monitoring-toolbar">
          <label className="activity-picker"><span>Service</span><select value={serviceId} onChange={(event) => setServiceId(event.target.value)} disabled={!services.length}>
            {!services.length && <option value="">No active services</option>}
            {services.map((service) => <option key={service._id} value={service._id}>{service.name}</option>)}
          </select></label>
          <button className="button button-secondary" onClick={load} disabled={loading || !serviceId}><Icon name="refresh" size={16} /> Refresh</button>
        </div>
      </div>
      <div className="simulated-source-banner"><span className="simulated-tag">SIMULATED</span><span>These values are generated by CloudPulse and are not real cloud-provider telemetry.</span></div>
      <ErrorBanner message={error} onRetry={load} />
      {message && <p className="form-success" role="status">{message}</p>}
      {!services.length && !loading
        ? <EmptyState icon="server" title="No active services">Create an active service before monitoring it.</EmptyState>
        : loading && !config
          ? <LoadingState label="Loading monitoring data" />
          : config && (
            <>
              {latest ? (
                <section className="panel">
                  <SectionHeading title="Latest simulated metrics" description={`Recorded ${formatDate(latest.timestamp)} · health ${HEALTH_LABELS[latest.healthResult] || latest.healthResult}`} />
                  <div className="metric-grid monitoring-metric-grid">
                    {MONITORING_METRICS.map((metric) => (
                      <MetricCard key={metric.key} label={metric.label} value={metricDisplay(latest.metrics[metric.key], metric.unit)} note="Latest check" icon={metric.key.includes('database') ? 'server' : metric.key.includes('network') ? 'activity' : 'chart'} />
                    ))}
                  </div>
                </section>
              ) : <section className="panel"><EmptyState icon="activity" title="No monitoring checks yet">{config.enabled ? 'The next scheduler run will collect a simulated check.' : 'Enable monitoring to collect simulated checks.'}</EmptyState></section>}

              {isAdmin && (
                <section className="panel">
                  <div className="section-heading monitoring-config-heading">
                    <div><h2>Monitoring configuration</h2><p>{selectedService?.name || 'Selected service'} · only Administrators can update these settings.</p></div>
                    <span className={`badge ${config.enabled ? 'status-resolved' : 'status-closed'}`}>{config.enabled ? 'Enabled' : 'Disabled'}</span>
                  </div>
                  <div className="monitoring-threshold-grid">
                    {thresholdRows.map((row) => (
                      <div className="threshold-row" key={row.key}>
                        <strong>{row.label}</strong>
                        <label className="field"><span>Degraded ({row.unit})</span><input type="number" min="0" step="any" value={row.thresholds.degraded} onChange={(event) => updateThreshold(row.key, 'degraded', event.target.value)} /></label>
                        <label className="field"><span>Down ({row.unit})</span><input type="number" min="0" step="any" value={row.thresholds.down} onChange={(event) => updateThreshold(row.key, 'down', event.target.value)} /></label>
                      </div>
                    ))}
                  </div>
                  <div className="workflow-button-row monitoring-config-actions">
                    <button className="button button-primary" disabled={saving} onClick={() => saveConfig(config.enabled)}>{saving ? 'Saving…' : 'Save thresholds'}</button>
                    <button className={`button ${config.enabled ? 'button-danger' : 'button-secondary'}`} disabled={saving} onClick={() => saveConfig(!config.enabled)}>{config.enabled ? 'Disable monitoring' : 'Enable monitoring'}</button>
                  </div>
                  <p className="chart-footnote">Source: SIMULATED · threshold changes apply on the next evaluation. Manual health edits are blocked while monitoring is enabled.</p>
                </section>
              )}

              <section className="panel">
                <SectionHeading title="Active alerts" description={`${activeAlerts.length} active or acknowledged alert${activeAlerts.length === 1 ? '' : 's'} for this service.`} />
                {loading ? <LoadingState label="Refreshing alerts" /> : activeAlerts.length ? (
                  <div className="monitoring-alert-list">
                    {activeAlerts.map((alert) => {
                      const assignee = getAssigneeId(alert.incident?.assignedTo);
                      const canAcknowledge = isAdmin || (user.role === 'engineer' && assignee === user.id);
                      return <article className="monitoring-alert-row" key={alert._id}>
                        <span className={`incident-severity-mark mark-${alert.severity}`} />
                        <div className="monitoring-alert-main">
                          <strong>{alert.metricName} · {metricDisplay(alert.observedValue, MONITORING_METRICS.find((item) => item.key === alert.metricName)?.unit || '')}</strong>
                          <small><span className={`severity-label severity-${alert.severity}`}>{alert.severity}</span> · threshold {metricDisplay(alert.configuredThreshold, MONITORING_METRICS.find((item) => item.key === alert.metricName)?.unit || '')} · {formatDate(alert.createdAt)}</small>
                          {alert.incident ? <button className="text-button" onClick={() => onSelectIncident(alert.incident._id)}>Incident: {alert.incident.title} · {STATUS_LABELS[alert.incident.status] || alert.incident.status}</button> : <small>No linked incident</small>}
                        </div>
                        <span className={`badge ${alert.status === 'acknowledged' ? 'status-investigating' : 'status-open'}`}>{alert.status}</span>
                        {alert.status === 'active' && canAcknowledge && <button className="button button-secondary button-small" disabled={acknowledging === alert._id} onClick={() => acknowledge(alert)}>{acknowledging === alert._id ? 'Acknowledging…' : 'Acknowledge'}</button>}
                      </article>;
                    })}
                  </div>
                ) : <EmptyState icon="check" title="No active alerts">No unresolved simulated threshold breaches for this service.</EmptyState>}
              </section>
              {!isAdmin && <p className="chart-footnote">Monitoring configuration is read-only for your role. Engineers can acknowledge alerts linked to incidents assigned to them.</p>}
            </>
          )}
    </div>
  );
}

function MetricLineChart({ points }) {
  const width = 720;
  const height = 220;
  const padding = 28;
  const series = [
    { key: 'cpuPercent', label: 'CPU %', color: '#4969e5' },
    { key: 'memoryPercent', label: 'Memory %', color: '#35a77d' },
    { key: 'latencyMs', label: 'Latency ms', color: '#d99a37' },
  ];
  const maxByKey = Object.fromEntries(series.map((item) => [
    item.key,
    Math.max(1, ...points.map((point) => Number(point[item.key]) || 0)),
  ]));
  const x = (index) => points.length < 2
    ? width / 2
    : padding + (index * (width - padding * 2)) / (points.length - 1);
  const y = (value, key) => height - padding - ((Number(value) || 0) / maxByKey[key]) * (height - padding * 2);

  return (
    <div className="chart-wrap">
      <div className="chart-legend">{series.map((item) => <span key={item.key}><i style={{ background: item.color }} />{item.label}</span>)}</div>
      <svg className="analytics-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Average CPU, memory, and latency per hour from recorded monitoring checks">
        <line x1={padding} y1={height - padding} x2={width - padding} y2={height - padding} className="chart-axis" />
        {series.map((item) => (
          <polyline
            key={item.key}
            fill="none"
            stroke={item.color}
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={points.map((point, index) => `${x(index)},${y(point[item.key], item.key)}`).join(' ')}
          />
        ))}
        {points.map((point, index) => <circle key={`${point.timestamp}-${index}`} cx={x(index)} cy={y(point.cpuPercent, 'cpuPercent')} r="3" fill="#4969e5"><title>{formatDate(point.timestamp)} · CPU {Number(point.cpuPercent).toFixed(1)}%</title></circle>)}
      </svg>
      <div className="chart-footnote">Each series is normalized to its own observed maximum for trend comparison. No samples are generated for empty hours.</div>
    </div>
  );
}

function BreakdownChart({ title, rows, labelMap = {} }) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return (
    <section className="panel">
      <SectionHeading title={title} description={total ? `${total} records in this category` : 'No records available'} />
      {rows.length ? <div className="breakdown-list">{rows.map((row) => {
        const ratio = total ? (row.count / total) * 100 : 0;
        const label = labelMap[row._id] || row._id;
        return <div className="breakdown-row" key={row._id}>
          <div className="breakdown-label"><span className="badge status-open">{label}</span><span>{row.count}</span></div>
          <div className="bar-track"><span className="bar-fill bar-open" style={{ width: `${ratio}%` }} /></div>
        </div>;
      })}</div> : <EmptyState icon="chart" title="No data yet">Counts will appear when records exist.</EmptyState>}
    </section>
  );
}

function AnalyticsPage({ token }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api('/analytics', { token }));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [token]);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="page-stack">
      <div className="page-intro-row"><div><span className="eyebrow">INSIGHTS</span><h2>Analytics</h2><p>Breakdowns from persisted incidents, services, alerts, and monitoring checks.</p></div><button className="button button-secondary" onClick={load} disabled={loading}><Icon name="refresh" size={16} /> Refresh</button></div>
      <ErrorBanner message={error} onRetry={load} />
      {loading ? <LoadingState label="Loading analytics" /> : data && (
        <>
          <section className="metric-grid analytics-summary-grid">
            <MetricCard label="Incident records" value={data.incidents.byStatus.reduce((sum, row) => sum + row.count, 0)} note="All persisted incidents" icon="alert" tone="amber" />
            <MetricCard label="Active alerts" value={data.alerts.byStatus.find((row) => row._id === 'active')?.count || 0} note="Unacknowledged monitoring alerts" icon="activity" tone="red" />
            <MetricCard label="Acknowledged alerts" value={data.alerts.byStatus.find((row) => row._id === 'acknowledged')?.count || 0} note="Monitoring alerts" icon="check" tone="violet" />
            <MetricCard label="Monitoring samples" value={data.monitoringTrend.reduce((sum, point) => sum + point.checks, 0)} note="Recorded during the last 24 hours" icon="chart" tone="blue" />
          </section>
          <div className="dashboard-grid dashboard-grid-bottom">
            <BreakdownChart title="Incidents by status" rows={data.incidents.byStatus} labelMap={STATUS_LABELS} />
            <BreakdownChart title="Incidents by severity" rows={data.incidents.bySeverity} />
            <BreakdownChart title="Active service health" rows={data.services.byHealth} labelMap={HEALTH_LABELS} />
            <BreakdownChart title="Alerts by status" rows={data.alerts.byStatus} />
          </div>
          <section className="panel">
            <SectionHeading title="Monitoring trends · last 24 hours" description="Hourly averages from stored simulated monitoring checks." />
            {data.monitoringTrend.length ? <MetricLineChart points={data.monitoringTrend} /> : <EmptyState icon="chart" title="No monitoring samples yet">Enable monitoring on a service to begin collecting simulated metrics.</EmptyState>}
          </section>
          <p className="chart-footnote">Generated {formatDate(data.generatedAt)} · monitoring telemetry is simulated.</p>
        </>
      )}
    </div>
  );
}

function Workspace({ auth, onLogout }) {
  const [page, setPage] = useState('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [services, setServices] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [serviceLoading, setServiceLoading] = useState(true);
  const [incidentLoading, setIncidentLoading] = useState(true);
  const [serviceError, setServiceError] = useState('');
  const [incidentError, setIncidentError] = useState('');
  const [activitySummary, setActivitySummary] = useState([]);
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState('');
  const [selectedIncident, setSelectedIncident] = useState('');

  const loadServices = useCallback(async () => {
    setServiceLoading(true);
    setServiceError('');
    try {
      setServices(await api('/services', { token: auth.token }));
    } catch (error) {
      setServiceError(error.message);
    } finally {
      setServiceLoading(false);
    }
  }, [auth.token]);

  const loadIncidents = useCallback(async () => {
    setIncidentLoading(true);
    setIncidentError('');
    try {
      setIncidents(await api('/incidents', { token: auth.token }));
    } catch (error) {
      setIncidentError(error.message);
    } finally {
      setIncidentLoading(false);
    }
  }, [auth.token]);

  const refresh = useCallback(() => Promise.all([loadServices(), loadIncidents()]), [loadIncidents, loadServices]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    let active = true;
    async function loadActivitySummary() {
      if (!incidents.length) {
        setActivitySummary([]);
        setActivityLoading(false);
        setActivityError('');
        return;
      }
      setActivityLoading(true);
      setActivityError('');
      const results = await Promise.allSettled(
        incidents.slice(0, 5).map((incident) =>
          api(`/incidents/${incident._id}/activities`, { token: auth.token })
        )
      );
      if (!active) return;
      const failed = results.find((result) => result.status === 'rejected');
      if (failed) setActivityError(failed.reason.message);
      setActivitySummary(
        results
          .filter((result) => result.status === 'fulfilled')
          .flatMap((result) => result.value)
      );
      setActivityLoading(false);
    }
    loadActivitySummary();
    return () => { active = false; };
  }, [auth.token, incidents]);

  const title = NAV_ITEMS.find((item) => item.id === page)?.label || 'Dashboard';
  const apiConnected = !serviceLoading && !incidentLoading && !serviceError && !incidentError;
  const apiHasError = Boolean(serviceError || incidentError);
  const selectPage = (nextPage) => {
    setPage(nextPage);
    setMobileNavOpen(false);
  };

  return (
    <div className="app-shell">
      {mobileNavOpen && <button className="mobile-backdrop" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}
      <aside className={`sidebar ${mobileNavOpen ? 'sidebar-open' : ''}`}>
        <div className="sidebar-brand"><Brand /></div>
        <div className="workspace-label">WORKSPACE</div>
        <nav className="primary-nav" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${page === item.id ? 'nav-item-active' : ''}`}
              onClick={() => selectPage(item.id)}
              aria-current={page === item.id ? 'page' : undefined}
            >
              <Icon name={item.icon} size={19} /><span>{item.label}</span>
              {item.id === 'incidents' && incidents.length > 0 && <span className="nav-count">{incidents.length}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-status">
            <span className={`online-dot ${apiHasError ? 'online-dot-error' : ''}`} />
            <span><strong>{apiHasError ? 'API connection issue' : apiConnected ? 'API connected' : 'Connecting…'}</strong><small>{apiConnected ? 'Live workspace data' : apiHasError ? 'Check the connection' : 'Loading workspace data'}</small></span>
          </div>
          <div className="sidebar-footer">CLOUDPULSE <span>·</span> INCIDENT OPS</div>
        </div>
      </aside>

      <main className="main-shell">
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-button mobile-menu-button" aria-label="Open navigation" onClick={() => setMobileNavOpen(true)}><Icon name="menu" /></button>
            <div><span className="breadcrumb">Workspace <span>/</span></span><h1>{title}</h1></div>
          </div>
          <div className="topbar-actions">
            <span className="topbar-divider" />
            <div className="user-menu">
              <span className="avatar">{(auth.user.name || 'U').slice(0, 1).toUpperCase()}</span>
              <span className="user-meta"><strong>{auth.user.name}</strong><small>{auth.user.role}</small></span>
              <button className="logout-button" onClick={onLogout} aria-label="Sign out"><Icon name="logout" size={17} /><span>Sign out</span></button>
            </div>
          </div>
        </header>
        <div className="page-content">
          <ErrorBanner
            message={[serviceError && `Services: ${serviceError}`, incidentError && `Incidents: ${incidentError}`].filter(Boolean).join(' · ')}
            onRetry={refresh}
          />
          {page === 'dashboard' && (
            <DashboardHome
              services={services}
              incidents={incidents}
              activities={activitySummary}
              activityLoading={activityLoading}
              activityError={activityError}
              onSelectIncident={setSelectedIncident}
              onNavigate={selectPage}
            />
          )}
          {page === 'incidents' && (
            <IncidentsPage
              incidents={incidents}
              services={services}
              token={auth.token}
              user={auth.user}
              loading={incidentLoading}
              error={incidentError}
              onRetry={loadIncidents}
              onRefresh={refresh}
              onSelectIncident={setSelectedIncident}
            />
          )}
          {page === 'services' && <ServicesPage services={services} loading={serviceLoading} error={serviceError} onRetry={loadServices} token={auth.token} user={auth.user} onRefresh={refresh} />}
          {page === 'monitoring' && <MonitoringPage services={services} token={auth.token} user={auth.user} onSelectIncident={setSelectedIncident} onRefresh={refresh} />}
          {page === 'activity' && <ActivityPage incidents={incidents} token={auth.token} />}
          {page === 'analytics' && <AnalyticsPage token={auth.token} />}
        </div>
        <footer className="app-footer"><span>CloudPulse Incident Management</span><span>Live data from your connected services</span></footer>
      </main>
      {selectedIncident && (
        <IncidentDetail
          incidentId={selectedIncident}
          token={auth.token}
          user={auth.user}
          services={services}
          onRefresh={refresh}
          onClose={() => setSelectedIncident('')}
        />
      )}
    </div>
  );
}

export default function App() {
  const [auth, setAuth] = useState(null);
  const [authScreen, setAuthScreen] = useState('login');
  const [registrationMessage, setRegistrationMessage] = useState('');
  const [registeredEmail, setRegisteredEmail] = useState('');
  const handleLogin = (result) => {
    setAuth({ token: result.token, user: result.user });
  };
  if (auth) return <Workspace auth={auth} onLogout={() => setAuth(null)} />;
  if (authScreen === 'register') {
    return (
      <CreateAccount
        onRegistered={(email) => {
          setRegisteredEmail(email);
          setRegistrationMessage('Your account is ready. Sign in to continue.');
          setAuthScreen('login');
        }}
        onSignIn={() => setAuthScreen('login')}
      />
    );
  }
  return (
    <Login
      onLogin={handleLogin}
      initialEmail={registeredEmail}
      successMessage={registrationMessage}
      onCreateAccount={() => {
        setRegistrationMessage('');
        setAuthScreen('register');
      }}
    />
  );
}
