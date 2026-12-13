const express = require('express');
const authenticate = require('../middleware/authenticate');
const validateCreateIncident = require('../validators/incidentValidator');
const errorHandler = require('../middleware/errorHandler');
const { createIncident } = require('../controllers/incidentController');

const router = express.Router();

router.post('/', authenticate, validateCreateIncident, createIncident);
router.use(errorHandler);

module.exports = router;
