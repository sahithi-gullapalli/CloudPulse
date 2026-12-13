const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { failure } = require('../utils/apiResponse');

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
    if (!/^[a-f\d]{24}$/i.test(String(id)) || !(await User.exists({ _id: id }))) {
      return failure(res, 401, 'Invalid or expired token');
    }
    req.user = { id: String(id) };
    return next();
  } catch (err) {
    return next(err);
  }
};
