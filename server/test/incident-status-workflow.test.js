const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const connectDB = require('../config/db');
const Activity = require('../models/Activity');
const Incident = require('../models/Incident');
const Service = require('../models/Service');
const User = require('../models/User');
const { createApp } = require('../server');

async function listen(app) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, () => resolve(server));
    server.once('error', reject);
  });
}

async function closeServer(server) {
  await new Promise((resolve, reject) => {
    server.close((err) => err ? reject(err) : resolve());
  });
}

async function send(baseUrl, method, path, token, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, json: await response.json() };
}

test('incident status transitions, resolution, and reopening are authorized and atomic', {
  timeout: 120000,
}, async (t) => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    jwtSecret: process.env.JWT_SECRET,
    mongoUri: process.env.MONGO_URI,
  };
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'cloudpulse-test-secret-at-least-32-characters';
  delete process.env.MONGO_URI;

  let database;
  try {
    database = await connectDB();
  } catch (error) {
    if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.nodeEnv;
    if (previous.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous.jwtSecret;
    if (previous.mongoUri === undefined) delete process.env.MONGO_URI;
    else process.env.MONGO_URI = previous.mongoUri;
    throw error;
  }

  let httpServer;
  t.after(async () => {
    try {
      if (httpServer && httpServer.listening) await closeServer(httpServer);
      await database.close();
    } finally {
      if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous.nodeEnv;
      if (previous.jwtSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previous.jwtSecret;
      if (previous.mongoUri === undefined) delete process.env.MONGO_URI;
      else process.env.MONGO_URI = previous.mongoUri;
    }
  });

  const password = 'incident-status-test-password';
  const passwordHash = await bcrypt.hash(password, 10);
  const engineer = await User.create({
    name: 'Status Engineer',
    email: 'status-engineer@example.test',
    passwordHash,
    role: 'engineer',
  });
  const otherEngineer = await User.create({
    name: 'Other Status Engineer',
    email: 'other-status-engineer@example.test',
    passwordHash,
    role: 'engineer',
  });
  const viewer = await User.create({
    name: 'Status Viewer',
    email: 'status-viewer@example.test',
    passwordHash,
    role: 'viewer',
  });
  const admin = await User.findOne({ email: 'admin@cloudpulse.dev' });
  const service = await Service.findOne({ isActive: true }).sort('name');

  const createIncident = async (title, status = 'open', assignedTo = engineer._id) => {
    const data = {
      title,
      description: 'Incident workflow transition integration test.',
      severity: 'high',
      category: 'availability',
      service: service._id,
      reportedBy: admin._id,
      assignedTo,
      status,
    };
    if (status === 'resolved') {
      data.resolvedAt = new Date('2026-12-10T12:00:00.000Z');
      data.resolutionNotes = 'Initial mitigation restored service.';
      data.rootCause = 'Primary database node failed.';
    }
    return Incident.create(data);
  };

  const openToInvestigate = await createIncident('Open to investigation');
  const investigatingToMonitoring = await createIncident('Investigation to monitoring', 'investigating');
  const monitoringToInvestigating = await createIncident('Monitoring back to investigation', 'monitoring');
  const monitoringToResolved = await createIncident('Monitoring to resolved', 'monitoring');
  const resolvedToReopen = await createIncident('Resolved to reopen', 'resolved');
  const closedIncident = await createIncident('Closed remains read-only', 'closed');
  const unauthorizedIncident = await createIncident('Not assigned to current engineer', 'open', otherEngineer._id);
  const activityFailureIncident = await createIncident('Resolution rollback incident', 'monitoring');
  const reopenFailureIncident = await createIncident('Reopen rollback incident', 'resolved');
  const concurrentIncident = await createIncident('Concurrent status incident', 'open');

  httpServer = await listen(createApp());
  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  const login = async (email, loginPassword = password) => {
    const result = await send(baseUrl, 'POST', '/api/auth/login', null, {
      email,
      password: loginPassword,
    });
    assert.equal(result.status, 200);
    return result.json.data.token;
  };
  const adminToken = await login('admin@cloudpulse.dev', 'password123');
  const engineerToken = await login(engineer.email);
  const otherEngineerToken = await login(otherEngineer.email);
  const viewerToken = await login(viewer.email);
  const statusPath = (incident) => `/api/incidents/${incident.id}/status`;
  const reopenPath = (incident) => `/api/incidents/${incident.id}/reopen`;
  const activities = (incident, action) =>
    Activity.find({ incident: incident._id, action }).sort('createdAt').lean();

  await t.test('all approved forward and monitoring recovery transitions succeed', async () => {
    for (const [incident, token, status] of [
      [openToInvestigate, engineerToken, 'investigating'],
      [investigatingToMonitoring, engineerToken, 'monitoring'],
      [monitoringToInvestigating, engineerToken, 'investigating'],
      [monitoringToResolved, engineerToken, 'resolved'],
    ]) {
      const body = status === 'resolved'
        ? { status, resolutionNotes: 'Service restored after failover.' }
        : { status };
      const result = await send(baseUrl, 'PATCH', statusPath(incident), token, body);
      assert.equal(result.status, 200, `${incident.title} to ${status}`);
      assert.equal(result.json.data.status, status);
    }

    const statusEvents = await activities(openToInvestigate, 'incident_status_changed');
    assert.equal(statusEvents.length, 1);
    assert.equal(statusEvents[0].actor.toString(), engineer.id);
    assert.deepEqual(statusEvents[0].details.changes, [
      { field: 'status', before: 'open', after: 'investigating' },
    ]);

    const resolved = await Incident.findById(monitoringToResolved.id);
    assert.ok(resolved.resolvedAt instanceof Date);
    assert.equal(resolved.resolutionNotes, 'Service restored after failover.');
    assert.equal(resolved.rootCause, undefined);
    const resolvedEvents = await activities(monitoringToResolved, 'incident_resolved');
    assert.equal(resolvedEvents.length, 1);
    assert.equal(resolvedEvents[0].actor.toString(), engineer.id);
    assert.deepEqual(resolvedEvents[0].details.changes, [
      { field: 'status', before: 'monitoring', after: 'resolved' },
    ]);
    assert.equal(resolvedEvents[0].details.resolutionNotes, 'Service restored after failover.');
    assert.equal(resolvedEvents[0].details.rootCause, null);
    assert.ok(resolvedEvents[0].createdAt instanceof Date);
  });

  await t.test('unsupported transitions return 409 and create no activities', async () => {
    const invalidOpenToMonitoring = await createIncident('Invalid open to monitoring');
    const invalidOpenToResolved = await createIncident('Invalid open to resolved');
    const invalidInvestigatingToOpen = await createIncident(
      'Invalid investigating to open',
      'investigating'
    );
    const invalidInvestigatingToResolved = await createIncident(
      'Invalid investigating to resolved',
      'investigating'
    );
    const invalidMonitoringToOpen = await createIncident(
      'Invalid monitoring to open',
      'monitoring'
    );
    const cases = [
      [invalidOpenToMonitoring, 'monitoring', {}],
      [invalidOpenToResolved, 'resolved', {
        resolutionNotes: 'Even valid resolution details cannot skip workflow stages.',
      }],
      [invalidInvestigatingToOpen, 'open', {}],
      [invalidInvestigatingToResolved, 'resolved', {
        resolutionNotes: 'Resolution cannot skip monitoring.',
      }],
      [invalidMonitoringToOpen, 'open', {}],
      [resolvedToReopen, 'investigating'],
      [closedIncident, 'investigating'],
    ];

    for (const [incident, status, extra = {}] of cases) {
      const result = await send(
        baseUrl,
        'PATCH',
        statusPath(incident),
        adminToken,
        { status, ...extra }
      );
      assert.equal(result.status, 409, `${incident.status} to ${status}`);
      assert.equal(await Activity.exists({
        incident: incident._id,
        action: { $in: ['incident_status_changed', 'incident_resolved'] },
      }), null);
    }
  });

  await t.test('Admins can manage any non-closed incident; Engineers require ownership', async () => {
    const adminTransition = await send(
      baseUrl,
      'PATCH',
      statusPath(unauthorizedIncident),
      adminToken,
      { status: 'investigating' }
    );
    assert.equal(adminTransition.status, 200);

    const engineerDenied = await send(
      baseUrl,
      'PATCH',
      statusPath(unauthorizedIncident),
      engineerToken,
      { status: 'monitoring' }
    );
    assert.equal(engineerDenied.status, 403);

    const viewerDenied = await send(
      baseUrl,
      'PATCH',
      statusPath(openToInvestigate),
      viewerToken,
      { status: 'monitoring' }
    );
    assert.equal(viewerDenied.status, 403);

    const otherEngineerDenied = await send(
      baseUrl,
      'POST',
      reopenPath(resolvedToReopen),
      otherEngineerToken,
      { reason: 'Issue has recurred.' }
    );
    assert.equal(otherEngineerDenied.status, 403);

    const adminReopen = await send(
      baseUrl,
      'POST',
      reopenPath(resolvedToReopen),
      adminToken,
      { reason: 'Admin confirmed the issue has returned.' }
    );
    assert.equal(adminReopen.status, 200);
    assert.equal(adminReopen.json.data.status, 'investigating');
  });

  await t.test('resolution notes are required and root cause remains optional', async () => {
    for (const body of [
      { status: 'resolved' },
      { status: 'resolved', resolutionNotes: '' },
      { status: 'resolved', resolutionNotes: '   ' },
    ]) {
      const result = await send(baseUrl, 'PATCH', statusPath(monitoringToResolved), engineerToken, body);
      assert.equal(result.status, 400);
    }

    const resolutionWithRootCause = await createIncident('Resolution with root cause', 'monitoring');
    const result = await send(
      baseUrl,
      'PATCH',
      statusPath(resolutionWithRootCause),
      engineerToken,
      {
        status: 'resolved',
        resolutionNotes: 'Service restored and verified.',
        rootCause: 'Connection pool exhaustion.',
      }
    );
    assert.equal(result.status, 200);
    assert.equal(result.json.data.rootCause, 'Connection pool exhaustion.');
    const event = (await activities(resolutionWithRootCause, 'incident_resolved'))[0];
    assert.equal(event.details.rootCause, 'Connection pool exhaustion.');
  });

  await t.test('only explicit reopen with a reason works; it snapshots and clears resolution fields', async () => {
    const resolved = await createIncident('Explicit reopen', 'resolved');
    for (const body of [{}, { reason: '' }, { reason: '   ' }]) {
      const invalid = await send(baseUrl, 'POST', reopenPath(resolved), adminToken, body);
      assert.equal(invalid.status, 400);
    }

    const forbiddenStatusEndpoint = await send(
      baseUrl,
      'PATCH',
      statusPath(resolved),
      adminToken,
      { status: 'investigating' }
    );
    assert.equal(forbiddenStatusEndpoint.status, 409);

    const reopened = await send(baseUrl, 'POST', reopenPath(resolved), engineerToken, {
      reason: '  Error rate increased again.  ',
    });
    assert.equal(reopened.status, 200);
    assert.equal(reopened.json.data.status, 'investigating');
    assert.equal(reopened.json.data.resolvedAt, undefined);
    assert.equal(reopened.json.data.resolutionNotes, undefined);
    assert.equal(reopened.json.data.rootCause, undefined);

    const event = (await activities(resolved, 'incident_reopened'))[0];
    assert.equal(event.actor.toString(), engineer.id);
    assert.deepEqual(event.details.changes, [
      { field: 'status', before: 'resolved', after: 'investigating' },
    ]);
    assert.equal(event.details.reason, 'Error rate increased again.');
    assert.equal(event.details.previousResolution.resolvedAt.getTime(),
      resolved.resolvedAt.getTime());
    assert.equal(event.details.previousResolution.resolutionNotes, resolved.resolutionNotes);
    assert.equal(event.details.previousResolution.rootCause, resolved.rootCause);
    assert.ok(event.createdAt instanceof Date);
  });

  await t.test('legacy closed incidents cannot be reopened', async () => {
    const result = await send(baseUrl, 'POST', reopenPath(closedIncident), adminToken, {
      reason: 'This must not change a legacy closed record.',
    });
    assert.equal(result.status, 409);
    assert.equal((await Incident.findById(closedIncident.id)).status, 'closed');
    assert.equal(await Activity.exists({
      incident: closedIncident._id,
      action: 'incident_reopened',
    }), null);
  });

  await t.test('resolution and reopen activity failures roll back every field', async () => {
    const originalCreate = Activity.create;
    const originalConsoleError = console.error;
    Activity.create = function (documents, options) {
      const first = Array.isArray(documents) ? documents[0] : documents;
      if (
        (first.action === 'incident_resolved' &&
          String(first.incident) === activityFailureIncident.id) ||
        (first.action === 'incident_reopened' &&
          String(first.incident) === reopenFailureIncident.id)
      ) {
        return Promise.reject(new Error('forced status activity failure'));
      }
      return originalCreate.call(this, documents, options);
    };
    console.error = () => {};

    try {
      const failedResolution = await send(
        baseUrl,
        'PATCH',
        statusPath(activityFailureIncident),
        engineerToken,
        {
          status: 'resolved',
          resolutionNotes: 'This resolution must roll back.',
          rootCause: 'Test failure injection.',
        }
      );
      assert.equal(failedResolution.status, 500);
      const unchanged = await Incident.findById(activityFailureIncident.id);
      assert.equal(unchanged.status, 'monitoring');
      assert.equal(unchanged.resolvedAt, undefined);
      assert.equal(unchanged.resolutionNotes, undefined);
      assert.equal(unchanged.rootCause, undefined);
      assert.equal(await Activity.exists({
        incident: activityFailureIncident._id,
        action: 'incident_resolved',
      }), null);

      const failedReopen = await send(
        baseUrl,
        'POST',
        reopenPath(reopenFailureIncident),
        engineerToken,
        { reason: 'This reopen must roll back.' }
      );
      assert.equal(failedReopen.status, 500);
      const stillResolved = await Incident.findById(reopenFailureIncident.id);
      assert.equal(stillResolved.status, 'resolved');
      assert.equal(stillResolved.resolvedAt.getTime(),
        reopenFailureIncident.resolvedAt.getTime());
      assert.equal(stillResolved.resolutionNotes, reopenFailureIncident.resolutionNotes);
      assert.equal(stillResolved.rootCause, reopenFailureIncident.rootCause);
      assert.equal(await Activity.exists({
        incident: reopenFailureIncident._id,
        action: 'incident_reopened',
      }), null);
    } finally {
      Activity.create = originalCreate;
      console.error = originalConsoleError;
    }
  });

  await t.test('concurrent transitions from the same version return one conflict', async () => {
    const originalFindById = Incident.findById;
    let arrivals = 0;
    let releaseReads;
    const readsReady = new Promise((resolve) => {
      releaseReads = resolve;
    });

    Incident.findById = function (id, ...args) {
      const query = originalFindById.call(this, id, ...args);
      if (String(id) !== concurrentIncident.id || arrivals >= 2) return query;

      const originalExec = query.exec.bind(query);
      query.exec = async function (...execArgs) {
        const document = await originalExec(...execArgs);
        arrivals += 1;
        if (arrivals === 2) releaseReads();
        await readsReady;
        return document;
      };
      return query;
    };

    let results;
    try {
      results = await Promise.all([
        send(baseUrl, 'PATCH', statusPath(concurrentIncident), engineerToken, {
          status: 'investigating',
        }),
        send(baseUrl, 'PATCH', statusPath(concurrentIncident), adminToken, {
          status: 'investigating',
        }),
      ]);
    } finally {
      Incident.findById = originalFindById;
    }

    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
    assert.equal((await activities(concurrentIncident, 'incident_status_changed')).length, 1);
    assert.equal((await Incident.findById(concurrentIncident.id)).status, 'investigating');
  });
});
