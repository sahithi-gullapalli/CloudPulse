const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;
const SERVICE_ACTIONS = ['service_created', 'service_updated', 'service_archived'];

const activitySchema = new mongoose.Schema(
  {
    action: {
      type: String,
      required: true,
      enum: ['incident_created', ...SERVICE_ACTIONS],
    },
    incident: {
      type: ObjectId,
      ref: 'Incident',
      required() {
        return this.action === 'incident_created';
      },
      index: true,
    },
    service: {
      type: ObjectId,
      ref: 'Service',
      required() {
        return SERVICE_ACTIONS.includes(this.action);
      },
      index: true,
    },
    serviceName: {
      type: String,
      trim: true,
      required() {
        return SERVICE_ACTIONS.includes(this.action);
      },
    },
    actor: { type: ObjectId, ref: 'User', required: true },
    message: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

module.exports = mongoose.models.Activity || mongoose.model('Activity', activitySchema);
