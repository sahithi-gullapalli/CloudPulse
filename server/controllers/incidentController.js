const mongoose = require('mongoose');
const Incident = require('../models/Incident');
const Activity = require('../models/Activity');
const Service = require('../models/Service');
const User = require('../models/User');
const { success, failure } = require('../utils/apiResponse');

async function createIncident(req, res, next) {
  let session;
  try {
    const { service, assignedTo } = req.body;

    if (!(await Service.exists({ _id: service }))) {
      return failure(res, 404, 'Service not found', [
        { field: 'service', message: 'No service exists with this ID' },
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
    return next(err);
  } finally {
    if (session) await session.endSession();
  }
}

module.exports = { createIncident };
