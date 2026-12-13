const express = require('express');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const validateCreateIncident = require('../validators/incidentValidator');
const { createIncident } = require('../controllers/incidentController');

const router = express.Router();

router.post('/', authenticate, authorize('admin', 'engineer'), validateCreateIncident, createIncident);

module.exports = router;
