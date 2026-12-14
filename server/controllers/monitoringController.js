const mongoose = require('mongoose');
const Alert = require('../models/Alert');
const MonitoringCheck = require('../models/MonitoringCheck');
const MonitoringConfig = require('../models/MonitoringConfig');
const MonitoringEpisode = require('../models/MonitoringEpisode');
const Service = require('../models/Service');
const Incident = require('../models/Incident');
const { DEFAULT_THRESHOLDS } = require('../models/MonitoringConfig');
const { success, failure } = require('../utils/apiResponse');

async function getChecks(req, res, next) {
  try {
    const service = await Service.exists({ _id: req.params.serviceId });
    if (!service) return failure(res, 404, 'Service not found');
    const checks = await MonitoringCheck.find({ service: req.params.serviceId })
      .sort({ timestamp: -1, _id: -1 })
      .limit(50);
    return success(res, 200, 'Monitoring checks', checks);
  } catch (err) {
    return next(err);
  }
}

async function getAlerts(req, res, next) {
  try {
    const service = await Service.exists({ _id: req.params.serviceId });
    if (!service) return failure(res, 404, 'Service not found');
    const filter = { service: req.params.serviceId };
    if (req.query.status) filter.status = req.query.status;
    const alerts = await Alert.find(filter)
      .populate('incident', 'title status severity')
      .populate('episode', 'state startedAt recoveredAt')
      .sort({ createdAt: -1, _id: -1 })
      .limit(50);
    return success(res, 200, 'Monitoring alerts', alerts);
  } catch (err) {
    return next(err);
  }
}

async function getEpisodes(req, res, next) {
  try {
    const service = await Service.exists({ _id: req.params.serviceId });
    if (!service) return failure(res, 404, 'Service not found');
    const episodes = await MonitoringEpisode.find({ service: req.params.serviceId })
      .populate('incident', 'title status severity')
      .sort({ startedAt: -1, _id: -1 })
      .limit(50);
    return success(res, 200, 'Monitoring episodes', episodes);
  } catch (err) {
    return next(err);
  }
}

async function getConfig(req, res, next) {
  try {
    const service = await Service.exists({ _id: req.params.serviceId });
    if (!service) return failure(res, 404, 'Service not found');
    const config = await MonitoringConfig.findOne({ service: req.params.serviceId }).lean();
    return success(res, 200, 'Monitoring configuration', config || {
      service: req.params.serviceId,
      enabled: false,
      thresholds: DEFAULT_THRESHOLDS,
      version: 1,
      healthyCheckCount: 0,
    });
  } catch (err) {
    return next(err);
  }
}

async function updateConfig(req, res, next) {
  let session;
  try {
    session = await mongoose.startSession();
    let config;
    await session.withTransaction(async () => {
      const service = await Service.findById(req.params.serviceId).session(session);
      if (!service) {
        const err = new Error('Service not found');
        err.status = 404;
        throw err;
      }
      if (!service.isActive) {
        const err = new Error('Archived services cannot be monitored');
        err.status = 409;
        throw err;
      }

      config = await MonitoringConfig.findOne({ service: service._id }).session(session);
      const isNew = !config;
      if (!config) {
        config = new MonitoringConfig({ service: service._id });
      }
      if (Object.prototype.hasOwnProperty.call(req.body, 'enabled')) {
        config.enabled = req.body.enabled;
      }
      if (req.body.thresholds) {
        for (const [metricName, values] of Object.entries(req.body.thresholds)) {
          config.set(`thresholds.${metricName}`, values);
        }
      }
      if (!isNew) config.version += 1;
      config.healthyCheckCount = 0;
      await config.save({ session });
    });
    return success(res, 200, 'Monitoring configuration updated', config);
  } catch (err) {
    if (err.status) return failure(res, err.status, err.message);
    return next(err);
  } finally {
    if (session) await session.endSession();
  }
}

async function acknowledgeAlert(req, res, next) {
  try {
    const alert = await Alert.findById(req.params.id);
    if (!alert) return failure(res, 404, 'Alert not found');
    if (alert.status === 'resolved' || alert.resolvedAt) {
      return failure(res, 409, 'Resolved alerts cannot be acknowledged');
    }
    if (req.user.role === 'engineer') {
      if (!alert.incident) return failure(res, 403, 'Alert is not assigned to you');
      const incident = await Incident.findById(alert.incident).select('assignedTo');
      if (!incident || String(incident.assignedTo) !== req.user.id) {
        return failure(res, 403, 'Alert is not assigned to you');
      }
    }
    if (alert.status === 'acknowledged') {
      return success(res, 200, 'Alert already acknowledged', alert);
    }
    const updated = await Alert.findOneAndUpdate(
      {
        _id: alert._id,
        status: 'active',
        resolvedAt: { $exists: false },
      },
      {
        $set: {
          status: 'acknowledged',
          acknowledgedAt: new Date(),
          acknowledgedBy: req.user.id,
        },
      },
      { new: true, runValidators: true }
    );
    if (updated) return success(res, 200, 'Alert acknowledged', updated);

    const current = await Alert.findById(alert._id);
    if (current && current.status === 'acknowledged') {
      return success(res, 200, 'Alert already acknowledged', current);
    }
    return failure(res, 409, 'Alert is no longer active');
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getChecks,
  getAlerts,
  getEpisodes,
  getConfig,
  updateConfig,
  acknowledgeAlert,
};
