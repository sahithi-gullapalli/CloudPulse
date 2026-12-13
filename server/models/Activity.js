const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

const activitySchema = new mongoose.Schema(
  {
    action: { type: String, required: true, enum: ['incident_created'] },
    incident: { type: ObjectId, ref: 'Incident', required: true, index: true },
    actor: { type: ObjectId, ref: 'User', required: true },
    message: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

module.exports = mongoose.models.Activity || mongoose.model('Activity', activitySchema);
