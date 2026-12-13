const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Activity = require('../models/Activity');
const Incident = require('../models/Incident');
const validateCreateIncident = require('../validators/incidentValidator');
const {
  validateIncidentUpdate,
  validateIncidentAssignment,
  validateIncidentStatus,
  validateIncidentReopen,
} = require('../validators/incidentWorkflowValidators');

const INCIDENT_ACTIONS = [
  'incident_updated',
  'incident_assigned',
  'incident_status_changed',
  'incident_resolved',
  'incident_reopened',
];
const SERVICE_ACTIONS = ['service_created', 'service_updated', 'service_archived'];
const objectId = () => new mongoose.Types.ObjectId().toString();

function runValidator(validator, body) {
  const req = { body };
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

  validator(req, res, () => {
    nextCalled = true;
  });

  return { req, res, nextCalled };
}

async function assertInvalidActivity(activity, field) {
  await assert.rejects(activity.validate(), (error) => {
    assert.ok(error.errors[field], `expected validation error for ${field}`);
    return true;
  });
}

test('new incident activity actions require incident and structured change details', async () => {
  const actor = new mongoose.Types.ObjectId();
  const incident = new mongoose.Types.ObjectId();

  for (const action of INCIDENT_ACTIONS) {
    const activity = new Activity({
      action,
      incident,
      actor,
      message: `Recorded ${action}`,
      details: {
        changes: [{ field: 'status', before: 'open', after: 'investigating' }],
        reason: 'Validated workflow change.',
        resolutionNotes: 'Service restored.',
        rootCause: 'Primary node failure.',
        previousResolution: {
          resolvedAt: new Date(),
          resolutionNotes: 'Earlier resolution.',
          rootCause: 'Earlier cause.',
        },
      },
    });

    await assert.doesNotReject(() => activity.validate(), action);
  }

  for (const action of INCIDENT_ACTIONS) {
    await assertInvalidActivity(new Activity({
      action,
      actor,
      message: `Missing incident reference for ${action}`,
      details: { reason: 'Reason provided.' },
    }), 'incident');
  }

  for (const action of INCIDENT_ACTIONS) {
    await assertInvalidActivity(new Activity({
      action,
      incident,
      actor,
      message: `Missing details for ${action}`,
    }), 'details');
  }

  await assertInvalidActivity(new Activity({
    action: 'incident_updated',
    incident,
    actor,
    message: 'Missing field changes',
    details: {},
  }), 'details');
  await assertInvalidActivity(new Activity({
    action: 'incident_resolved',
    incident,
    actor,
    message: 'Missing resolution notes',
    details: { changes: [{ field: 'status', before: 'monitoring', after: 'resolved' }] },
  }), 'details');
  await assertInvalidActivity(new Activity({
    action: 'incident_reopened',
    incident,
    actor,
    message: 'Missing prior resolution snapshot',
    details: {
      reason: 'Issue recurred.',
      changes: [{ field: 'status', before: 'resolved', after: 'investigating' }],
    },
  }), 'details');
});

test('incident_created and existing service activities remain compatible', async () => {
  const actor = new mongoose.Types.ObjectId();
  const incidentCreated = new Activity({
    action: 'incident_created',
    incident: new mongoose.Types.ObjectId(),
    actor,
    message: 'Incident was created',
  });
  await assert.doesNotReject(() => incidentCreated.validate());

  for (const action of SERVICE_ACTIONS) {
    const serviceActivity = new Activity({
      action,
      service: new mongoose.Types.ObjectId(),
      serviceName: 'Auth Service',
      actor,
      message: `${action} recorded`,
    });
    await assert.doesNotReject(() => serviceActivity.validate(), action);
  }

  for (const action of SERVICE_ACTIONS) {
    await assertInvalidActivity(new Activity({
      action,
      serviceName: 'Auth Service',
      actor,
      message: `Missing service reference for ${action}`,
    }), 'service');
    await assertInvalidActivity(new Activity({
      action,
      service: new mongoose.Types.ObjectId(),
      actor,
      message: `Missing service name for ${action}`,
    }), 'serviceName');
  }
});

test('incident detail validator trims valid partial updates and rejects empty payloads', () => {
  const valid = runValidator(validateIncidentUpdate, {
    title: '  Updated incident title  ',
    rootCause: '  Primary node failure  ',
    service: objectId(),
  });

  assert.equal(valid.nextCalled, true);
  assert.equal(valid.req.body.title, 'Updated incident title');
  assert.equal(valid.req.body.rootCause, 'Primary node failure');

  const empty = runValidator(validateIncidentUpdate, {});
  assert.equal(empty.nextCalled, false);
  assert.equal(empty.res.statusCode, 400);
});

test('incident detail validator rejects unknown and protected fields', () => {
  for (const field of ['reportedBy', 'assignedTo', 'resolvedAt', 'status', 'actor', 'createdAt']) {
    const result = runValidator(validateIncidentUpdate, {
      [field]: field === 'status' ? 'resolved' : objectId(),
    });
    assert.equal(result.nextCalled, false, `${field} must not be editable here`);
    assert.equal(result.res.statusCode, 400);
    assert.ok(result.res.payload.errors.some((error) => error.field === field));
  }

  const unknown = runValidator(validateIncidentUpdate, {
    title: 'A valid title',
    unexpected: true,
  });
  assert.equal(unknown.nextCalled, false);
  assert.ok(unknown.res.payload.errors.some((error) => error.field === 'unexpected'));
});

test('incident detail validator rejects invalid values and ObjectIds', () => {
  for (const body of [
    { title: 'tiny' },
    { description: 'short' },
    { severity: 'urgent' },
    { category: 'other-category' },
    { service: 'not-an-object-id' },
    { rootCause: 123 },
  ]) {
    const result = runValidator(validateIncidentUpdate, body);
    assert.equal(result.nextCalled, false, JSON.stringify(body));
    assert.equal(result.res.statusCode, 400);
  }
});

test('assignment validator accepts assignee IDs or explicit unassignment only', () => {
  const assigned = runValidator(validateIncidentAssignment, { assignedTo: objectId() });
  assert.equal(assigned.nextCalled, true);

  const unassigned = runValidator(validateIncidentAssignment, { unassign: true });
  assert.equal(unassigned.nextCalled, true);
  assert.deepEqual(unassigned.req.body, { unassign: true });

  for (const body of [
    {},
    { assignedTo: 'invalid' },
    { assignedTo: objectId(), unassign: true },
    { unassign: false },
    { unassign: true, extra: 'no' },
  ]) {
    const result = runValidator(validateIncidentAssignment, body);
    assert.equal(result.nextCalled, false, JSON.stringify(body));
    assert.equal(result.res.statusCode, 400);
  }
});

test('status validator accepts supported target requests and requires valid resolution notes', () => {
  for (const status of ['investigating', 'monitoring']) {
    const result = runValidator(validateIncidentStatus, { status });
    assert.equal(result.nextCalled, true, status);
  }

  const resolved = runValidator(validateIncidentStatus, {
    status: 'resolved',
    resolutionNotes: '  Service restored after failover.  ',
    rootCause: '  Primary node failure.  ',
  });
  assert.equal(resolved.nextCalled, true);
  assert.equal(resolved.req.body.resolutionNotes, 'Service restored after failover.');
  assert.equal(resolved.req.body.rootCause, 'Primary node failure.');

  for (const body of [
    { status: 'resolved' },
    { status: 'resolved', resolutionNotes: '' },
    { status: 'resolved', resolutionNotes: '   ' },
    { status: 'resolved', resolutionNotes: 'restored', rootCause: 123 },
    { status: 'pending' },
    { status: 'monitoring', resolutionNotes: 'Not resolving yet.' },
    { status: 'investigating', extra: true },
  ]) {
    const result = runValidator(validateIncidentStatus, body);
    assert.equal(result.nextCalled, false, JSON.stringify(body));
    assert.equal(result.res.statusCode, 400);
  }
});

test('reopen validator requires and trims a nonblank reason', () => {
  const valid = runValidator(validateIncidentReopen, {
    reason: '  The incident recurred after monitoring.  ',
  });
  assert.equal(valid.nextCalled, true);
  assert.equal(valid.req.body.reason, 'The incident recurred after monitoring.');

  for (const body of [{}, { reason: '' }, { reason: '   ' }, { reason: 17 }, { reason: 'why', status: 'open' }]) {
    const result = runValidator(validateIncidentReopen, body);
    assert.equal(result.nextCalled, false, JSON.stringify(body));
    assert.equal(result.res.statusCode, 400);
  }
});

test('incident creation validation retains its existing allowlist and payload shape', () => {
  const service = objectId();
  const valid = runValidator(validateCreateIncident, {
    title: '  Database outage  ',
    description: '  Database requests are failing.  ',
    severity: 'high',
    category: 'database',
    service,
  });
  assert.equal(valid.nextCalled, true);
  assert.deepEqual(valid.req.body, {
    title: 'Database outage',
    description: 'Database requests are failing.',
    severity: 'high',
    category: 'database',
    service,
  });

  const protectedPayload = runValidator(validateCreateIncident, {
    title: 'Database outage',
    description: 'Database requests are failing.',
    severity: 'high',
    category: 'database',
    service,
    reportedBy: objectId(),
    status: 'resolved',
    resolvedAt: new Date().toISOString(),
    resolutionNotes: 'Resolved.',
  });
  assert.equal(protectedPayload.nextCalled, false);
  assert.equal(protectedPayload.res.statusCode, 400);
});

test('workflow status validator accepts known statuses for controller transition checks', () => {
  assert.deepEqual(Incident.STATUSES, [
    'open',
    'investigating',
    'monitoring',
    'resolved',
    'closed',
  ]);
  assert.equal(runValidator(validateIncidentStatus, { status: 'open' }).nextCalled, true);
  assert.equal(runValidator(validateIncidentStatus, { status: 'closed' }).nextCalled, true);
  assert.equal(runValidator(validateIncidentStatus, { status: 'pending' }).nextCalled, false);
});
