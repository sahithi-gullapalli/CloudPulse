const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const connectDB = require('../config/db');
const Incident = require('../models/Incident');
const validateCreateIncident = require('../validators/incidentValidator');

const validIncident = {
  title: 'Database availability issue',
  description: 'Database requests are timing out for several users.',
  severity: 'high',
  category: 'database',
  service: new mongoose.Types.ObjectId(),
  reportedBy: new mongoose.Types.ObjectId(),
};

test('incident model accepts every supported status, including legacy closed', async () => {
  assert.deepEqual(Incident.STATUSES, [
    'open',
    'investigating',
    'monitoring',
    'resolved',
    'closed',
  ]);

  for (const status of Incident.STATUSES) {
    const incident = new Incident({
      ...validIncident,
      status,
      ...(status === 'resolved' ? { resolutionNotes: 'Service restored.' } : {}),
    });
    await assert.doesNotReject(() => incident.validate(), undefined, status);
  }
});

test('legacy closed and resolved incidents without resolution notes remain valid', async () => {
  for (const status of ['closed', 'resolved']) {
    const legacyIncident = Incident.hydrate({
      _id: new mongoose.Types.ObjectId(),
      ...validIncident,
      status,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await assert.doesNotReject(() => legacyIncident.validate(), undefined, status);
    assert.equal(legacyIncident.status, status);
    legacyIncident.title = 'Updated legacy incident';
    await assert.doesNotReject(() => legacyIncident.validate(), undefined, status);
  }
});

test('resolution fields are trimmed, retained, and validated', async () => {
  const resolvedAt = new Date('2026-12-13T10:00:00.000Z');
  const incident = new Incident({
    ...validIncident,
    status: 'resolved',
    resolvedAt,
    resolutionNotes: '  Database failover completed.  ',
    rootCause: '  Primary database node failure.  ',
  });

  await incident.validate();

  const stored = incident.toObject();
  assert.equal(stored.resolvedAt.getTime(), resolvedAt.getTime());
  assert.equal(stored.resolutionNotes, 'Database failover completed.');
  assert.equal(stored.rootCause, 'Primary database node failure.');

  incident.resolutionNotes = '   ';
  await assert.rejects(incident.validate(), (error) => {
    assert.ok(error.errors.resolutionNotes);
    return true;
  });
});

test('model rejects unsupported statuses and malformed resolution metadata', async () => {
  const unsupportedStatus = new Incident({ ...validIncident, status: 'pending' });
  await assert.rejects(unsupportedStatus.validate(), (error) => {
    assert.ok(error.errors.status);
    return true;
  });

  const invalidDate = new Incident({
    ...validIncident,
    resolvedAt: 'not-a-date',
  });
  await assert.rejects(invalidDate.validate(), (error) => {
    assert.ok(error.errors.resolvedAt);
    return true;
  });

  const oversizedRootCause = new Incident({
    ...validIncident,
    rootCause: 'x'.repeat(5001),
  });
  await assert.rejects(oversizedRootCause.validate(), (error) => {
    assert.ok(error.errors.rootCause);
    return true;
  });

  const oversizedResolutionNotes = new Incident({
    ...validIncident,
    status: 'resolved',
    resolutionNotes: 'x'.repeat(5001),
  });
  await assert.rejects(oversizedResolutionNotes.validate(), (error) => {
    assert.ok(error.errors.resolutionNotes);
    return true;
  });
});

test('submitting a resolution requires nonblank notes', async () => {
  const incident = new Incident({ ...validIncident, status: 'open' });
  incident.status = 'resolved';

  await assert.rejects(incident.validate(), (error) => {
    assert.ok(error.errors.resolutionNotes);
    return true;
  });
});

test('resolution fields persist in the isolated database', { timeout: 120000 }, async (t) => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousMongoUri = process.env.MONGO_URI;
  process.env.NODE_ENV = 'test';
  delete process.env.MONGO_URI;

  let database;
  try {
    database = await connectDB();
  } catch (error) {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousMongoUri === undefined) delete process.env.MONGO_URI;
    else process.env.MONGO_URI = previousMongoUri;
    throw error;
  }

  t.after(async () => {
    try {
      await database.close();
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
      if (previousMongoUri === undefined) delete process.env.MONGO_URI;
      else process.env.MONGO_URI = previousMongoUri;
    }
  });

  const resolvedAt = new Date('2026-12-13T10:00:00.000Z');
  const created = await Incident.create({
    ...validIncident,
    status: 'resolved',
    resolvedAt,
    resolutionNotes: 'Database failover completed.',
    rootCause: 'Primary database node failure.',
  });
  const stored = await Incident.findById(created._id);

  assert.ok(stored);
  assert.equal(stored.resolvedAt.getTime(), resolvedAt.getTime());
  assert.equal(stored.resolutionNotes, 'Database failover completed.');
  assert.equal(stored.rootCause, 'Primary database node failure.');
});

test('incident creation rejects protected and workflow-only fields', () => {
  const baseBody = {
    title: 'Database availability issue',
    description: 'Database requests are timing out for several users.',
    severity: 'high',
    category: 'database',
    service: new mongoose.Types.ObjectId().toString(),
  };
  const protectedFields = {
    reportedBy: new mongoose.Types.ObjectId().toString(),
    resolvedAt: new Date().toISOString(),
    status: 'resolved',
    resolutionNotes: 'Service restored.',
    rootCause: 'Primary database node failure.',
  };

  for (const [field, value] of Object.entries(protectedFields)) {
    const req = { body: { ...baseBody, [field]: value } };
    const res = {
      statusCode: undefined,
      payload: undefined,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.payload = payload;
        return this;
      },
    };
    let nextCalled = false;

    validateCreateIncident(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false, `${field} must not be accepted`);
    assert.equal(res.statusCode, 400);
    assert.ok(res.payload.errors.some((error) => error.field === field));
  }
});
