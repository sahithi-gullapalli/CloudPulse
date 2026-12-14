const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Incident = require('../models/Incident');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const createRateLimiter = require('../middleware/rateLimit');
const { success, failure } = require('../utils/apiResponse');

const router = express.Router();
const allowRead = authorize(...User.ROLES);
const limitLogin = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 10 });
const limitRegistration = createRateLimiter({ windowMs: 60 * 60 * 1000, maxRequests: 10 });

router.post('/auth/register', limitRegistration, async (req, res, next) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return failure(res, 400, 'Request body must be a JSON object');
  }

  const errors = [];
  const addError = (field, message) => errors.push({ field, message });
  for (const field of Object.keys(body)) {
    if (!['name', 'email', 'password'].includes(field)) {
      addError(field, 'Field is not allowed');
    }
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!name) addError('name', 'Name is required');
  else if (name.length > 100) addError('name', 'Must be no more than 100 characters');

  if (!email) addError('email', 'Email is required');
  else if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    addError('email', 'Must be a valid email address');
  } else if (email === User.SYSTEM_ACCOUNT_EMAIL) {
    addError('email', 'This email address is reserved');
  }

  if (!password) {
    addError('password', 'Password is required');
  } else if (Buffer.byteLength(password, 'utf8') > 72) {
    addError('password', 'Must be no more than 72 bytes');
  } else if (
    password.length < 8 ||
    !/[a-z]/.test(password) ||
    !/[A-Z]/.test(password) ||
    !/[0-9]/.test(password)
  ) {
    addError('password', 'Must be at least 8 characters and include uppercase, lowercase, and a number');
  }

  if (errors.length) return failure(res, 400, 'Validation failed', errors);

  try {
    const existing = await User.exists({ email });
    if (existing) return failure(res, 409, 'Email address is already registered');

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await User.create({
      name,
      email,
      passwordHash,
      role: 'viewer',
      isSystem: false,
    });

    return success(res, 201, 'Account created successfully', {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (err) {
    if (err.code === 11000) {
      return failure(res, 409, 'Email address is already registered');
    }
    return next(err);
  }
});

router.post('/auth/login', limitLogin, async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      return failure(res, 400, 'Email and password are required');
    }
    const user = await User.findOne({ email: email.trim().toLowerCase() })
      .select('+passwordHash +isSystem');
    if (!user || user.isSystem || !(await bcrypt.compare(password, user.passwordHash))) {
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

router.get('/incidents', authenticate, allowRead, async (req, res, next) => {
  try {
    const incidents = await Incident.find().populate('service', 'name').sort('-createdAt').limit(50);
    return success(res, 200, 'Incidents', incidents);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
