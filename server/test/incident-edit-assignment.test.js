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

test('incident editing and assignment enforce ownership, transactions, and version conflicts', {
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

  const password = 'incident-mutation-test-password';
  const passwordHash = await bcrypt.hash(password, 10);
  const engineer = await User.create({
    name: 'Mutation Engineer',
    email: 'mutation-engineer@example.test',
    passwordHash,
    role: 'engineer',
  });
  const otherEngineer = await User.create({
    name: 'Other Mutation Engineer',
    email: 'other-mutation-engineer@example.test',
    passwordHash,
    role: 'engineer',
  });
  const viewer = await User.create({
    name: 'Mutation Viewer',
    email: 'mutation-viewer@example.test',
    passwordHash,
    role: 'viewer',
  });
  const admin = await User.findOne({ email: 'admin@cloudpulse.dev' });
  const activeService = await Service.findOne({ isActive: true }).sort('name');
  const archivedService = await Service.create({
    name: 'Archived Incident Service',
    description: 'Used to verify archived service validation',
    provider: 'aws',
    environment: 'staging',
    isActive: false,
  });

  const createIncident = async (title, assignedTo = null, status = 'open') => Incident.create({
    title,
    description: 'Incident mutation integration test data.',
    severity: 'medium',
    category: 'availability',
    service: activeService._id,
    reportedBy: admin._id,
    assignedTo,
    status,
  });
  const assignedIncident = await createIncident('Assigned incident', engineer._id);
  const unassignedIncident = await createIncident('Unassigned incident');
  const otherAssignedIncident = await createIncident('Other assigned incident', otherEngineer._id);
  const closedIncident = await createIncident('Legacy closed incident', engineer._id, 'closed');
  const rollbackIncident = await createIncident('Rollback incident', engineer._id);
  const concurrentIncident = await createIncident('Concurrent incident', engineer._id);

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
  const editPath = (incident) => `/api/incidents/${incident.id}`;
  const assignmentPath = (incident) => `${editPath(incident)}/assignment`;
  const getActivities = (incident) =>
    Activity.find({ incident: incident._id, action: 'incident_updated' }).lean();
  const getAssignments = (incident) =>
    Activity.find({ incident: incident._id, action: 'incident_assigned' }).lean();

  await t.test('admins can edit any incident and engineers only their assigned incidents', async () => {
    const adminEdit = await send(baseUrl, 'PATCH', editPath(unassignedIncident), adminToken, {
      title: 'Updated by administrator',
    });
    assert.equal(adminEdit.status, 200);
    assert.equal(adminEdit.json.data.title, 'Updated by administrator');

    const engineerEdit = await send(baseUrl, 'PATCH', editPath(assignedIncident), engineerToken, {
      description: 'Engineer updated this assigned incident.',
    });
    assert.equal(engineerEdit.status, 200);
    assert.equal(engineerEdit.json.data.description, 'Engineer updated this assigned incident.');

    for (const [incident, token] of [
      [unassignedIncident, engineerToken],
      [otherAssignedIncident, engineerToken],
    ]) {
      const forbidden = await send(baseUrl, 'PATCH', editPath(incident), token, {
        title: 'Unauthorized engineer edit',
      });
      assert.equal(forbidden.status, 403);
    }

    const viewerEdit = await send(baseUrl, 'PATCH', editPath(assignedIncident), viewerToken, {
      title: 'Viewer edit attempt',
    });
    assert.equal(viewerEdit.status, 403);
  });

  await t.test('edit validator rejects protected and unknown fields', async () => {
    for (const field of [
      'status',
      'reportedBy',
      'assignedTo',
      'resolvedAt',
      'resolutionNotes',
      'createdAt',
      'updatedAt',
    ]) {
      const result = await send(baseUrl, 'PATCH', editPath(assignedIncident), adminToken, {
        [field]: 'forbidden',
      });
      assert.equal(result.status, 400, field);
    }

    const unknown = await send(baseUrl, 'PATCH', editPath(assignedIncident), adminToken, {
      unexpected: 'forbidden',
    });
    assert.equal(unknown.status, 400);
  });

  await t.test('edits reject missing, archived, and legacy closed services/incidents', async () => {
    const missingService = await send(baseUrl, 'PATCH', editPath(assignedIncident), adminToken, {
      service: new mongoose.Types.ObjectId().toString(),
    });
    assert.equal(missingService.status, 404);

    const archived = await send(baseUrl, 'PATCH', editPath(assignedIncident), adminToken, {
      service: archivedService.id,
    });
    assert.equal(archived.status, 409);

    const replacementService = await Service.create({
      name: 'Replacement Incident Service',
      description: 'Active replacement for incident service',
      provider: 'gcp',
      environment: 'production',
    });
    const replaced = await send(baseUrl, 'PATCH', editPath(assignedIncident), adminToken, {
      service: replacementService.id,
    });
    assert.equal(replaced.status, 200);
    assert.equal(replaced.json.data.service, replacementService.id);
    const serviceChange = (await getActivities(assignedIncident)).slice(-1)[0];
    assert.deepEqual(serviceChange.details.changes, [
      { field: 'service', before: activeService.id, after: replacementService.id },
    ]);

    const closedEdit = await send(baseUrl, 'PATCH', editPath(closedIncident), adminToken, {
      title: 'Must remain closed and unchanged',
    });
    assert.equal(closedEdit.status, 409);
    assert.equal((await Incident.findById(closedIncident.id)).title, closedIncident.title);

    const closedAssignment = await send(
      baseUrl,
      'PATCH',
      assignmentPath(closedIncident),
      adminToken,
      { unassign: true }
    );
    assert.equal(closedAssignment.status, 409);
  });

  await t.test('edit activity stores actual before and after values and skips no-op changes', async () => {
    const before = await Incident.findById(assignedIncident.id);
    const changed = await send(baseUrl, 'PATCH', editPath(assignedIncident), engineerToken, {
      title: 'Activity snapshot title',
      rootCause: 'Primary database node failed.',
    });
    assert.equal(changed.status, 200);

    const activities = await getActivities(assignedIncident);
    const event = activities[activities.length - 1];
    assert.equal(event.actor.toString(), engineer.id);
    assert.deepEqual(event.details.changes, [
      { field: 'title', before: before.title, after: 'Activity snapshot title' },
      { field: 'rootCause', before: null, after: 'Primary database node failed.' },
    ]);

    const countBeforeNoop = activities.length;
    const noop = await send(baseUrl, 'PATCH', editPath(assignedIncident), engineerToken, {
      title: 'Activity snapshot title',
    });
    assert.equal(noop.status, 200);
    assert.equal((await getActivities(assignedIncident)).length, countBeforeNoop);
  });

  await t.test('admins assign only admins and engineers, and can unassign', async () => {
    const assigned = await send(
      baseUrl,
      'PATCH',
      assignmentPath(unassignedIncident),
      adminToken,
      { assignedTo: engineer.id }
    );
    assert.equal(assigned.status, 200);
    assert.equal(assigned.json.data.assignedTo, engineer.id);

    const event = (await getAssignments(unassignedIncident))[0];
    assert.deepEqual(event.details.changes, [
      { field: 'assignedTo', before: null, after: engineer.id },
    ]);

    const viewerAssignment = await send(
      baseUrl,
      'PATCH',
      assignmentPath(unassignedIncident),
      adminToken,
      { assignedTo: viewer.id }
    );
    assert.equal(viewerAssignment.status, 403);

    const missingAssignee = await send(
      baseUrl,
      'PATCH',
      assignmentPath(unassignedIncident),
      adminToken,
      { assignedTo: new mongoose.Types.ObjectId().toString() }
    );
    assert.equal(missingAssignee.status, 404);

    const noop = await send(
      baseUrl,
      'PATCH',
      assignmentPath(unassignedIncident),
      adminToken,
      { assignedTo: engineer.id }
    );
    assert.equal(noop.status, 200);
    assert.equal((await getAssignments(unassignedIncident)).length, 1);

    const reassigned = await send(
      baseUrl,
      'PATCH',
      assignmentPath(unassignedIncident),
      adminToken,
      { assignedTo: admin.id }
    );
    assert.equal(reassigned.status, 200);
    const reassignmentEvent = (await getAssignments(unassignedIncident))[1];
    assert.deepEqual(reassignmentEvent.details.changes, [
      { field: 'assignedTo', before: engineer.id, after: admin.id },
    ]);

    const unassigned = await send(
      baseUrl,
      'PATCH',
      assignmentPath(unassignedIncident),
      adminToken,
      { unassign: true }
    );
    assert.equal(unassigned.status, 200);
    const events = await getAssignments(unassignedIncident);
    assert.deepEqual(events[2].details.changes, [
      { field: 'assignedTo', before: admin.id, after: null },
    ]);
  });

  await t.test('engineers can claim only unassigned incidents for themselves', async () => {
    const claimed = await send(
      baseUrl,
      'PATCH',
      assignmentPath(unassignedIncident),
      engineerToken,
      { assignedTo: engineer.id }
    );
    assert.equal(claimed.status, 200);
    assert.equal(claimed.json.data.assignedTo, engineer.id);

    const claimAlreadyAssigned = await send(
      baseUrl,
      'PATCH',
      assignmentPath(unassignedIncident),
      otherEngineerToken,
      { assignedTo: otherEngineer.id }
    );
    assert.equal(claimAlreadyAssigned.status, 403);

    const assignOther = await send(
      baseUrl,
      'PATCH',
      assignmentPath(otherAssignedIncident),
      engineerToken,
      { assignedTo: otherEngineer.id }
    );
    assert.equal(assignOther.status, 403);

    const reassignOwn = await send(
      baseUrl,
      'PATCH',
      assignmentPath(assignedIncident),
      engineerToken,
      { assignedTo: otherEngineer.id }
    );
    assert.equal(reassignOwn.status, 403);

    const unassign = await send(
      baseUrl,
      'PATCH',
      assignmentPath(unassignedIncident),
      engineerToken,
      { unassign: true }
    );
    assert.equal(unassign.status, 403);

    const viewerAttempt = await send(
      baseUrl,
      'PATCH',
      assignmentPath(unassignedIncident),
      viewerToken,
      { assignedTo: engineer.id }
    );
    assert.equal(viewerAttempt.status, 403);
  });

  await t.test('activity failure rolls incident and assignment changes back', async () => {
    const originalCreate = Activity.create;
    const originalConsoleError = console.error;
    Activity.create = function (documents, options) {
      const first = Array.isArray(documents) ? documents[0] : documents;
      if (
        (first.action === 'incident_updated' && String(first.incident) === rollbackIncident.id) ||
        (first.action === 'incident_assigned' && String(first.incident) === otherAssignedIncident.id)
      ) {
        return Promise.reject(new Error('forced incident activity failure'));
      }
      return originalCreate.call(this, documents, options);
    };
    console.error = () => {};

    try {
      const result = await send(baseUrl, 'PATCH', editPath(rollbackIncident), engineerToken, {
        title: 'This update must roll back',
      });
      assert.equal(result.status, 500);
      assert.equal((await Incident.findById(rollbackIncident.id)).title, rollbackIncident.title);
      assert.equal(await Activity.exists({
        action: 'incident_updated',
        incident: rollbackIncident._id,
      }), null);

      const failedAssignment = await send(
        baseUrl,
        'PATCH',
        assignmentPath(otherAssignedIncident),
        adminToken,
        { assignedTo: admin.id }
      );
      assert.equal(failedAssignment.status, 500);
      assert.equal(
        String((await Incident.findById(otherAssignedIncident.id)).assignedTo),
        otherEngineer.id
      );
      assert.equal(await Activity.exists({
        action: 'incident_assigned',
        incident: otherAssignedIncident._id,
      }), null);
    } finally {
      Activity.create = originalCreate;
      console.error = originalConsoleError;
    }
  });

  await t.test('concurrent incident mutations using one version yield a conflict instead of overwrite', async () => {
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
        send(baseUrl, 'PATCH', editPath(concurrentIncident), engineerToken, {
          title: 'Concurrent title A',
        }),
        send(baseUrl, 'PATCH', assignmentPath(concurrentIncident), adminToken, {
          assignedTo: admin.id,
        }),
      ]);
    } finally {
      Incident.findById = originalFindById;
    }

    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
    const persisted = await Incident.findById(concurrentIncident.id);
    const titleChanged = persisted.title === 'Concurrent title A';
    const assignmentChanged = String(persisted.assignedTo) === admin.id;
    assert.notEqual(titleChanged, assignmentChanged);
    assert.equal(
      (await getActivities(concurrentIncident)).length +
      (await getAssignments(concurrentIncident)).length,
      1
    );
  });
});
