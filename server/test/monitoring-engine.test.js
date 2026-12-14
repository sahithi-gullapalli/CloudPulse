const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

const connectDB = require('../config/db');
const Activity = require('../models/Activity');
const Alert = require('../models/Alert');
const Incident = require('../models/Incident');
const MonitoringCheck = require('../models/MonitoringCheck');
const MonitoringConfig = require('../models/MonitoringConfig');
const MonitoringEpisode = require('../models/MonitoringEpisode');
const Service = require('../models/Service');
const User = require('../models/User');
const { createMonitoringEngine, evaluateThresholds } = require('../services/monitoringEngine');
const { generateMetrics } = require('../services/monitoringMetricGenerator');
const { createApp } = require('../server');

const healthyMetrics = {
  cpuPercent: 30,
  memoryPercent: 50,
  storagePercent: 50,
  latencyMs: 100,
  networkInBytesPerSecond: 1000,
  networkOutBytesPerSecond: 1000,
  databaseConnections: 10,
  databaseQueryLatencyMs: 50,
};
const breachMetrics = { ...healthyMetrics, cpuPercent: 96 };

async function listen(app) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, () => resolve(server));
    server.once('error', reject);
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

test('monitoring thresholds evaluate every supported simulated metric', () => {
  const result = evaluateThresholds(
    { ...healthyMetrics, databaseQueryLatencyMs: 1100 },
    MonitoringConfig.DEFAULT_THRESHOLDS
  );
  assert.equal(result.healthResult, 'down');
  assert.equal(result.evaluations.length, 16);
  assert.deepEqual(result.breaches.map((breach) => breach.metricName), ['databaseQueryLatencyMs']);

  const metrics = generateMetrics(() => 0.5);
  assert.deepEqual(Object.keys(metrics), MonitoringCheck.METRIC_NAMES);
  for (const [metricName, value] of Object.entries(metrics)) {
    assert.equal(MonitoringCheck.validMetricValue(metricName, value), true);
  }
});

test('monitoring APIs enforce roles and engine atomically deduplicates incidents and recovers alerts', {
  timeout: 120000,
}, async (t) => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    jwtSecret: process.env.JWT_SECRET,
    mongoUri: process.env.MONGO_URI,
  };
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'cloudpulse-monitoring-test-secret-at-least-32-characters';
  delete process.env.MONGO_URI;

  const database = await connectDB();
  let httpServer;
  t.after(async () => {
    try {
      if (httpServer && httpServer.listening) {
        await new Promise((resolve, reject) => {
          httpServer.close((err) => err ? reject(err) : resolve());
        });
      }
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

  const passwordHash = await bcrypt.hash('monitoring-test-password', 10);
  const engineer = await User.create({
    name: 'Monitoring Engineer',
    email: 'monitoring-engineer@example.test',
    passwordHash,
    role: 'engineer',
  });
  const viewer = await User.create({
    name: 'Monitoring Viewer',
    email: 'monitoring-viewer@example.test',
    passwordHash,
    role: 'viewer',
  });
  const service = await Service.create({
    name: 'Monitoring API Test',
    description: 'Service used by monitoring integration tests',
    provider: 'other',
    environment: 'development',
  });
  const actor = await User.findOne({ email: connectDB.SYSTEM_ACTOR_EMAIL }).select('+isSystem');
  assert.ok(actor && actor.isSystem);

  httpServer = await listen(createApp());
  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  const login = async (email, password) => {
    const result = await send(baseUrl, 'POST', '/api/auth/login', null, { email, password });
    assert.equal(result.status, 200);
    return result.json.data.token;
  };
  const adminToken = await login('admin@cloudpulse.dev', 'password123');
  const engineerToken = await login(engineer.email, 'monitoring-test-password');
  const viewerToken = await login(viewer.email, 'monitoring-test-password');

  const configPath = `/api/monitoring/services/${service.id}/config`;
  assert.equal((await send(baseUrl, 'GET', '/api/analytics', null)).status, 401);
  const unauthenticated = await send(baseUrl, 'GET', configPath, null);
  assert.equal(unauthenticated.status, 401);
  assert.equal((await send(
    baseUrl,
    'GET',
    '/api/monitoring/services/not-an-object-id/checks',
    viewerToken
  )).status, 400);
  const initialConfig = await send(baseUrl, 'GET', configPath, viewerToken);
  assert.equal(initialConfig.status, 200);
  assert.equal(initialConfig.json.data.enabled, false);

  for (const token of [engineerToken, viewerToken]) {
    assert.equal((await send(baseUrl, 'PUT', configPath, token, { enabled: true })).status, 403);
  }
  const invalidConfig = await send(baseUrl, 'PUT', configPath, adminToken, {
    enabled: true,
    unexpected: true,
  });
  assert.equal(invalidConfig.status, 400);

  const configured = await send(baseUrl, 'PUT', configPath, adminToken, {
    enabled: true,
    thresholds: { cpuPercent: { degraded: 70, down: 90 } },
  });
  assert.equal(configured.status, 200);
  assert.equal(configured.json.data.enabled, true);
  assert.equal(configured.json.data.thresholds.cpuPercent.degraded, 70);
  assert.deepEqual(MonitoringConfig.DEFAULT_THRESHOLDS, {
    cpuPercent: { degraded: 75, down: 90 },
    memoryPercent: { degraded: 80, down: 95 },
    storagePercent: { degraded: 85, down: 95 },
    latencyMs: { degraded: 500, down: 1500 },
    networkInBytesPerSecond: { degraded: 10000000, down: 25000000 },
    networkOutBytesPerSecond: { degraded: 10000000, down: 25000000 },
    databaseConnections: { degraded: 80, down: 100 },
    databaseQueryLatencyMs: { degraded: 300, down: 1000 },
  });

  let repeatedBreachMetrics = breachMetrics;
  const engine = createMonitoringEngine({
    generateMetrics: () => repeatedBreachMetrics,
  });
  const first = await engine.evaluateService(service._id, {
    timestamp: new Date('2026-03-01T10:00:00.000Z'),
  });
  assert.equal(first.check.source, 'simulated');
  assert.equal(first.check.healthResult, 'down');
  assert.equal(first.episode.state, 'active');
  assert.equal(first.healthStatus, 'down');

  const initialAlert = await Alert.findOne({ service: service._id, resolvedAt: { $exists: false } });
  assert.ok(initialAlert);
  assert.equal(initialAlert.severity, 'critical');
  const originalCheckId = String(initialAlert.monitoringCheck);
  const incidentId = String(first.episode.incident);
  repeatedBreachMetrics = { ...breachMetrics, cpuPercent: 98 };
  const second = await engine.evaluateService(service._id);
  assert.equal(String(second.episode._id), String(first.episode._id));
  assert.equal(
    await Incident.countDocuments({ service: service._id, title: 'Monitoring API Test monitoring alert' }),
    1
  );
  assert.equal(
    await Alert.countDocuments({ service: service._id, metricName: 'cpuPercent', resolvedAt: { $exists: false } }),
    1
  );
  const refreshedAlert = await Alert.findById(initialAlert._id);
  assert.equal(String(refreshedAlert.monitoringCheck), originalCheckId);
  assert.equal(refreshedAlert.observedValue, 98);

  const episode = await MonitoringEpisode.findById(first.episode._id);
  const incident = await Incident.findById(incidentId);
  incident.assignedTo = engineer._id;
  await incident.save();
  const acknowledge = await send(
    baseUrl,
    'PATCH',
    `/api/monitoring/alerts/${initialAlert.id}/acknowledge`,
    engineerToken
  );
  assert.equal(acknowledge.status, 200);
  assert.equal(acknowledge.json.data.status, 'acknowledged');
  assert.equal((await send(
    baseUrl,
    'PATCH',
    `/api/monitoring/alerts/${initialAlert.id}/acknowledge`,
    viewerToken
  )).status, 403);

  const systemToken = jwt.sign({ id: actor.id }, process.env.JWT_SECRET, { expiresIn: '1h' });
  assert.equal((await send(baseUrl, 'GET', configPath, systemToken)).status, 401);
  assert.equal((await send(baseUrl, 'POST', '/api/auth/login', null, {
    email: actor.email,
    password: 'anything',
  })).status, 401);

  const checkList = await send(
    baseUrl,
    'GET',
    `/api/monitoring/services/${service.id}/checks`,
    viewerToken
  );
  const alertList = await send(
    baseUrl,
    'GET',
    `/api/monitoring/services/${service.id}/alerts`,
    viewerToken
  );
  const episodeList = await send(
    baseUrl,
    'GET',
    `/api/monitoring/services/${service.id}/episodes`,
    viewerToken
  );
  assert.equal(checkList.status, 200);
  assert.equal(alertList.status, 200);
  assert.equal(episodeList.status, 200);
  assert.ok(alertList.json.data.every((alert) => alert.source === 'simulated'));
  const analytics = await send(baseUrl, 'GET', '/api/analytics', viewerToken);
  assert.equal(analytics.status, 200);
  assert.equal(analytics.json.success, true);
  assert.ok(analytics.json.data.incidents.byStatus.some(
    (row) => row._id === 'open' && row.count >= 1
  ));
  assert.ok(analytics.json.data.services.byHealth.some(
    (row) => row._id === 'down' && row.count >= 1
  ));
  assert.ok(
    analytics.json.data.monitoringTrend.reduce((sum, point) => sum + point.checks, 0) >= 1
  );

  const healthyEngine = createMonitoringEngine({ generateMetrics: () => healthyMetrics });
  const firstHealthy = await healthyEngine.evaluateService(service._id);
  assert.equal(firstHealthy.healthStatus, 'down');
  assert.equal((await MonitoringEpisode.findById(episode._id)).healthyCheckCount, 1);
  assert.equal((await Alert.findById(initialAlert._id)).status, 'acknowledged');
  assert.equal((await Incident.findById(incidentId)).status, 'open');

  await healthyEngine.evaluateService(service._id);
  const recoveredEpisode = await MonitoringEpisode.findById(episode._id);
  assert.equal(recoveredEpisode.state, 'recovered');
  assert.equal(recoveredEpisode.healthyCheckCount, 2);
  assert.equal((await Service.findById(service._id)).healthStatus, 'operational');
  assert.equal((await Alert.findById(initialAlert._id)).status, 'resolved');
  assert.equal((await Incident.findById(incidentId)).status, 'open');

  const concurrentService = await Service.create({
    name: 'Monitoring Concurrency Test',
    provider: 'other',
    environment: 'development',
  });
  await MonitoringConfig.create({ service: concurrentService._id, enabled: true });
  const concurrentEngine = createMonitoringEngine({
    generateMetrics: () => ({ ...healthyMetrics, cpuPercent: 80 }),
  });
  await Promise.all([
    concurrentEngine.evaluateService(concurrentService._id),
    concurrentEngine.evaluateService(concurrentService._id),
  ]);
  assert.equal(
    await MonitoringEpisode.countDocuments({ service: concurrentService._id, state: 'active' }),
    1
  );
  assert.equal(
    await Incident.countDocuments({
      service: concurrentService._id,
      title: 'Monitoring Concurrency Test monitoring alert',
    }),
    1
  );
  assert.equal(
    await Activity.countDocuments({
      action: 'incident_created',
      incident: {
        $in: await Incident.find({
          service: concurrentService._id,
          title: 'Monitoring Concurrency Test monitoring alert',
        }).distinct('_id'),
      },
    }),
    1
  );
  assert.equal(
    await Alert.countDocuments({
      service: concurrentService._id,
      metricName: 'cpuPercent',
      resolvedAt: { $exists: false },
    }),
    1
  );
  assert.equal(
    (await Alert.findOne({ service: concurrentService._id })).severity,
    'high'
  );

  const beforeFailedSampleCount = await MonitoringCheck.countDocuments({ service: service._id });
  const rollbackService = await Service.create({
    name: 'Monitoring Rollback Test',
    provider: 'other',
    environment: 'development',
  });
  await MonitoringConfig.create({ service: rollbackService._id, enabled: true });
  const originalActivityCreate = Activity.create;
  Activity.create = async () => {
    throw new Error('forced activity write failure');
  };
  try {
    await assert.rejects(
      createMonitoringEngine({ generateMetrics: () => breachMetrics })
        .evaluateService(rollbackService._id),
      /forced activity write failure/
    );
  } finally {
    Activity.create = originalActivityCreate;
  }
  assert.equal(await MonitoringCheck.countDocuments({ service: rollbackService._id }), 0);
  assert.equal(await Incident.countDocuments({ service: rollbackService._id }), 0);
  assert.equal(await MonitoringEpisode.countDocuments({ service: rollbackService._id }), 0);
  assert.equal(await Alert.countDocuments({ service: rollbackService._id }), 0);
  assert.equal(await MonitoringCheck.countDocuments({ service: service._id }), beforeFailedSampleCount);

  const paused = await send(baseUrl, 'PUT', configPath, adminToken, { enabled: false });
  assert.equal(paused.status, 200);
  await Service.updateOne({ _id: service._id }, { $set: { healthStatus: 'degraded' } });
  const skipped = await healthyEngine.evaluateService(service._id);
  assert.equal(skipped.skipped, true);
  assert.equal((await Service.findById(service._id)).healthStatus, 'degraded');
});

test('monitoring scheduler does not overlap and waits for active work on shutdown', async () => {
  const { createMonitoringScheduler } = require('../services/monitoringScheduler');
  let release;
  let calls = 0;
  let active = 0;
  let maximumActive = 0;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const scheduler = createMonitoringScheduler({
    intervalMs: 5,
    engine: {
      async evaluateEnabledServices() {
        calls += 1;
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        await gate;
        active -= 1;
      },
    },
    logger: { error() {} },
  });

  scheduler.start();
  await new Promise((resolve) => setTimeout(resolve, 15));
  const stopped = scheduler.stop();
  let stopResolved = false;
  stopped.then(() => {
    stopResolved = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(stopResolved, false);
  release();
  await stopped;
  assert.equal(calls, 1);
  assert.equal(maximumActive, 1);
  assert.equal(active, 0);
});
