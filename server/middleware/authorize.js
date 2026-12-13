const User = require('../models/User');
const { failure } = require('../utils/apiResponse');

module.exports = (...allowedRoles) => {
  if (
    allowedRoles.length === 0 ||
    allowedRoles.some((role) => !User.ROLES.includes(role))
  ) {
    throw new Error('Authorization middleware requires valid roles');
  }

  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return failure(res, 403, 'Forbidden');
    }
    return next();
  };
};
