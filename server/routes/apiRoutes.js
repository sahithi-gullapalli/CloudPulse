const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Service = require('../models/Service');
const Incident = require('../models/Incident');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const { success, failure } = require('../utils/apiResponse');

const router = express.Router();
const allowRead = authorize(...User.ROLES);

router.post('/auth/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      return failure(res, 400, 'Email and password are required');
    }
    const user = await User.findOne({ email: email.trim().toLowerCase() }).select('+passwordHash');
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return failure(res, 401, 'Wrong email or password');
    }
    if (!User.ROLES.includes(user.role)) {
      return failure(res, 403, 'User role is not configured');
    }
    const token = jwt.sign({ id: user.id }, process.env.JWT_SECRET, { expiresIn: '8h' });
    return success(res, 200, 'Signed in', {
      token,
      user: { id: user.id, name: user.name, role: user.role },
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/services', authenticate, allowRead, async (req, res, next) => {
  try {
    return success(res, 200, 'Services', await Service.find().sort('name'));
  } catch (err) {
    return next(err);
  }
});

router.get('/incidents', authenticate, allowRead, async (req, res, next) => {
  try {
    const incidents = await Incident.find().populate('service', 'name').sort('-createdAt').limit(50);
    return success(res, 200, 'Incidents', incidents);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
