const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const connectDB = require('../config/db');
const Alert = require('../models/Alert');
const MonitoringCheck = require('../models/MonitoringCheck');
const MonitoringConfig = require('../models/MonitoringConfig');
const MonitoringEpisode = require('../models/MonitoringEpisode');
const Service = require('../models/Service');

const objectId = () => new mongoose.Types.ObjectId();
const validMetrics = {
  cpuPercent: 42.5,
  memoryPercent: 61,
  storagePercent: 74,
  latencyMs: 125,
  networkInBytesPerSecond: 2048,
  networkOutBytesPerSecond: 1024,
  databaseConnections: 12,
  databaseQueryLatencyMs: 18,
};
const validEvaluation = {
  metricName: 'cpuPercent',
  level: 'degraded',
  observedValue: 42.5,
  threshold: 80,
  comparator: 'gte',
  breached: false,
};

function validCheck(overrides = {}) {
  return new MonitoringCheck({
    service: objectId(),
    metrics: validMetrics,
    healthResult: 'operational',
    thresholdEvaluations: [validEvaluation],
    ...overrides,
  });
}

function validAlert(overrides = {}) {
  return new Alert({
    service: objectId(),
    monitoringCheck: objectId(),
    metricName: 'cpuPercent',
    observedValue: 92,
    configuredThreshold: 80,
    severity: 'high',
    ...overrides,
  });
}

async function assertInvalidPath(document, path) {
  await assert.rejects(document.validate(), (error) => {
    assert.ok(error.errors[path], `Expected validation error for ${path}`);
    return true;
  });
}

test('MonitoringCheck validates required simulated metrics and evaluation snapshots', async () => {
  const timestamp = new Date('2026-12-13T10:00:00.000Z');
  const check = validCheck({ timestamp });

  await check.validate();
  assert.equal(check.source, 'simulated');
  assert.equal(check.timestamp.getTime(), timestamp.getTime());
  assert.equal(check.healthResult, 'operational');
  assert.equal(check.metrics.networkInBytesPerSecond, 2048);

  await assertInvalidPath(new MonitoringCheck(), 'service');
  await assertInvalidPath(new MonitoringCheck(), 'metrics');
  await assertInvalidPath(validCheck({ source: 'cloud-provider' }), 'source');
  await assertInvalidPath(validCheck({ healthResult: 'healthy' }), 'healthResult');
  await assertInvalidPath(validCheck({ timestamp: 'not-a-date' }), 'timestamp');
  await assertInvalidPath(validCheck({ thresholdEvaluations: [] }), 'thresholdEvaluations');
  const legacyEvaluation = { ...validEvaluation };
  delete legacyEvaluation.level;
  await validCheck({ thresholdEvaluations: [legacyEvaluation] }).validate();
  await assertInvalidPath(
    validCheck({ thresholdEvaluations: [{ ...validEvaluation, comparator: 'equals' }] }),
    'thresholdEvaluations.0.comparator'
  );
  await assertInvalidPath(
    validCheck({ thresholdEvaluations: [{ ...validEvaluation, metricName: 'uptime' }] }),
    'thresholdEvaluations.0.metricName'
  );
  await assertInvalidPath(
    validCheck({
      thresholdEvaluations: [{ ...validEvaluation, observedValue: 101 }],
    }),
    'thresholdEvaluations.0.observedValue'
  );
  await assertInvalidPath(
    validCheck({
      thresholdEvaluations: [{ ...validEvaluation, metricName: 'databaseConnections', threshold: 1.5 }],
    }),
    'thresholdEvaluations.0.threshold'
  );
});

test('MonitoringCheck enforces metric ranges and numeric integrity', async () => {
  const invalidMetrics = [
    ['cpuPercent', -1],
    ['memoryPercent', 100.1],
    ['storagePercent', Infinity],
    ['latencyMs', -1],
    ['networkInBytesPerSecond', Infinity],
    ['networkOutBytesPerSecond', -0.1],
    ['databaseConnections', -1],
    ['databaseConnections', 1.5],
    ['databaseQueryLatencyMs', -1],
  ];

  for (const [metric, value] of invalidMetrics) {
    await assertInvalidPath(
      validCheck({ metrics: { ...validMetrics, [metric]: value } }),
      `metrics.${metric}`
    );
  }
});

test('MonitoringCheck and Alert require correctly shaped references', async () => {
  await assertInvalidPath(validCheck({ service: 'not-an-object-id' }), 'service');
  await assertInvalidPath(
    validAlert({ service: 'not-an-object-id' }),
    'service'
  );
  await assertInvalidPath(
    validAlert({ monitoringCheck: 'not-an-object-id' }),
    'monitoringCheck'
  );
  await assertInvalidPath(
    validAlert({ incident: 'not-an-object-id' }),
    'incident'
  );
});

test('Alert validates simulated source, metric, severity, and nonnegative values', async () => {
  const alert = validAlert();
  await alert.validate();
  assert.equal(alert.source, 'simulated');
  assert.equal(alert.status, 'active');

  await assertInvalidPath(validAlert({ source: 'real-telemetry' }), 'source');
  await assertInvalidPath(validAlert({ metricName: 'uptime' }), 'metricName');
  await assertInvalidPath(validAlert({ severity: 'urgent' }), 'severity');
  await assertInvalidPath(validAlert({ status: 'pending' }), 'status');
  await assertInvalidPath(validAlert({ observedValue: -1 }), 'observedValue');
  await assertInvalidPath(validAlert({ configuredThreshold: Infinity }), 'configuredThreshold');
  await assertInvalidPath(validAlert({ observedValue: 101 }), 'observedValue');
  await assertInvalidPath(validAlert({ configuredThreshold: 101 }), 'configuredThreshold');
  await assertInvalidPath(
    validAlert({
      metricName: 'databaseConnections',
      observedValue: 1.5,
      configuredThreshold: 3,
    }),
    'observedValue'
  );
});

test('Alert enforces status-specific acknowledgement and resolution timestamps', async () => {
  await validAlert().validate();
  await validAlert({
    status: 'acknowledged',
    acknowledgedAt: new Date(),
  }).validate();
  await validAlert({
    status: 'resolved',
    resolvedAt: new Date(),
  }).validate();
  await validAlert({
    status: 'resolved',
    acknowledgedAt: new Date(),
    resolvedAt: new Date(),
  }).validate();

  const invalidStates = [
    [validAlert({ acknowledgedAt: new Date() }), 'acknowledgedAt'],
    [validAlert({ resolvedAt: new Date() }), 'resolvedAt'],
    [validAlert({ resolvedAt: null }), 'resolvedAt'],
    [validAlert({ status: 'acknowledged' }), 'acknowledgedAt'],
    [validAlert({ status: 'acknowledged', acknowledgedAt: new Date(), resolvedAt: new Date() }), 'resolvedAt'],
    [validAlert({ status: 'acknowledged', acknowledgedAt: new Date(), resolvedAt: null }), 'resolvedAt'],
    [validAlert({ status: 'resolved' }), 'resolvedAt'],
    [validAlert({ status: 'resolved', resolvedAt: null }), 'resolvedAt'],
    [validAlert({ status: 'resolved', acknowledgedAt: null, resolvedAt: new Date() }), 'acknowledgedAt'],
  ];

  for (const [alert, path] of invalidStates) await assertInvalidPath(alert, path);
});

test('monitoring schemas declare service-time and unresolved alert uniqueness indexes', () => {
  const checkIndex = MonitoringCheck.schema.indexes().find(
    ([fields]) => fields.service === 1 && fields.timestamp === -1
  );
  assert.ok(checkIndex);
  assert.equal(checkIndex[1].name, 'monitoring_check_service_timestamp');

  const alertIndexes = Alert.schema.indexes();
  assert.ok(alertIndexes.some(
    ([fields, options]) =>
      fields.service === 1 &&
      fields.createdAt === -1 &&
      options.name === 'alert_service_created_at'
  ));
  const uniqueIndex = alertIndexes.find(
    ([fields, options]) =>
      fields.service === 1 &&
      fields.metricName === 1 &&
      options.unique === true
  );
  assert.ok(uniqueIndex);
  assert.deepEqual(uniqueIndex[1].partialFilterExpression, {
    resolvedAt: null,
  });

  assert.ok(MonitoringConfig.schema.indexes().some(
    ([fields, options]) =>
      fields.service === 1 &&
      options.unique === true &&
      options.name === 'monitoring_config_service_unique'
  ));
  assert.ok(MonitoringEpisode.schema.indexes().some(
    ([fields, options]) =>
      fields.service === 1 &&
      options.unique === true &&
      options.name === 'one_active_monitoring_episode_per_service' &&
      options.partialFilterExpression.state === 'active'
  ));
});

test('MonitoringConfig and MonitoringEpisode validate thresholds and recovery state', async () => {
  const service = objectId();
  const config = new MonitoringConfig({ service });
  await config.validate();
  assert.equal(config.enabled, false);
  assert.equal(config.thresholds.cpuPercent.down, 90);

  await assertInvalidPath(
    new MonitoringConfig({
      service,
      thresholds: {
        ...MonitoringConfig.DEFAULT_THRESHOLDS,
        cpuPercent: { degraded: 95, down: 90 },
      },
    }),
    'thresholds.cpuPercent.down'
  );
  await assertInvalidPath(
    new MonitoringConfig({
      service,
      thresholds: {
        ...MonitoringConfig.DEFAULT_THRESHOLDS,
        databaseConnections: { degraded: 2.5, down: 10 },
      },
    }),
    'thresholds.databaseConnections.degraded'
  );

  await new MonitoringEpisode({
    service,
    incident: objectId(),
    lastCheckAt: new Date(),
  }).validate();
  await assertInvalidPath(
    new MonitoringEpisode({
      service,
      incident: objectId(),
      state: 'recovered',
      lastCheckAt: new Date(),
    }),
    'recoveredAt'
  );
});

test('database index prevents duplicate unresolved alerts and preserves original check reference', {
  timeout: 120000,
}, async (t) => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    mongoUri: process.env.MONGO_URI,
  };
  process.env.NODE_ENV = 'test';
  delete process.env.MONGO_URI;

  let database;
  try {
    database = await connectDB();
  } catch (error) {
    if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.nodeEnv;
    if (previous.mongoUri === undefined) delete process.env.MONGO_URI;
    else process.env.MONGO_URI = previous.mongoUri;
    throw error;
  }

  t.after(async () => {
    try {
      await database.close();
    } finally {
      if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous.nodeEnv;
      if (previous.mongoUri === undefined) delete process.env.MONGO_URI;
      else process.env.MONGO_URI = previous.mongoUri;
    }
  });

  const service = await Service.findOne({ isActive: true });
  const firstCheck = await MonitoringCheck.create({
    service: service._id,
    metrics: validMetrics,
    healthResult: 'degraded',
    thresholdEvaluations: [{
      ...validEvaluation,
      observedValue: 92,
      breached: true,
    }],
  });
  const secondCheck = await MonitoringCheck.create({
    service: service._id,
    metrics: validMetrics,
    healthResult: 'degraded',
    thresholdEvaluations: [{
      ...validEvaluation,
      observedValue: 93,
      breached: true,
    }],
  });

  const originalAlert = await Alert.create({
    service: service._id,
    monitoringCheck: firstCheck._id,
    metricName: 'cpuPercent',
    observedValue: 92,
    configuredThreshold: 80,
    severity: 'high',
  });
  const persistedAlert = await Alert.collection.findOne({ _id: originalAlert._id });
  assert.equal(Object.hasOwn(persistedAlert, 'resolvedAt'), false);

  originalAlert.status = 'acknowledged';
  originalAlert.acknowledgedAt = new Date();
  await originalAlert.save();

  await assert.rejects(
    Alert.create({
      service: service._id,
      monitoringCheck: secondCheck._id,
      metricName: 'cpuPercent',
      observedValue: 93,
      configuredThreshold: 80,
      severity: 'high',
    }),
    (error) => error.code === 11000
  );

  const retainedAlert = await Alert.findById(originalAlert._id);
  assert.equal(String(retainedAlert.monitoringCheck), String(firstCheck._id));

  originalAlert.status = 'resolved';
  originalAlert.resolvedAt = new Date();
  await originalAlert.save();

  const nextAlert = await Alert.create({
    service: service._id,
    monitoringCheck: secondCheck._id,
    metricName: 'cpuPercent',
    observedValue: 93,
    configuredThreshold: 80,
    severity: 'high',
  });
  assert.equal(String(nextAlert.monitoringCheck), String(secondCheck._id));
});
