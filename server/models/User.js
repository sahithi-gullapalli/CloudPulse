const mongoose = require('mongoose');

const ROLES = ['admin', 'engineer', 'viewer'];
const SYSTEM_ACCOUNT_EMAIL = 'monitoring-system@cloudpulse.internal';

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, required: true, enum: ROLES, default: 'viewer' },
  isSystem: { type: Boolean, required: true, default: false, select: false },
});

const User = mongoose.model('User', userSchema);

module.exports = User;
module.exports.ROLES = ROLES;
module.exports.SYSTEM_ACCOUNT_EMAIL = SYSTEM_ACCOUNT_EMAIL;
