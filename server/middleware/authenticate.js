const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { failure } = require('../utils/apiResponse');

const { ROLES } = User;

module.exports = async function authenticate(req, res, next) {
  const [scheme, token] = (req.headers.authorization || '').trim().split(/\s+/);
  if (scheme !== 'Bearer' || !token) {
    return failure(res, 401, 'Authentication required');
  }
  if (!process.env.JWT_SECRET) {
    return next(new Error('JWT_SECRET is not configured'));
  }

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return failure(res, 401, 'Invalid or expired token');
  }

  try {
    const id = payload.id || payload.sub;
    if (!/^[a-f\d]{24}$/i.test(String(id))) {
      return failure(res, 401, 'Invalid or expired token');
    }
    const user = await User.findById(id).select('role +isSystem');
    if (!user) {
      return failure(res, 401, 'Invalid or expired token');
    }
    if (user.isSystem) {
      return failure(res, 401, 'Invalid or expired token');
    }
    if (!ROLES.includes(user.role)) {
      return failure(res, 403, 'User role is not configured');
    }
    req.user = { id: String(id), role: user.role };
    return next();
  } catch (err) {
    return next(err);
  }
};
