const mongoose = require('mongoose');
const Incident = require('./Incident');
const MonitoringCheck = require('./MonitoringCheck');
const MonitoringEpisode = require('./MonitoringEpisode');

const SOURCES = MonitoringCheck.SOURCES;
const STATUSES = ['active', 'acknowledged', 'resolved'];
const metricValueValidator = {
  validator(value) {
    return MonitoringCheck.validMetricValue(this.metricName, value);
  },
  message: 'Value is outside the valid range for this metric',
};

const alertSchema = new mongoose.Schema(
  {
    service: { type: mongoose.Schema.Types.ObjectId, ref: 'Service', required: true },
    monitoringCheck: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MonitoringCheck',
      required: true,
    },
    source: {
      type: String,
      required: true,
      enum: SOURCES,
      default: 'simulated',
      immutable: true,
    },
    metricName: {
      type: String,
      required: true,
      enum: MonitoringCheck.METRIC_NAMES,
    },
    observedValue: { type: Number, required: true, validate: metricValueValidator },
    configuredThreshold: { type: Number, required: true, validate: metricValueValidator },
    severity: { type: String, required: true, enum: Incident.SEVERITIES },
    status: { type: String, required: true, enum: STATUSES, default: 'active' },
    incident: { type: mongoose.Schema.Types.ObjectId, ref: 'Incident' },
    episode: { type: mongoose.Schema.Types.ObjectId, ref: 'MonitoringEpisode' },
    acknowledgedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    acknowledgedAt: {
      type: Date,
      required() {
        return this.status === 'acknowledged';
      },
    },
    resolvedAt: {
      type: Date,
      required() {
        return this.status === 'resolved';
      },
    },
  },
  { timestamps: true, autoIndex: false }
);

alertSchema.pre('validate', function validateAlertTimestamps() {
  if (this.status === 'active') {
    if (this.acknowledgedAt !== undefined) {
      this.invalidate('acknowledgedAt', 'Active alerts must not have acknowledgedAt');
    }
    if (this.resolvedAt !== undefined) {
      this.invalidate('resolvedAt', 'Active alerts must not have resolvedAt');
    }
  } else if (this.status === 'acknowledged') {
    if (this.resolvedAt !== undefined) {
      this.invalidate('resolvedAt', 'Acknowledged alerts must not have resolvedAt');
    }
  } else if (this.status === 'resolved' && this.acknowledgedAt === null) {
    this.invalidate('acknowledgedAt', 'acknowledgedAt must be absent or a valid date');
  }
});

alertSchema.index(
  { service: 1, createdAt: -1 },
  { name: 'alert_service_created_at' }
);
alertSchema.index(
  { service: 1, metricName: 1 },
  {
    unique: true,
    // MongoDB partial indexes cannot express $exists: false; unresolved documents omit this field.
    partialFilterExpression: { resolvedAt: null },
    name: 'unresolved_alert_service_metric_unique',
  }
);

const Alert = mongoose.models.Alert || mongoose.model('Alert', alertSchema);

module.exports = Alert;
module.exports.SOURCES = SOURCES;
module.exports.STATUSES = STATUSES;
