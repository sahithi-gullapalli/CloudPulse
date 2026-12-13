const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;
const SERVICE_ACTIONS = ['service_created', 'service_updated', 'service_archived'];
const INCIDENT_ACTIONS = [
  'incident_created',
  'incident_updated',
  'incident_assigned',
  'incident_status_changed',
  'incident_resolved',
  'incident_reopened',
];
const INCIDENT_CHANGE_ACTIONS = INCIDENT_ACTIONS.filter(
  (action) => action !== 'incident_created'
);

const activityChangeSchema = new mongoose.Schema(
  {
    field: { type: String, trim: true, required: true },
    before: { type: mongoose.Schema.Types.Mixed },
    after: { type: mongoose.Schema.Types.Mixed },
  },
  { _id: false }
);

const previousResolutionSchema = new mongoose.Schema(
  {
    resolvedAt: { type: Date },
    resolutionNotes: { type: String, trim: true, maxlength: 5000 },
    rootCause: { type: String, trim: true, maxlength: 5000 },
  },
  { _id: false }
);

const activityDetailsSchema = new mongoose.Schema(
  {
    changes: { type: [activityChangeSchema], default: undefined },
    reason: { type: String, trim: true, maxlength: 5000 },
    resolutionNotes: { type: String, trim: true, maxlength: 5000 },
    rootCause: { type: String, trim: true, maxlength: 5000 },
    previousResolution: { type: previousResolutionSchema },
  },
  { _id: false }
);

const activitySchema = new mongoose.Schema(
  {
    action: {
      type: String,
      required: true,
      enum: [...INCIDENT_ACTIONS, ...SERVICE_ACTIONS],
    },
    incident: {
      type: ObjectId,
      ref: 'Incident',
      required() {
        return INCIDENT_ACTIONS.includes(this.action);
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
    details: {
      type: activityDetailsSchema,
      required() {
        return INCIDENT_CHANGE_ACTIONS.includes(this.action);
      },
      validate: {
        validator(details) {
          if (!INCIDENT_CHANGE_ACTIONS.includes(this.action) || !details) return false;

          const hasChanges = Array.isArray(details.changes) && details.changes.length > 0;
          if (['incident_updated', 'incident_assigned', 'incident_status_changed'].includes(this.action)) {
            return hasChanges;
          }
          if (this.action === 'incident_resolved') {
            return hasChanges && typeof details.resolutionNotes === 'string' &&
              details.resolutionNotes.trim().length > 0;
          }
          if (this.action === 'incident_reopened') {
            return hasChanges && typeof details.reason === 'string' &&
              details.reason.trim().length > 0 && details.previousResolution != null;
          }
          return false;
        },
        message: 'Incident activity details are incomplete',
      },
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

module.exports = mongoose.models.Activity || mongoose.model('Activity', activitySchema);
module.exports.INCIDENT_ACTIONS = INCIDENT_ACTIONS;
module.exports.SERVICE_ACTIONS = SERVICE_ACTIONS;
