const mongoose = require('mongoose');
const Activity = require('../models/Activity');
const Service = require('../models/Service');
const { success, failure } = require('../utils/apiResponse');

class ServiceActionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function publicService(service) {
  const result = service.toObject();
  delete result.incidentReferenceVersion;
  return result;
}

function handleError(err, res, next) {
  if (err instanceof ServiceActionError) {
    return failure(res, err.status, err.message);
  }
  return next(err);
}

async function getServices(req, res, next) {
  try {
    const services = await Service.find({ isActive: true }).sort('name');
    return success(res, 200, 'Services', services);
  } catch (err) {
    return next(err);
  }
}

async function getService(req, res, next) {
  try {
    const service = await Service.findById(req.params.id);
    if (!service) return failure(res, 404, 'Service not found');
    return success(res, 200, 'Service', publicService(service));
  } catch (err) {
    return next(err);
  }
}

async function createService(req, res, next) {
  let session;
  try {
    let service;
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      [service] = await Service.create(
        [{ ...req.body, isActive: true }],
        { session }
      );
      await Activity.create(
        [{
          action: 'service_created',
          service: service._id,
          serviceName: service.name,
          actor: req.user.id,
          message: `Service "${service.name}" was created`,
        }],
        { session }
      );
    });

    return success(res, 201, 'Service created successfully', publicService(service));
  } catch (err) {
    return handleError(err, res, next);
  } finally {
    if (session) await session.endSession();
  }
}

async function updateService(req, res, next) {
  let session;
  try {
    let service;
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      service = await Service.findOne({
        _id: req.params.id,
        isActive: true,
      }).session(session);
      if (!service) {
        const existing = await Service.exists({ _id: req.params.id }).session(session);
        throw new ServiceActionError(
          existing ? 409 : 404,
          existing ? 'Archived services cannot be updated' : 'Service not found'
        );
      }

      Object.assign(service, req.body);
      await service.save({ session });
      await Activity.create(
        [{
          action: 'service_updated',
          service: service._id,
          serviceName: service.name,
          actor: req.user.id,
          message: `Service "${service.name}" was updated`,
        }],
        { session }
      );
    });

    return success(res, 200, 'Service updated successfully', publicService(service));
  } catch (err) {
    return handleError(err, res, next);
  } finally {
    if (session) await session.endSession();
  }
}

async function archiveService(req, res, next) {
  let session;
  try {
    let service;
    let alreadyArchived = false;
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      service = await Service.findById(req.params.id).session(session);
      if (!service) throw new ServiceActionError(404, 'Service not found');
      if (!service.isActive) {
        alreadyArchived = true;
        return;
      }

      service.isActive = false;
      await service.save({ session });
      await Activity.create(
        [{
          action: 'service_archived',
          service: service._id,
          serviceName: service.name,
          actor: req.user.id,
          message: `Service "${service.name}" was archived`,
        }],
        { session }
      );
    });

    return success(
      res,
      200,
      alreadyArchived ? 'Service is already archived' : 'Service archived successfully',
      publicService(service)
    );
  } catch (err) {
    return handleError(err, res, next);
  } finally {
    if (session) await session.endSession();
  }
}

module.exports = {
  getServices,
  getService,
  createService,
  updateService,
  archiveService,
};
