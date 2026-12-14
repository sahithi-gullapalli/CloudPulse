const mongoose = require('mongoose');
const Service = require('./Service');

const SOURCES = ['simulated'];
const COMPARATORS = ['gt', 'gte', 'lt', 'lte'];
const PERCENTAGE_METRICS = ['cpuPercent', 'memoryPercent', 'storagePercent'];
const METRIC_NAMES = [
  'cpuPercent',
  'memoryPercent',
  'storagePercent',
  'latencyMs',
  'networkInBytesPerSecond',
  'networkOutBytesPerSecond',
  'databaseConnections',
  'databaseQueryLatencyMs',
];

const finiteNonNegative = {
  validator: (value) => Number.isFinite(value) && value >= 0,
  message: 'Must be a finite number greater than or equal to 0',
};

function validMetricValue(metricName, value) {
  if (!Number.isFinite(value) || value < 0) return false;
  if (PERCENTAGE_METRICS.includes(metricName)) return value <= 100;
  if (metricName === 'databaseConnections') return Number.isInteger(value);
  return true;
}

const metricValueValidator = {
  validator(value) {
    return validMetricValue(this.metricName, value);
  },
  message: 'Value is outside the valid range for this metric',
};

const percentage = {
  type: Number,
  required: true,
  min: 0,
  max: 100,
  validate: {
    validator: Number.isFinite,
    message: 'Must be a finite percentage between 0 and 100',
  },
};

const nonNegativeMetric = {
  type: Number,
  required: true,
  min: 0,
  validate: finiteNonNegative,
};

const metricsSchema = new mongoose.Schema(
  {
    cpuPercent: percentage,
    memoryPercent: percentage,
    storagePercent: percentage,
    latencyMs: nonNegativeMetric,
    networkInBytesPerSecond: nonNegativeMetric,
    networkOutBytesPerSecond: nonNegativeMetric,
    databaseConnections: {
      ...nonNegativeMetric,
      validate: [
        finiteNonNegative,
        {
          validator: Number.isInteger,
          message: 'Must be a whole number',
        },
      ],
    },
    databaseQueryLatencyMs: nonNegativeMetric,
  },
  { _id: false }
);

const thresholdEvaluationSchema = new mongoose.Schema(
  {
    metricName: { type: String, required: true, enum: METRIC_NAMES },
    level: { type: String, enum: ['degraded', 'down'] },
    observedValue: { type: Number, required: true, validate: metricValueValidator },
    threshold: { type: Number, required: true, validate: metricValueValidator },
    comparator: { type: String, required: true, enum: COMPARATORS },
    breached: { type: Boolean, required: true },
  },
  { _id: false }
);

const monitoringCheckSchema = new mongoose.Schema(
  {
    service: { type: mongoose.Schema.Types.ObjectId, ref: 'Service', required: true },
    timestamp: { type: Date, required: true, default: Date.now },
    source: {
      type: String,
      required: true,
      enum: SOURCES,
      default: 'simulated',
      immutable: true,
    },
    metrics: { type: metricsSchema, required: true },
    configVersion: { type: Number, required: true, min: 1, default: 1 },
    healthResult: {
      type: String,
      required: true,
      enum: Service.HEALTH_STATUSES,
    },
    thresholdEvaluations: {
      type: [thresholdEvaluationSchema],
      required: true,
      default: undefined,
      validate: {
        validator: (evaluations) => Array.isArray(evaluations) && evaluations.length > 0,
        message: 'At least one threshold evaluation is required',
      },
    },
  },
  { timestamps: true, autoIndex: false }
);

monitoringCheckSchema.index(
  { service: 1, timestamp: -1 },
  { name: 'monitoring_check_service_timestamp' }
);

const MonitoringCheck =
  mongoose.models.MonitoringCheck ||
  mongoose.model('MonitoringCheck', monitoringCheckSchema);

module.exports = MonitoringCheck;
module.exports.SOURCES = SOURCES;
module.exports.COMPARATORS = COMPARATORS;
module.exports.PERCENTAGE_METRICS = PERCENTAGE_METRICS;
module.exports.METRIC_NAMES = METRIC_NAMES;
module.exports.validMetricValue = validMetricValue;
