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

async function send(baseUrl, method, path, token) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return { status: response.status, json: await response.json() };
}

test('incident detail and activity APIs are role-protected, scoped, and populated safely', {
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

  const password = 'incident-read-test-password';
  const passwordHash = await bcrypt.hash(password, 10);
  const engineer = await User.create({
    name: 'Read Test Engineer',
    email: 'read-engineer@example.test',
    passwordHash,
    role: 'engineer',
  });
  const viewer = await User.create({
    name: 'Read Test Viewer',
    email: 'read-viewer@example.test',
    passwordHash,
    role: 'viewer',
  });
  const admin = await User.findOne({ email: 'admin@cloudpulse.dev' });
  const service = await Service.findOne({ isActive: true }).sort('name');

  const mainIncident = await Incident.create({
    title: 'Read API primary incident',
    description: 'This incident tests detail and activity reads.',
    severity: 'high',
    category: 'availability',
    service: service._id,
    reportedBy: admin._id,
    assignedTo: engineer._id,
    status: 'monitoring',
  });
  const otherIncident = await Incident.create({
    title: 'Read API other incident',
    description: 'This incident must not leak into another history.',
    severity: 'low',
    category: 'performance',
    service: service._id,
    reportedBy: engineer._id,
  });
  const emptyIncident = await Incident.create({
    title: 'Read API empty history',
    description: 'This incident has no activities.',
    severity: 'medium',
    category: 'database',
    service: service._id,
    reportedBy: viewer._id,
  });

  const tiedTime = new Date('2026-12-01T10:00:00.000Z');
  const olderTime = new Date('2026-11-30T10:00:00.000Z');
  const eventIds = {
    older: new mongoose.Types.ObjectId('64b000000000000000000003'),
    tieFirst: new mongoose.Types.ObjectId('64b000000000000000000001'),
    tieSecond: new mongoose.Types.ObjectId('64b000000000000000000002'),
  };
  await Activity.create([
    {
      _id: eventIds.tieSecond,
      action: 'incident_assigned',
      incident: mainIncident._id,
      actor: engineer._id,
      message: 'Incident assignment recorded',
      details: {
        changes: [{ field: 'assignedTo', before: null, after: engineer._id }],
      },
      createdAt: tiedTime,
    },
    {
      _id: eventIds.older,
      action: 'incident_created',
      incident: mainIncident._id,
      actor: admin._id,
      message: 'Incident was created',
      createdAt: olderTime,
    },
    {
      _id: eventIds.tieFirst,
      action: 'incident_updated',
      incident: mainIncident._id,
      actor: viewer._id,
      message: 'Incident details recorded',
      details: {
        changes: [{ field: 'title', before: 'Old title', after: mainIncident.title }],
      },
      createdAt: tiedTime,
    },
    {
      action: 'incident_created',
      incident: otherIncident._id,
      actor: admin._id,
      message: 'Other incident was created',
    },
    {
      action: 'service_archived',
      service: service._id,
      incident: mainIncident._id,
      serviceName: service.name,
      actor: admin._id,
      message: 'Service archived',
    },
  ]);

  httpServer = await listen(createApp());
  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  const login = async (email, loginPassword = password) => {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: loginPassword }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).data.token;
  };
  const tokens = [
    await login('admin@cloudpulse.dev', 'password123'),
    await login(engineer.email),
    await login(viewer.email),
  ];

  await t.test('all roles can read populated incident details without sensitive user data', async () => {
    for (const token of tokens) {
      const result = await send(baseUrl, 'GET', `/api/incidents/${mainIncident.id}`, token);
      assert.equal(result.status, 200);
      assert.equal(result.json.success, true);
      const incident = result.json.data;
      assert.equal(incident._id, mainIncident.id);
      assert.equal(incident.service.name, service.name);
      assert.equal(incident.assignedTo.name, engineer.name);
      assert.equal(incident.assignedTo.role, 'engineer');
      assert.equal(incident.reportedBy.name, admin.name);
      assert.equal(incident.reportedBy.role, 'admin');

      for (const user of [incident.assignedTo, incident.reportedBy]) {
        assert.equal(Object.hasOwn(user, 'passwordHash'), false);
        assert.equal(Object.hasOwn(user, 'email'), false);
      }
      assert.equal(Object.hasOwn(incident.service, 'incidentReferenceVersion'), false);
    }
  });

  await t.test('all roles can read only the requested incident activity in stable order', async () => {
    for (const token of tokens) {
      const result = await send(
        baseUrl,
        'GET',
        `/api/incidents/${mainIncident.id}/activities`,
        token
      );
      assert.equal(result.status, 200);
      assert.equal(result.json.success, true);
      assert.deepEqual(
        result.json.data.map((activity) => activity._id),
        [eventIds.older, eventIds.tieFirst, eventIds.tieSecond].map(String)
      );
      assert.ok(result.json.data.every((activity) => activity.incident === mainIncident.id));

      for (const activity of result.json.data) {
        assert.ok(activity.actor.name);
        assert.ok(activity.actor.role);
        assert.equal(Object.hasOwn(activity.actor, 'passwordHash'), false);
        assert.equal(Object.hasOwn(activity.actor, 'email'), false);
      }
    }
  });

  await t.test('an incident with no history returns an empty array', async () => {
    const result = await send(
      baseUrl,
      'GET',
      `/api/incidents/${emptyIncident.id}/activities`,
      tokens[2]
    );
    assert.equal(result.status, 200);
    assert.deepEqual(result.json.data, []);
  });

  await t.test('unauthenticated requests are rejected', async () => {
    for (const path of [
      `/api/incidents/${mainIncident.id}`,
      `/api/incidents/${mainIncident.id}/activities`,
    ]) {
      const result = await send(baseUrl, 'GET', path);
      assert.equal(result.status, 401);
      assert.equal(result.json.success, false);
    }
  });

  await t.test('invalid IDs return 400 and valid unknown IDs return 404', async () => {
    for (const path of [
      '/api/incidents/not-an-object-id',
      '/api/incidents/not-an-object-id/activities',
    ]) {
      const invalid = await send(baseUrl, 'GET', path, tokens[0]);
      assert.equal(invalid.status, 400);
      assert.equal(invalid.json.success, false);
    }

    const missingId = new mongoose.Types.ObjectId().toString();
    for (const path of [
      `/api/incidents/${missingId}`,
      `/api/incidents/${missingId}/activities`,
    ]) {
      const missing = await send(baseUrl, 'GET', path, tokens[0]);
      assert.equal(missing.status, 404);
      assert.equal(missing.json.success, false);
    }
  });
});
