const express = require('express');
const User = require('../models/User');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const { getAnalytics } = require('../controllers/analyticsController');

const router = express.Router();

router.get('/', authenticate, authorize(...User.ROLES), getAnalytics);

module.exports = router;
