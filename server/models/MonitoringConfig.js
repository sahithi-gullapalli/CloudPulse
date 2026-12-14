const mongoose = require('mongoose');
const MonitoringCheck = require('./MonitoringCheck');

const DEFAULT_THRESHOLDS = {
  cpuPercent: { degraded: 75, down: 90 },
  memoryPercent: { degraded: 80, down: 95 },
  storagePercent: { degraded: 85, down: 95 },
  latencyMs: { degraded: 500, down: 1500 },
  networkInBytesPerSecond: { degraded: 10000000, down: 25000000 },
  networkOutBytesPerSecond: { degraded: 10000000, down: 25000000 },
  databaseConnections: { degraded: 80, down: 100 },
  databaseQueryLatencyMs: { degraded: 300, down: 1000 },
};

const thresholdsSchema = new mongoose.Schema(
  Object.fromEntries(
    MonitoringCheck.METRIC_NAMES.map((metricName) => [
      metricName,
      {
        degraded: { type: Number, required: true, min: 0 },
        down: { type: Number, required: true, min: 0 },
      },
    ])
  ),
  { _id: false }
);

const monitoringConfigSchema = new mongoose.Schema(
  {
    service: { type: mongoose.Schema.Types.ObjectId, ref: 'Service', required: true },
    enabled: { type: Boolean, required: true, default: false },
    thresholds: {
      type: thresholdsSchema,
      required: true,
      default: () => DEFAULT_THRESHOLDS,
    },
    version: { type: Number, required: true, default: 1, min: 1 },
    healthyCheckCount: { type: Number, required: true, default: 0, min: 0, max: 2 },
    lastProcessedAt: { type: Date },
  },
  { timestamps: true, autoIndex: false }
);

monitoringConfigSchema.pre('validate', function validateThresholds() {
  for (const metricName of MonitoringCheck.METRIC_NAMES) {
    const values = this.thresholds?.[metricName];
    if (!values) continue;

    for (const level of ['degraded', 'down']) {
      if (!MonitoringCheck.validMetricValue(metricName, values[level])) {
        this.invalidate(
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
      this.invalidate(
        `thresholds.${metricName}.down`,
        'Down threshold must be greater than degraded threshold'
      );
    }
  }
});

monitoringConfigSchema.index(
  { service: 1 },
  { unique: true, name: 'monitoring_config_service_unique' }
);
monitoringConfigSchema.index(
  { enabled: 1, service: 1 },
  { name: 'enabled_monitoring_configs' }
);

const MonitoringConfig =
  mongoose.models.MonitoringConfig ||
  mongoose.model('MonitoringConfig', monitoringConfigSchema);

module.exports = MonitoringConfig;
module.exports.DEFAULT_THRESHOLDS = DEFAULT_THRESHOLDS;
