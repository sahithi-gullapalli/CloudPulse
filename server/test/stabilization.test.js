const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

const connectDB = require('../config/db');
const User = require('../models/User');
const Service = require('../models/Service');
const { createApp, startServer } = require('../server');

async function listen(app) {
  const server = await new Promise((resolve, reject) => {
    const httpServer = app.listen(0, () => resolve(httpServer));
    httpServer.once('error', reject);
  });
  return server;
}

async function closeServer(server) {
  await new Promise((resolve, reject) => {
    server.close((err) => err ? reject(err) : resolve());
  });
}

test('temporary replica set spawn options isolate Ctrl+C only on Windows', () => {
  const getTemporaryReplSetOptions = connectDB.getTemporaryReplSetOptions;

  assert.deepEqual(getTemporaryReplSetOptions('win32'), {
    replSet: {
      count: 1,
      spawn: { detached: true, windowsHide: true },
    },
  });
  assert.deepEqual(getTemporaryReplSetOptions('linux'), {
    replSet: { count: 1 },
  });
  assert.deepEqual(getTemporaryReplSetOptions('darwin'), {
    replSet: { count: 1 },
  });
});

test('production startup rejects a missing MongoDB URI without starting a temporary replica set', async (t) => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    mongoUri: process.env.MONGO_URI,
  };
  const originalCreate = MongoMemoryReplSet.create;
  let temporaryReplSetStarted = false;
  process.env.NODE_ENV = 'production';
  delete process.env.MONGO_URI;
  MongoMemoryReplSet.create = async function (...args) {
    temporaryReplSetStarted = true;
    return originalCreate.apply(this, args);
  };

  t.after(() => {
    MongoMemoryReplSet.create = originalCreate;
    if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.nodeEnv;
    if (previous.mongoUri === undefined) delete process.env.MONGO_URI;
    else process.env.MONGO_URI = previous.mongoUri;
  });

  await assert.rejects(
    connectDB(),
    /MONGO_URI is required in production; temporary MongoDB is disabled/
  );
  assert.equal(temporaryReplSetStarted, false);
});

test('production never seeds demo data even when SEED_DEMO is true', { timeout: 120000 }, async (t) => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    mongoUri: process.env.MONGO_URI,
    seedDemo: process.env.SEED_DEMO,
  };
  const replSet = await MongoMemoryReplSet.create(connectDB.getTemporaryReplSetOptions());
  process.env.NODE_ENV = 'production';
  process.env.SEED_DEMO = 'true';

  process.env.MONGO_URI = replSet.getUri('cloudpulse-production-seed-test');
  let database;

  t.after(async () => {
    try {
      if (database) await database.close();
    } finally {
      try {
        await replSet.stop();
      } finally {
        if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previous.nodeEnv;
        if (previous.mongoUri === undefined) delete process.env.MONGO_URI;
        else process.env.MONGO_URI = previous.mongoUri;
        if (previous.seedDemo === undefined) delete process.env.SEED_DEMO;
        else process.env.SEED_DEMO = previous.seedDemo;
      }
    }
  });

  database = await connectDB();
  assert.equal(database.temporary, false);
  assert.equal(await User.exists({ email: 'admin@cloudpulse.dev' }), null);
  assert.equal(await Service.countDocuments(), 0);
});

test('createApp does not open a port or connect to MongoDB', () => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'cloudpulse-test-secret-at-least-32-characters';

  const app = createApp();
  assert.equal(typeof app.listen, 'function');
});

test('createApp rejects missing or insecure JWT secrets in production', () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousSecret = process.env.JWT_SECRET;

  try {
    process.env.NODE_ENV = 'production';
    delete process.env.JWT_SECRET;
    assert.throws(() => createApp(), /strong JWT_SECRET/);

    process.env.JWT_SECRET = 'change-me';
    assert.throws(() => createApp(), /strong JWT_SECRET/);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test('stabilized API preserves login, reads, incident creation, and JSON 404', { timeout: 120000 }, async (t) => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'cloudpulse-test-secret-at-least-32-characters';
  delete process.env.MONGO_URI;

  const database = await connectDB();
  t.after(() => database.close());

  const app = createApp();
  const httpServer = await listen(app);
  t.after(() => closeServer(httpServer));
  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'admin@cloudpulse.dev',
      password: 'password123',
    }),
  });
  assert.equal(loginResponse.status, 200);
  const login = await loginResponse.json();
  assert.equal(login.success, true);
  assert.equal(login.data.user.name, 'Demo Admin');
  assert.equal(login.data.user.role, 'admin');

  const authHeaders = {
    Authorization: `Bearer ${login.data.token}`,
  };

  const servicesResponse = await fetch(`${baseUrl}/api/services`, { headers: authHeaders });
  assert.equal(servicesResponse.status, 200);
  const services = await servicesResponse.json();
  assert.equal(services.success, true);
  assert.ok(services.data.length >= 3);

  const beforeResponse = await fetch(`${baseUrl}/api/incidents`, { headers: authHeaders });
  assert.equal(beforeResponse.status, 200);

  const createResponse = await fetch(`${baseUrl}/api/incidents`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Stabilization test incident',
      description: 'This incident verifies transaction-backed incident creation.',
      severity: 'high',
      category: 'availability',
      service: services.data[0]._id,
    }),
  });
  assert.equal(createResponse.status, 201);
  const created = await createResponse.json();
  assert.equal(created.success, true);
  assert.equal(created.data.status, 'open');
  assert.equal(created.data.title, 'Stabilization test incident');

  const incidentsResponse = await fetch(`${baseUrl}/api/incidents`, { headers: authHeaders });
  assert.equal(incidentsResponse.status, 200);
  const incidents = await incidentsResponse.json();
  assert.equal(incidents.success, true);
  assert.ok(incidents.data.some((incident) => incident._id === created.data._id));

  const missingResponse = await fetch(`${baseUrl}/api/not-a-route`);
  assert.equal(missingResponse.status, 404);
  const missing = await missingResponse.json();
  assert.deepEqual(missing, { success: false, message: 'Not found', errors: [] });

  const oversizedResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ padding: 'x'.repeat(101 * 1024) }),
  });
  assert.equal(oversizedResponse.status, 413);
  assert.deepEqual(await oversizedResponse.json(), {
    success: false,
    message: 'Request body is too large',
    errors: [],
  });
});

test('database close is shared, runs once, and disconnects before stopping the replica set', { timeout: 120000 }, async (t) => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'cloudpulse-test-secret-at-least-32-characters';
  delete process.env.MONGO_URI;

  const events = [];
  const originalDisconnect = mongoose.disconnect;
  const originalStop = MongoMemoryReplSet.prototype.stop;
  mongoose.disconnect = function (...args) {
    events.push('mongoose.disconnect');
    return originalDisconnect.apply(this, args);
  };
  MongoMemoryReplSet.prototype.stop = function (...args) {
    events.push('replSet.stop');
    return originalStop.apply(this, args);
  };
  t.after(() => {
    mongoose.disconnect = originalDisconnect;
    MongoMemoryReplSet.prototype.stop = originalStop;
  });

  const database = await connectDB();
  const firstClose = database.close();
  const secondClose = database.close();
  assert.strictEqual(secondClose, firstClose);
  await Promise.all([firstClose, secondClose]);
  assert.deepEqual(events, ['mongoose.disconnect', 'replSet.stop']);
});

test('server close waits for requests and shares cleanup across concurrent calls and signals', async (t) => {
  const originalExitCode = process.exitCode;
  const events = [];
  let releaseRequest;
  let markRequestStarted;
  const requestStarted = new Promise((resolve) => {
    markRequestStarted = resolve;
  });
  const requestGate = new Promise((resolve) => {
    releaseRequest = resolve;
  });
  const app = express();
  app.use((req, res, next) => {
    res.once('finish', () => events.push('http.response-finished'));
    next();
  });
  app.get('/slow', async (req, res) => {
    markRequestStarted();
    await requestGate;
    res.end('done');
  });

  const runtime = await startServer({
    app,
    port: 0,
    monitoringScheduler: {
      start() {},
      stop: async () => events.push('monitoring.stop'),
    },
    connectDB: async () => ({
      close: async () => events.push('database.close'),
    }),
  });
  t.after(async () => {
    if (runtime.httpServer.listening) await runtime.close();
    process.exitCode = originalExitCode;
  });

  const request = fetch(`http://127.0.0.1:${runtime.httpServer.address().port}/slow`);
  await requestStarted;
  const firstClose = runtime.close();
  const secondClose = runtime.close();
  assert.strictEqual(secondClose, firstClose);

  process.emit('SIGINT');
  process.emit('SIGTERM');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ['monitoring.stop']);

  releaseRequest();
  const response = await request;
  assert.equal(response.status, 200);
  await Promise.all([firstClose, secondClose]);

  assert.deepEqual(events, [
    'monitoring.stop',
    'http.response-finished',
    'database.close',
  ]);
});

test('database startup failure uses the same disconnect-then-replica-set cleanup', { timeout: 120000 }, async (t) => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'cloudpulse-test-secret-at-least-32-characters';
  delete process.env.MONGO_URI;

  const events = [];
  const startupError = new Error('forced transaction-capability check failure');
  const originalConnect = mongoose.connect;
  const originalDisconnect = mongoose.disconnect;
  const originalStop = MongoMemoryReplSet.prototype.stop;
  mongoose.connect = async function (...args) {
    const result = await originalConnect.apply(this, args);
    mongoose.connection.db.admin = () => ({
      command: async () => {
        throw startupError;
      },
    });
    return result;
  };
  mongoose.disconnect = function (...args) {
    events.push('mongoose.disconnect');
    return originalDisconnect.apply(this, args);
  };
  MongoMemoryReplSet.prototype.stop = function (...args) {
    events.push('replSet.stop');
    return originalStop.apply(this, args);
  };
  t.after(() => {
    mongoose.connect = originalConnect;
    mongoose.disconnect = originalDisconnect;
    MongoMemoryReplSet.prototype.stop = originalStop;
  });

  await assert.rejects(connectDB(), (err) => err === startupError);
  assert.deepEqual(events, ['mongoose.disconnect', 'replSet.stop']);
});

test('database startup migrates missing and invalid legacy roles to viewer', { timeout: 120000 }, async (t) => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    mongoUri: process.env.MONGO_URI,
    seedDemo: process.env.SEED_DEMO,
  };
  process.env.NODE_ENV = 'test';
  delete process.env.MONGO_URI;
  delete process.env.SEED_DEMO;

  const originalConnect = mongoose.connect;
  const legacyIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  mongoose.connect = async function (...args) {
    const result = await originalConnect.apply(this, args);
    await mongoose.connection.db.collection('users').insertMany([
      {
        _id: legacyIds[0],
        name: 'Legacy Missing Role',
        email: 'legacy-missing-role@example.test',
        passwordHash: 'not-used',
      },
      {
        _id: legacyIds[1],
        name: 'Legacy Invalid Role',
        email: 'legacy-invalid-role@example.test',
        passwordHash: 'not-used',
        role: 'superuser',
      },
    ]);
    return result;
  };

  let database;
  t.after(async () => {
    mongoose.connect = originalConnect;
    try {
      if (database) await database.close();
    } finally {
      if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous.nodeEnv;
      if (previous.mongoUri === undefined) delete process.env.MONGO_URI;
      else process.env.MONGO_URI = previous.mongoUri;
      if (previous.seedDemo === undefined) delete process.env.SEED_DEMO;
      else process.env.SEED_DEMO = previous.seedDemo;
    }
  });

  database = await connectDB();
  assert.equal((await User.collection.findOne({ _id: legacyIds[0] })).role, 'viewer');
  assert.equal((await User.collection.findOne({ _id: legacyIds[1] })).role, 'viewer');
  assert.equal((await User.findOne({ email: 'admin@cloudpulse.dev' })).role, 'admin');
});

test('RBAC enforces roles on direct API requests and applies role changes immediately', { timeout: 120000 }, async (t) => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    jwtSecret: process.env.JWT_SECRET,
    mongoUri: process.env.MONGO_URI,
  };
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'cloudpulse-test-secret-at-least-32-characters';
  delete process.env.MONGO_URI;

  const database = await connectDB();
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

  const password = 'rbac-test-password';
  const passwordHash = await bcrypt.hash(password, 10);
  const engineer = await User.create({
    name: 'Engineer',
    email: 'engineer@example.test',
    passwordHash,
    role: 'engineer',
  });
  const viewer = await User.create({
    name: 'Viewer',
    email: 'viewer@example.test',
    passwordHash,
    role: 'viewer',
  });

  httpServer = await listen(createApp());
  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  const login = async (email, loginPassword = password) => {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: loginPassword }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };
  const adminLogin = await login('admin@cloudpulse.dev', 'password123');
  const engineerLogin = await login(engineer.email);
  const viewerLogin = await login(viewer.email);
  const auth = (token) => ({ Authorization: `Bearer ${token}` });
  const servicesResponse = await fetch(`${baseUrl}/api/services`, {
    headers: auth(adminLogin.token),
  });
  const services = (await servicesResponse.json()).data;
  const service = services[0]._id;
  const incidentBody = (title, extra = {}) => ({
    title,
    description: 'This request tests role enforcement.',
    severity: 'high',
    category: 'availability',
    service,
    ...extra,
  });
  const create = (token, body) => fetch(`${baseUrl}/api/incidents`, {
    method: 'POST',
    headers: { ...auth(token), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  assert.equal(adminLogin.user.role, 'admin');
  assert.equal(engineerLogin.user.role, 'engineer');
  assert.equal(viewerLogin.user.role, 'viewer');
  assert.equal(jwt.decode(viewerLogin.token).role, undefined);

  for (const loginData of [adminLogin, engineerLogin, viewerLogin]) {
    assert.equal((await fetch(`${baseUrl}/api/services`, {
      headers: auth(loginData.token),
    })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/incidents`, {
      headers: auth(loginData.token),
    })).status, 200);
  }

  const adminCreate = await create(adminLogin.token, incidentBody(
    'Admin assigned incident',
    { assignedTo: viewer.id }
  ));
  assert.equal(adminCreate.status, 403);
  assert.deepEqual(await adminCreate.json(), {
    success: false,
    message: 'Incidents can only be assigned to admins or engineers',
    errors: [],
  });

  const adminEngineerCreate = await create(adminLogin.token, incidentBody(
    'Admin assigned engineer incident',
    { assignedTo: engineer.id }
  ));
  assert.equal(adminEngineerCreate.status, 201);
  assert.equal((await adminEngineerCreate.json()).data.assignedTo, engineer.id);

  const engineerSelfCreate = await create(engineerLogin.token, incidentBody(
    'Engineer self assignment',
    { assignedTo: engineer.id }
  ));
  assert.equal(engineerSelfCreate.status, 201);

  const engineerOtherCreate = await create(engineerLogin.token, incidentBody(
    'Engineer other assignment',
    { assignedTo: viewer.id }
  ));
  assert.equal(engineerOtherCreate.status, 403);
  assert.deepEqual(await engineerOtherCreate.json(), {
    success: false,
    message: 'Engineers can only assign incidents to themselves',
    errors: [],
  });

  const viewerCreate = await create(viewerLogin.token, incidentBody('Viewer write attempt'));
  assert.equal(viewerCreate.status, 403);
  assert.deepEqual(await viewerCreate.json(), {
    success: false,
    message: 'Forbidden',
    errors: [],
  });

  const forgedViewerToken = jwt.sign(
    { id: viewer.id, role: 'admin' },
    process.env.JWT_SECRET,
    { expiresIn: '8h' }
  );
  assert.equal((await create(forgedViewerToken, incidentBody('Forged token role'))).status, 403);
  assert.equal((await create(engineerLogin.token, incidentBody(
    'Forged body role',
    { role: 'admin' }
  ))).status, 400);

  await User.updateOne({ _id: engineer.id }, { $set: { role: 'viewer' } });
  assert.equal((await create(engineerLogin.token, incidentBody('Role changed to viewer'))).status, 403);
  await User.updateOne({ _id: engineer.id }, { $set: { role: 'admin' } });
  assert.equal((await create(engineerLogin.token, incidentBody('Role changed to admin'))).status, 201);

  await User.collection.updateOne({ _id: viewer._id }, { $set: { role: 'superuser' } });
  const invalidRoleRead = await fetch(`${baseUrl}/api/services`, {
    headers: auth(viewerLogin.token),
  });
  assert.equal(invalidRoleRead.status, 403);
  assert.equal((await invalidRoleRead.json()).message, 'User role is not configured');
  await User.collection.updateOne({ _id: viewer._id }, { $unset: { role: '' } });
  const missingRoleRead = await fetch(`${baseUrl}/api/incidents`, {
    headers: auth(viewerLogin.token),
  });
  assert.equal(missingRoleRead.status, 200);
  assert.equal((await create(viewerLogin.token, incidentBody('Missing role write attempt'))).status, 403);
});
