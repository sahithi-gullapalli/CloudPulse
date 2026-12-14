const mongoose = require('mongoose');

const STATES = ['active', 'recovered'];

const monitoringEpisodeSchema = new mongoose.Schema(
  {
    service: { type: mongoose.Schema.Types.ObjectId, ref: 'Service', required: true },
    incident: { type: mongoose.Schema.Types.ObjectId, ref: 'Incident', required: true },
    source: { type: String, enum: ['simulated'], default: 'simulated', immutable: true },
    state: { type: String, required: true, enum: STATES, default: 'active' },
    startedAt: { type: Date, required: true, default: Date.now },
    recoveredAt: { type: Date },
    healthyCheckCount: { type: Number, required: true, default: 0, min: 0, max: 2 },
    lastCheckAt: { type: Date, required: true },
  },
  { timestamps: true, autoIndex: false }
);

monitoringEpisodeSchema.pre('validate', function validateRecoveryState() {
  if (this.state === 'active' && this.recoveredAt !== undefined) {
    this.invalidate('recoveredAt', 'Active episodes must not have recoveredAt');
  }
  if (this.state === 'recovered' && this.recoveredAt === undefined) {
    this.invalidate('recoveredAt', 'Recovered episodes require recoveredAt');
  }
});

monitoringEpisodeSchema.index(
  { service: 1 },
  {
    unique: true,
    partialFilterExpression: { state: 'active' },
    name: 'one_active_monitoring_episode_per_service',
  }
);
monitoringEpisodeSchema.index(
  { service: 1, startedAt: -1 },
  { name: 'monitoring_episode_service_started' }
);

const MonitoringEpisode =
  mongoose.models.MonitoringEpisode ||
  mongoose.model('MonitoringEpisode', monitoringEpisodeSchema);

module.exports = MonitoringEpisode;
module.exports.STATES = STATES;
