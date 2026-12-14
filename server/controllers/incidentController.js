const mongoose = require('mongoose');
const Incident = require('../models/Incident');
const Activity = require('../models/Activity');
const Service = require('../models/Service');
const User = require('../models/User');
const { success, failure } = require('../utils/apiResponse');

const STATUS_TRANSITIONS = {
  open: ['investigating'],
  investigating: ['monitoring'],
  monitoring: ['investigating', 'resolved'],
};

class IncidentActionError extends Error {
  constructor(status, message, errors = []) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

function incidentVersionFilter(id, version) {
  const filter = { _id: id };
  if (version === undefined) {
    filter.$or = [{ __v: { $exists: false } }, { __v: 0 }];
  } else {
    filter.__v = version;
  }
  return filter;
}

function activityValue(field, value) {
  if (value === undefined || value === null || (field === 'rootCause' && value === '')) {
    return null;
  }
  return field === 'service' ? String(value) : value;
}

function sameIncidentValue(field, current, next) {
  if (field === 'service') return String(current) === String(next);
  if (field === 'rootCause') return (current || '') === next;
  return current === next;
}

async function mutateIncident(req, res, next, message, operation) {
  let session;
  try {
    const snapshot = await Incident.findById(req.params.id).select('_id __v').lean();
    if (!snapshot) throw new IncidentActionError(404, 'Incident not found');

    session = await mongoose.startSession();
    let updatedIncident;
    await session.withTransaction(async () => {
      const incident = await Incident.findOne(
        incidentVersionFilter(req.params.id, snapshot.__v)
      ).session(session);
      if (!incident) {
        throw new IncidentActionError(409, 'Incident was changed by another request');
      }
      if (incident.status === 'closed') {
        throw new IncidentActionError(409, 'Legacy closed incidents cannot be changed');
      }

      updatedIncident = await operation(incident, session, snapshot.__v);
    });

    return success(res, 200, message, updatedIncident);
  } catch (err) {
    if (err instanceof IncidentActionError) {
      return failure(res, err.status, err.message, err.errors);
    }
    return next(err);
  } finally {
    if (session) await session.endSession();
  }
}

async function getIncident(req, res, next) {
  try {
    const incident = await Incident.findById(req.params.id)
      .populate('service', 'name description provider environment healthStatus isActive')
      .populate('assignedTo', 'name role')
      .populate('reportedBy', 'name role');

    if (!incident) return failure(res, 404, 'Incident not found');
    return success(res, 200, 'Incident', incident);
  } catch (err) {
    return next(err);
  }
}

async function getIncidentActivities(req, res, next) {
  try {
    const incident = await Incident.exists({ _id: req.params.id });
    if (!incident) return failure(res, 404, 'Incident not found');

    const activities = await Activity.find({
      incident: req.params.id,
      action: { $in: Activity.INCIDENT_ACTIONS },
    })
      .populate('actor', 'name role')
      .sort({ createdAt: 1, _id: 1 });

    return success(res, 200, 'Incident activities', activities);
  } catch (err) {
    return next(err);
  }
}

async function updateIncident(req, res, next) {
  return mutateIncident(
    req,
    res,
    next,
    'Incident updated successfully',
    async (incident, session, expectedVersion) => {
      if (
        req.user.role === 'engineer' &&
        String(incident.assignedTo) !== req.user.id
      ) {
        throw new IncidentActionError(403, 'Engineers can only edit incidents assigned to them');
      }

      const changes = [];
      const set = {};
      const unset = {};
      for (const [field, nextValue] of Object.entries(req.body)) {
        const currentValue = incident[field];
        if (sameIncidentValue(field, currentValue, nextValue)) continue;

        changes.push({
          field,
          before: activityValue(field, currentValue),
          after: activityValue(field, nextValue),
        });
        if (field === 'rootCause' && nextValue === '') {
          unset.rootCause = 1;
        } else {
          set[field] = nextValue;
        }
      }

      let replacementService;
      if (Object.prototype.hasOwnProperty.call(req.body, 'service')) {
        replacementService = await Service.findById(req.body.service)
          .select('isActive')
          .session(session);
        if (!replacementService) {
          throw new IncidentActionError(404, 'Service not found', [
            { field: 'service', message: 'No service exists with this ID' },
          ]);
        }
        if (!replacementService.isActive) {
          throw new IncidentActionError(409, 'Archived services cannot be assigned to incidents', [
            { field: 'service', message: 'Choose an active service' },
          ]);
        }
      }

      if (changes.length === 0) return incident;

      if (replacementService) {
        const activeService = await Service.updateOne(
          { _id: req.body.service, isActive: true },
          { $inc: { incidentReferenceVersion: 1 } },
          { session }
        );
        if (activeService.matchedCount !== 1) {
          throw new IncidentActionError(409, 'Service was archived during the update');
        }
      }

      const update = { $inc: { __v: 1 } };
      if (Object.keys(set).length) update.$set = set;
      if (Object.keys(unset).length) update.$unset = unset;
      const updated = await Incident.findOneAndUpdate(
        incidentVersionFilter(incident._id, expectedVersion),
        update,
        { new: true, runValidators: true, session }
      );
      if (!updated) {
        throw new IncidentActionError(409, 'Incident was changed by another request');
      }

      await Activity.create(
        [{
          action: 'incident_updated',
          incident: updated._id,
          actor: req.user.id,
          message: `Incident "${updated.title}" was updated`,
          details: { changes },
        }],
        { session }
      );
      return updated;
    }
  );
}

async function assignIncident(req, res, next) {
  return mutateIncident(
    req,
    res,
    next,
    'Incident assignment updated successfully',
    async (incident, session, expectedVersion) => {
      let assigneeId = null;
      if (req.user.role === 'engineer') {
        if (
          req.body.unassign === true ||
          String(req.body.assignedTo).toLowerCase() !== req.user.id.toLowerCase()
        ) {
          throw new IncidentActionError(403, 'Engineers can only claim incidents for themselves');
        }
        if (incident.assignedTo && String(incident.assignedTo) !== req.user.id) {
          throw new IncidentActionError(403, 'Engineers cannot reassign incidents');
        }
        assigneeId = req.user.id;
      } else if (req.body.unassign === true) {
        assigneeId = null;
      } else {
        const assignee = await User.findById(req.body.assignedTo)
          .select('role')
          .session(session);
        if (!assignee) throw new IncidentActionError(404, 'Assignee not found');
        if (!['admin', 'engineer'].includes(assignee.role)) {
          throw new IncidentActionError(403, 'Incidents can only be assigned to admins or engineers');
        }
        assigneeId = assignee._id;
      }

      const before = incident.assignedTo ? String(incident.assignedTo) : null;
      const after = assigneeId ? String(assigneeId) : null;
      if (before === after) return incident;

      const updated = await Incident.findOneAndUpdate(
        incidentVersionFilter(incident._id, expectedVersion),
        { $set: { assignedTo: assigneeId }, $inc: { __v: 1 } },
        { new: true, runValidators: true, session }
      );
      if (!updated) {
        throw new IncidentActionError(409, 'Incident was changed by another request');
      }

      await Activity.create(
        [{
          action: 'incident_assigned',
          incident: updated._id,
          actor: req.user.id,
          message: `Incident "${updated.title}" assignment was updated`,
          details: {
            changes: [{ field: 'assignedTo', before, after }],
          },
        }],
        { session }
      );
      return updated;
    }
  );
}

async function updateIncidentStatus(req, res, next) {
  return mutateIncident(
    req,
    res,
    next,
    'Incident status updated successfully',
    async (incident, session, expectedVersion) => {
      if (
        req.user.role === 'engineer' &&
        String(incident.assignedTo) !== req.user.id
      ) {
        throw new IncidentActionError(403, 'Engineers can only manage incidents assigned to them');
      }

      const allowedTargets = STATUS_TRANSITIONS[incident.status] || [];
      if (!allowedTargets.includes(req.body.status)) {
        throw new IncidentActionError(
          409,
          `Cannot transition incident from ${incident.status} to ${req.body.status}`
        );
      }

      const resolving = req.body.status === 'resolved';
      const set = {
        status: req.body.status,
        ...(resolving ? { resolvedAt: new Date(), resolutionNotes: req.body.resolutionNotes } : {}),
      };
      if (resolving && req.body.rootCause !== undefined) {
        set.rootCause = req.body.rootCause;
      }

      const updated = await Incident.findOneAndUpdate(
        incidentVersionFilter(incident._id, expectedVersion),
        { $set: set, $inc: { __v: 1 } },
        { new: true, runValidators: true, session }
      );
      if (!updated) {
        throw new IncidentActionError(409, 'Incident was changed by another request');
      }

      const action = resolving ? 'incident_resolved' : 'incident_status_changed';
      const details = {
        changes: [{
          field: 'status',
          before: incident.status,
          after: updated.status,
        }],
        ...(resolving
          ? {
            resolutionNotes: updated.resolutionNotes,
            rootCause: updated.rootCause || null,
          }
          : {}),
      };
      await Activity.create(
        [{
          action,
          incident: updated._id,
          actor: req.user.id,
          message: resolving
            ? `Incident "${updated.title}" was resolved`
            : `Incident "${updated.title}" status changed to ${updated.status}`,
          details,
        }],
        { session }
      );
      return updated;
    }
  );
}

async function reopenIncident(req, res, next) {
  return mutateIncident(
    req,
    res,
    next,
    'Incident reopened successfully',
    async (incident, session, expectedVersion) => {
      if (
        req.user.role === 'engineer' &&
        String(incident.assignedTo) !== req.user.id
      ) {
        throw new IncidentActionError(403, 'Engineers can only manage incidents assigned to them');
      }
      if (incident.status !== 'resolved') {
        throw new IncidentActionError(409, 'Only resolved incidents can be reopened');
      }

      const previousResolution = {
        resolvedAt: incident.resolvedAt || null,
        resolutionNotes: incident.resolutionNotes || null,
        rootCause: incident.rootCause || null,
      };
      const updated = await Incident.findOneAndUpdate(
        incidentVersionFilter(incident._id, expectedVersion),
        {
          $set: { status: 'investigating' },
          $unset: { resolvedAt: 1, resolutionNotes: 1, rootCause: 1 },
          $inc: { __v: 1 },
        },
        { new: true, runValidators: true, session }
      );
      if (!updated) {
        throw new IncidentActionError(409, 'Incident was changed by another request');
      }

      await Activity.create(
        [{
          action: 'incident_reopened',
          incident: updated._id,
          actor: req.user.id,
          message: `Incident "${updated.title}" was reopened`,
          details: {
            changes: [{
              field: 'status',
              before: 'resolved',
              after: 'investigating',
            }],
            reason: req.body.reason,
            previousResolution,
          },
        }],
        { session }
      );
      return updated;
    }
  );
}

async function createIncident(req, res, next) {
  let session;
  try {
    const { service, assignedTo } = req.body;

    const serviceRecord = await Service.findById(service).select('isActive');
    if (!serviceRecord) {
      return failure(res, 404, 'Service not found', [
        { field: 'service', message: 'No service exists with this ID' },
      ]);
    }
    if (!serviceRecord.isActive) {
      return failure(res, 409, 'Archived services cannot receive new incidents', [
        { field: 'service', message: 'Choose an active service' },
      ]);
    }
    if (
      assignedTo &&
      req.user.role === 'engineer' &&
      String(assignedTo).toLowerCase() !== req.user.id.toLowerCase()
    ) {
      return failure(res, 403, 'Engineers can only assign incidents to themselves');
    }
    if (assignedTo) {
      const assignee = await User.findById(assignedTo).select('role');
      if (!assignee) {
        return failure(res, 404, 'Assignee not found', [
          { field: 'assignedTo', message: 'No user exists with this ID' },
        ]);
      }
      if (!['admin', 'engineer'].includes(assignee.role)) {
        return failure(res, 403, 'Incidents can only be assigned to admins or engineers');
      }
    }

    let incident;
    session = await mongoose.startSession();
    // Both documents are saved, or neither is
    await session.withTransaction(async () => {
      const activeService = await Service.updateOne(
        { _id: service, isActive: true },
        { $inc: { incidentReferenceVersion: 1 } },
        { session }
      );
      if (activeService.matchedCount !== 1) {
        const existing = await Service.exists({ _id: service }).session(session);
        const err = new Error(
          existing
            ? 'Archived services cannot receive new incidents'
            : 'Service not found'
        );
        err.serviceStatus = existing ? 409 : 404;
        throw err;
      }

      [incident] = await Incident.create(
        [{ ...req.body, reportedBy: req.user.id, status: 'open' }],
        { session }
      );
      await Activity.create(
        [{
          action: 'incident_created',
          incident: incident._id,
          actor: req.user.id,
          message: `Incident "${incident.title}" was created`,
        }],
        { session }
      );
    });

    return success(res, 201, 'Incident created successfully', incident);
  } catch (err) {
    if (err.serviceStatus) {
      return failure(res, err.serviceStatus, err.message, [
        { field: 'service', message: err.message },
      ]);
    }
    return next(err);
  } finally {
    if (session) await session.endSession();
  }
}

module.exports = {
  getIncident,
  getIncidentActivities,
  updateIncident,
  assignIncident,
  updateIncidentStatus,
  reopenIncident,
  createIncident,
};
