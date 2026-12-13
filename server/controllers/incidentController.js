const mongoose = require('mongoose');
const Incident = require('../models/Incident');
const Activity = require('../models/Activity');
const Service = require('../models/Service');
const User = require('../models/User');
const { success, failure } = require('../utils/apiResponse');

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
    if (assignedTo && !(await User.exists({ _id: assignedTo }))) {
      return failure(res, 404, 'Assignee not found', [
        { field: 'assignedTo', message: 'No user exists with this ID' },
      ]);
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

module.exports = { getIncident, getIncidentActivities, createIncident };
