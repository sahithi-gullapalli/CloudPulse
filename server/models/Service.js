const mongoose = require('mongoose');

const PROVIDERS = ['aws', 'azure', 'gcp', 'other'];
const ENVIRONMENTS = ['development', 'staging', 'production'];
const HEALTH_STATUSES = ['operational', 'degraded', 'down'];
const NAME_COLLATION = { locale: 'en', strength: 2 };
const ACTIVE_NAME_INDEX = 'active_service_name_ci_unique';

const serviceSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, default: '' },
    provider: { type: String, required: true, enum: PROVIDERS },
    environment: { type: String, required: true, enum: ENVIRONMENTS },
    healthStatus: {
      type: String,
      required: true,
      enum: HEALTH_STATUSES,
      default: 'operational',
    },
    isActive: { type: Boolean, required: true, default: true },
    incidentReferenceVersion: { type: Number, default: 0, select: false },
  },
  { autoIndex: false }
);

serviceSchema.index(
  { name: 1 },
  {
    unique: true,
    partialFilterExpression: { isActive: true },
    collation: NAME_COLLATION,
    name: ACTIVE_NAME_INDEX,
  }
);

const Service = mongoose.models.Service || mongoose.model('Service', serviceSchema);

module.exports = Service;
module.exports.PROVIDERS = PROVIDERS;
module.exports.ENVIRONMENTS = ENVIRONMENTS;
module.exports.HEALTH_STATUSES = HEALTH_STATUSES;
module.exports.NAME_COLLATION = NAME_COLLATION;
module.exports.ACTIVE_NAME_INDEX = ACTIVE_NAME_INDEX;
