const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

const connectDB = require('../config/db');
const Activity = require('../models/Activity');
const MonitoringConfig = require('../models/MonitoringConfig');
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

function incidentBody(service, title = 'Service management incident') {
  return {
    title,
    description: 'This incident verifies service compatibility.',
    severity: 'high',
    category: 'availability',
    service,
  };
}

test('service management enforces CRUD roles and preserves incident history', { timeout: 120000 }, async (t) => {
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

  const password = 'service-management-test-password';
  const passwordHash = await bcrypt.hash(password, 10);
  const engineer = await User.create({
    name: 'Service Engineer',
    email: 'service-engineer@example.test',
    passwordHash,
    role: 'engineer',
  });
  const viewer = await User.create({
    name: 'Service Viewer',
    email: 'service-viewer@example.test',
    passwordHash,
    role: 'viewer',
  });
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
  const viewerToken = await login(viewer.email);
  const validService = {
    name: 'Payments API',
    description: 'Payment processing service',
    provider: 'aws',
    environment: 'production',
  };

  await t.test('all roles can list and read services', async () => {
    for (const token of [adminToken, engineerToken, viewerToken]) {
      const list = await send(baseUrl, 'GET', '/api/services', token);
      assert.equal(list.status, 200);
      assert.ok(list.json.data.some((service) => service.name === 'Checkout API'));

      const service = list.json.data.find((entry) => entry.name === 'Checkout API');
      const detail = await send(baseUrl, 'GET', `/api/services/${service._id}`, token);
      assert.equal(detail.status, 200);
      assert.equal(detail.json.data.name, 'Checkout API');
      assert.equal(detail.json.data.isActive, true);
    }
  });

  await t.test('only admins can create, update, and archive services', async () => {
    for (const token of [engineerToken, viewerToken]) {
      assert.equal((await send(baseUrl, 'POST', '/api/services', token, validService)).status, 403);
      assert.equal((await send(baseUrl, 'PATCH', '/api/services/000000000000000000000001', token, {
        description: 'Not permitted',
      })).status, 403);
      assert.equal((await send(baseUrl, 'DELETE', '/api/services/000000000000000000000001', token)).status, 403);
    }
  });

  let createdService;
  await t.test('create validates fields and prevents active case-insensitive duplicates', async () => {
    const invalid = await send(baseUrl, 'POST', '/api/services', adminToken, {
      ...validService,
      provider: 'unlisted',
      environment: 'qa',
      healthStatus: 'unknown',
      unexpected: true,
    });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.json.message, 'Validation failed');
    assert.deepEqual(
      invalid.json.errors.map((error) => error.field).sort(),
      ['environment', 'healthStatus', 'provider', 'unexpected']
    );

    const missingRequired = await send(baseUrl, 'POST', '/api/services', adminToken, {
      name: 'Incomplete service',
    });
    assert.equal(missingRequired.status, 400);
    assert.deepEqual(
      missingRequired.json.errors.map((error) => error.field).sort(),
      ['environment', 'provider']
    );

    const created = await send(baseUrl, 'POST', '/api/services', adminToken, validService);
    assert.equal(created.status, 201);
    assert.equal(created.json.data.name, validService.name);
    assert.equal(created.json.data.healthStatus, 'operational');
    assert.equal(created.json.data.isActive, true);
    assert.equal('incidentReferenceVersion' in created.json.data, false);
    createdService = created.json.data;

    const duplicate = await send(baseUrl, 'POST', '/api/services', adminToken, {
      ...validService,
      name: '  payments api ',
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.json.errors[0].field, 'name');
  });

  await t.test('PATCH supports partial updates and validates unknown and empty bodies', async () => {
    const empty = await send(baseUrl, 'PATCH', `/api/services/${createdService._id}`, adminToken, {});
    assert.equal(empty.status, 400);
    assert.equal(empty.json.errors[0].field, 'body');

    const unknownField = await send(
      baseUrl,
      'PATCH',
      `/api/services/${createdService._id}`,
      adminToken,
      { isActive: false }
    );
    assert.equal(unknownField.status, 400);
    assert.equal(unknownField.json.errors[0].field, 'isActive');

    const updated = await send(
      baseUrl,
      'PATCH',
      `/api/services/${createdService._id}`,
      adminToken,
      { description: 'Updated description' }
    );
    assert.equal(updated.status, 200);
    assert.equal(updated.json.data.description, 'Updated description');
    assert.equal(updated.json.data.name, validService.name);
    assert.equal(updated.json.data.provider, validService.provider);
    assert.equal(updated.json.data.environment, validService.environment);

    const duplicateName = await send(
      baseUrl,
      'PATCH',
      `/api/services/${createdService._id}`,
      adminToken,
      { name: 'auth service' }
    );
    assert.equal(duplicateName.status, 409);
  });

  await t.test('manual health updates are allowed while monitoring is disabled and rejected while enabled', async () => {
    await MonitoringConfig.create({ service: createdService._id, enabled: true });

    const descriptionOnly = await send(
      baseUrl,
      'PATCH',
      `/api/services/${createdService._id}`,
      adminToken,
      {
        description: 'Monitoring-enabled metadata edit',
        healthStatus: createdService.healthStatus,
      }
    );
    assert.equal(descriptionOnly.status, 200);

    const blockedHealthEdit = await send(
      baseUrl,
      'PATCH',
      `/api/services/${createdService._id}`,
      adminToken,
      { healthStatus: 'degraded' }
    );
    assert.equal(blockedHealthEdit.status, 409);
    assert.match(blockedHealthEdit.json.message, /Disable monitoring/);
    assert.equal((await Service.findById(createdService._id)).healthStatus, 'operational');

    await MonitoringConfig.updateOne(
      { service: createdService._id },
      { $set: { enabled: false } }
    );
    const allowedHealthEdit = await send(
      baseUrl,
      'PATCH',
      `/api/services/${createdService._id}`,
      adminToken,
      { healthStatus: 'degraded' }
    );
    assert.equal(allowedHealthEdit.status, 200);
    assert.equal(allowedHealthEdit.json.data.healthStatus, 'degraded');
  });

  await t.test('unknown service IDs return consistent errors', async () => {
    const unknownId = '000000000000000000000001';
    assert.equal((await send(baseUrl, 'GET', `/api/services/${unknownId}`, adminToken)).status, 404);
    assert.equal((await send(baseUrl, 'PATCH', `/api/services/${unknownId}`, adminToken, {
      description: 'Updated',
    })).status, 404);
    assert.equal((await send(baseUrl, 'DELETE', `/api/services/${unknownId}`, adminToken)).status, 404);
    assert.equal((await send(baseUrl, 'GET', '/api/services/not-an-object-id', adminToken)).status, 400);
  });

  await t.test('unused service can be archived and its name reused by an active service', async () => {
    const archived = await send(
      baseUrl,
      'DELETE',
      `/api/services/${createdService._id}`,
      adminToken
    );
    assert.equal(archived.status, 200);
    assert.equal(archived.json.data.isActive, false);

    const list = await send(baseUrl, 'GET', '/api/services', adminToken);
    assert.equal(list.json.data.some((service) => service._id === createdService._id), false);

    for (const token of [adminToken, engineerToken, viewerToken]) {
      const detail = await send(
        baseUrl,
        'GET',
        `/api/services/${createdService._id}`,
        token
      );
      assert.equal(detail.status, 200);
      assert.equal(detail.json.data.isActive, false);
    }

    const reused = await send(baseUrl, 'POST', '/api/services', adminToken, {
      ...validService,
      name: 'PAYMENTS API',
    });
    assert.equal(reused.status, 201);
    assert.notEqual(reused.json.data._id, createdService._id);
  });

  await t.test('incident references survive archival and archived services reject new incidents', async () => {
    const list = await send(baseUrl, 'GET', '/api/services', adminToken);
    const activeService = list.json.data.find((service) => service.name === 'Auth Service');
    assert.ok(activeService);

    const createdIncident = await send(
      baseUrl,
      'POST',
      '/api/incidents',
      adminToken,
      incidentBody(activeService._id)
    );
    assert.equal(createdIncident.status, 201);

    const archived = await send(
      baseUrl,
      'DELETE',
      `/api/services/${activeService._id}`,
      adminToken
    );
    assert.equal(archived.status, 200);

    const incidents = await send(baseUrl, 'GET', '/api/incidents', viewerToken);
    const historicalIncident = incidents.json.data.find(
      (incident) => incident._id === createdIncident.json.data._id
    );
    assert.equal(historicalIncident.service._id, activeService._id);
    assert.equal(historicalIncident.service.name, 'Auth Service');

    const rejected = await send(
      baseUrl,
      'POST',
      '/api/incidents',
      adminToken,
      incidentBody(activeService._id, 'Archived service incident')
    );
    assert.equal(rejected.status, 409);
    assert.equal(rejected.json.errors[0].field, 'service');
  });

  await t.test('service events retain action, actor, target, name snapshot, and timestamp', async () => {
    const events = await Activity.find({ service: createdService._id }).sort('createdAt');
    assert.deepEqual(
      events.map((event) => event.action),
      [
        'service_created',
        'service_updated',
        'service_updated',
        'service_updated',
        'service_archived',
      ]
    );
    for (const event of events) {
      assert.equal(String(event.service), createdService._id);
      assert.equal(event.serviceName, validService.name);
      assert.equal(String(event.actor), (await User.findOne({ email: 'admin@cloudpulse.dev' })).id);
      assert.ok(event.createdAt instanceof Date);
    }
  });

  await t.test('service changes roll back when activity creation fails', async () => {
    const originalCreate = Activity.create;
    const originalConsoleError = console.error;
    const loggedErrors = [];
    Activity.create = function (documents, options) {
      const first = Array.isArray(documents) ? documents[0] : documents;
      if (first.action === 'service_created' && first.serviceName === 'Rollback Service') {
        return Promise.reject(new Error('forced service activity failure'));
      }
      return originalCreate.call(this, documents, options);
    };
    console.error = (err) => loggedErrors.push(err);

    try {
      const failed = await send(baseUrl, 'POST', '/api/services', adminToken, {
        name: 'Rollback Service',
        provider: 'gcp',
        environment: 'staging',
      });
      assert.equal(failed.status, 500);
      assert.equal(await Service.exists({ name: 'Rollback Service' }), null);
      assert.equal(
        await Activity.exists({ action: 'service_created', serviceName: 'Rollback Service' }),
        null
      );
      assert.equal(loggedErrors.length, 1);
      assert.match(loggedErrors[0].message, /forced service activity failure/);
    } finally {
      Activity.create = originalCreate;
      console.error = originalConsoleError;
    }
  });
});

test('service migration backfills legacy documents idempotently and preserves explicit environments', { timeout: 120000 }, async (t) => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    mongoUri: process.env.MONGO_URI,
    seedDemo: process.env.SEED_DEMO,
  };
  const replicaSet = await MongoMemoryReplSet.create();
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = replicaSet.getUri('cloudpulse-service-migration');
  process.env.SEED_DEMO = 'true';

  const legacyIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  const originalConnect = mongoose.connect;
  let injected = false;
  let database;
  mongoose.connect = async function (...args) {
    const connection = await originalConnect.apply(this, args);
    if (!injected) {
      injected = true;
      await Service.collection.insertMany([
        { _id: legacyIds[0], name: '  Legacy Worker  ', environment: 'staging' },
        {
          _id: legacyIds[1],
          name: 'Preserve Existing Service',
          description: 'User data must remain unchanged',
          provider: 'azure',
          environment: 'production',
          healthStatus: 'degraded',
          isActive: false,
        },
      ]);
      await Service.collection.createIndex({ name: 1 }, { unique: true });
    }
    return connection;
  };

  t.after(async () => {
    mongoose.connect = originalConnect;
    try {
      if (database) await database.close();
      await mongoose.disconnect();
    } finally {
      try {
        await replicaSet.stop();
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
  let legacy = await Service.collection.findOne({ _id: legacyIds[0] });
  assert.equal(legacy.name, 'Legacy Worker');
  assert.equal(legacy.description, '');
  assert.equal(legacy.provider, 'other');
  assert.equal(legacy.environment, 'staging');
  assert.equal(legacy.healthStatus, 'operational');
  assert.equal(legacy.isActive, true);
  assert.equal(legacy.incidentReferenceVersion, 0);

  const preserved = await Service.collection.findOne({ _id: legacyIds[1] });
  assert.equal(preserved.description, 'User data must remain unchanged');
  assert.equal(preserved.provider, 'azure');
  assert.equal(preserved.environment, 'production');
  assert.equal(preserved.healthStatus, 'degraded');
  assert.equal(preserved.isActive, false);

  for (const name of ['Checkout API', 'Auth Service', 'Primary Database']) {
    assert.ok(await Service.exists({ name, isActive: true }));
  }
  let indexes = await Service.collection.listIndexes().toArray();
  assert.equal(indexes.some((index) => index.name === 'name_1'), false);
  assert.ok(indexes.some((index) => index.name === Service.ACTIVE_NAME_INDEX));

  await database.close();
  database = await connectDB();
  legacy = await Service.collection.findOne({ _id: legacyIds[0] });
  assert.equal(legacy.name, 'Legacy Worker');
  assert.equal(legacy.environment, 'staging');
  assert.equal(legacy.provider, 'other');
  assert.ok(await Service.exists({ name: 'Checkout API', isActive: true }));
});

test('service migration reports missing, null, and invalid environments before changing documents or indexes', { timeout: 120000 }, async (t) => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    mongoUri: process.env.MONGO_URI,
    seedDemo: process.env.SEED_DEMO,
  };
  const replicaSet = await MongoMemoryReplSet.create();
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = replicaSet.getUri('cloudpulse-service-environments');
  delete process.env.SEED_DEMO;

  const serviceIds = [
    new mongoose.Types.ObjectId(),
    new mongoose.Types.ObjectId(),
    new mongoose.Types.ObjectId(),
    new mongoose.Types.ObjectId(),
  ];
  const originalConnect = mongoose.connect;
  let injected = false;
  mongoose.connect = async function (...args) {
    const connection = await originalConnect.apply(this, args);
    if (!injected) {
      injected = true;
      await Service.collection.insertMany([
        { _id: serviceIds[0], name: 'Missing Environment' },
        { _id: serviceIds[1], name: 'Null Environment', environment: null },
        { _id: serviceIds[2], name: 'Invalid Environment', environment: 'qa' },
        { _id: serviceIds[3], name: 'Valid Environment', environment: 'production' },
      ]);
      await Service.collection.createIndex({ name: 1 }, { unique: true });
    }
    return connection;
  };

  t.after(async () => {
    mongoose.connect = originalConnect;
    try {
      await mongoose.disconnect();
    } finally {
      try {
        await replicaSet.stop();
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

  let startupError;
  await assert.rejects(connectDB(), (err) => {
    startupError = err;
    return /explicitly assign environment/.test(err.message);
  });
  for (const id of serviceIds.slice(0, 3)) {
    assert.ok(startupError.message.includes(String(id)));
  }
  assert.ok(startupError.message.includes('environment: <missing>'));
  assert.ok(startupError.message.includes('environment: null'));
  assert.ok(startupError.message.includes('"qa"'));
  assert.equal(startupError.message.includes(String(serviceIds[3])), false);

  await originalConnect(process.env.MONGO_URI);
  for (let index = 0; index < serviceIds.length; index += 1) {
    const service = await Service.collection.findOne({ _id: serviceIds[index] });
    assert.equal(service.name, [
      'Missing Environment',
      'Null Environment',
      'Invalid Environment',
      'Valid Environment',
    ][index]);
  }
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      await Service.collection.findOne({ _id: serviceIds[0] }),
      'environment'
    ),
    false
  );
  assert.equal(
    (await Service.collection.findOne({ _id: serviceIds[1] })).environment,
    null
  );
  assert.equal(
    (await Service.collection.findOne({ _id: serviceIds[2] })).environment,
    'qa'
  );
  assert.equal(
    (await Service.collection.findOne({ _id: serviceIds[3] })).environment,
    'production'
  );

  const indexes = await Service.collection.listIndexes().toArray();
  assert.ok(indexes.some((index) => index.name === 'name_1'));
  assert.equal(indexes.some((index) => index.name === Service.ACTIVE_NAME_INDEX), false);
});

test('service migration refuses case-insensitive active-name collisions before index changes', { timeout: 120000 }, async (t) => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    mongoUri: process.env.MONGO_URI,
  };
  const replicaSet = await MongoMemoryReplSet.create();
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = replicaSet.getUri('cloudpulse-service-collisions');
  delete process.env.SEED_DEMO;

  const originalConnect = mongoose.connect;
  let injected = false;
  mongoose.connect = async function (...args) {
    const connection = await originalConnect.apply(this, args);
    if (!injected) {
      injected = true;
      await Service.collection.insertMany([
        { name: 'Shared Name', environment: 'development' },
        { name: ' shared name ', environment: 'staging' },
      ]);
      await Service.collection.createIndex({ name: 1 }, { unique: true });
    }
    return connection;
  };

  t.after(async () => {
    mongoose.connect = originalConnect;
    try {
      await mongoose.disconnect();
    } finally {
      try {
        await replicaSet.stop();
      } finally {
        if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previous.nodeEnv;
        if (previous.mongoUri === undefined) delete process.env.MONGO_URI;
        else process.env.MONGO_URI = previous.mongoUri;
      }
    }
  });

  await assert.rejects(
    connectDB(),
    /active service names collide case-insensitively/
  );
  await originalConnect(process.env.MONGO_URI);
  const indexes = await Service.collection.listIndexes().toArray();
  assert.ok(indexes.some((index) => index.name === 'name_1'));
  assert.equal(indexes.some((index) => index.name === Service.ACTIVE_NAME_INDEX), false);
});
