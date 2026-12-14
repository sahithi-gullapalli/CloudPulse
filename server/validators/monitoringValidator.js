const MonitoringCheck = require('../models/MonitoringCheck');
const { failure } = require('../utils/apiResponse');

const OBJECT_ID = /^[a-f\d]{24}$/i;

function validateMonitoringServiceId(req, res, next) {
  if (!OBJECT_ID.test(req.params.serviceId || '')) {
    return failure(res, 400, 'Invalid service ID', [
      { field: 'serviceId', message: 'Must be a valid service ID' },
    ]);
  }
  return next();
}

function validateMonitoringAlertId(req, res, next) {
  if (!OBJECT_ID.test(req.params.id || '')) {
    return failure(res, 400, 'Invalid alert ID', [
      { field: 'id', message: 'Must be a valid alert ID' },
    ]);
  }
  return next();
}

function validateMonitoringConfig(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return failure(res, 400, 'Request body must be a JSON object');
  }

  const errors = [];
  const add = (field, message) => errors.push({ field, message });
  const keys = Object.keys(body);
  for (const key of keys) {
    if (!['enabled', 'thresholds'].includes(key)) add(key, 'Field is not allowed');
  }
  if (keys.length === 0) add('body', 'At least one field is required');
  if (Object.prototype.hasOwnProperty.call(body, 'enabled') && typeof body.enabled !== 'boolean') {
    add('enabled', 'Must be a boolean');
  }

  if (Object.prototype.hasOwnProperty.call(body, 'thresholds')) {
    const thresholds = body.thresholds;
    if (!thresholds || typeof thresholds !== 'object' || Array.isArray(thresholds)) {
      add('thresholds', 'Must be an object');
    } else {
      if (Object.keys(thresholds).length === 0) {
        add('thresholds', 'At least one metric threshold is required');
      }
      for (const metricName of Object.keys(thresholds)) {
        const values = thresholds[metricName];
        if (!MonitoringCheck.METRIC_NAMES.includes(metricName)) {
          add(`thresholds.${metricName}`, 'Metric is not supported');
          continue;
        }
        if (!values || typeof values !== 'object' || Array.isArray(values)) {
          add(`thresholds.${metricName}`, 'Must contain degraded and down thresholds');
          continue;
        }
        for (const key of Object.keys(values)) {
          if (!['degraded', 'down'].includes(key)) {
            add(`thresholds.${metricName}.${key}`, 'Field is not allowed');
          }
        }
        if (!Object.prototype.hasOwnProperty.call(values, 'degraded')) {
          add(`thresholds.${metricName}.degraded`, 'Threshold is required');
        }
        if (!Object.prototype.hasOwnProperty.call(values, 'down')) {
          add(`thresholds.${metricName}.down`, 'Threshold is required');
        }
        for (const level of ['degraded', 'down']) {
          if (
            Object.prototype.hasOwnProperty.call(values, level) &&
            !MonitoringCheck.validMetricValue(metricName, values[level])
          ) {
            add(
              `thresholds.${metricName}.${level}`,
              'Threshold is outside the valid range for this metric'
            );
          }
        }
        if (
          Number.isFinite(values.degraded) &&
          Number.isFinite(values.down) &&
          values.down <= values.degraded
        ) {
          add(`thresholds.${metricName}.down`, 'Must be greater than degraded threshold');
        }
      }
    }
  }

  if (errors.length) return failure(res, 400, 'Validation failed', errors);
  return next();
}

function validateAlertStatusFilter(req, res, next) {
  const { status } = req.query;
  if (status !== undefined && !['active', 'acknowledged', 'resolved'].includes(status)) {
    return failure(res, 400, 'Invalid alert status', [
      { field: 'status', message: 'Must be active, acknowledged, or resolved' },
    ]);
  }
  return next();
}

module.exports = {
  validateMonitoringServiceId,
  validateMonitoringAlertId,
  validateMonitoringConfig,
  validateAlertStatusFilter,
};
