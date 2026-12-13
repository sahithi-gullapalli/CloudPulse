const mongoose = require('mongoose');

const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const CATEGORIES = ['availability', 'performance', 'security', 'network', 'database', 'other'];
const STATUSES = ['open', 'investigating', 'resolved', 'closed'];

const { ObjectId } = mongoose.Schema.Types;

const incidentSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, minlength: 5, maxlength: 150 },
    description: { type: String, required: true, trim: true, minlength: 10, maxlength: 5000 },
    severity: { type: String, required: true, enum: SEVERITIES },
    category: { type: String, required: true, enum: CATEGORIES },
    service: { type: ObjectId, ref: 'Service', required: true, index: true },
    reportedBy: { type: ObjectId, ref: 'User', required: true },
    assignedTo: { type: ObjectId, ref: 'User', default: null },
    status: { type: String, enum: STATUSES, default: 'open', index: true },
  },
  { timestamps: true }
);

const Incident = mongoose.models.Incident || mongoose.model('Incident', incidentSchema);

module.exports = Incident;
module.exports.SEVERITIES = SEVERITIES;
module.exports.CATEGORIES = CATEGORIES;
module.exports.STATUSES = STATUSES;
