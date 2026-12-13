const express = require('express');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const User = require('../models/User');
const validateCreateIncident = require('../validators/incidentValidator');
const { validateIncidentId } = require('../validators/incidentReadValidator');
const {
  validateIncidentUpdate,
  validateIncidentAssignment,
  validateIncidentStatus,
  validateIncidentReopen,
} = require('../validators/incidentWorkflowValidators');
const {
  getIncident,
  getIncidentActivities,
  updateIncident,
  assignIncident,
  updateIncidentStatus,
  reopenIncident,
  createIncident,
} = require('../controllers/incidentController');

const router = express.Router();

router.get(
  '/:id/activities',
  authenticate,
  authorize(...User.ROLES),
  validateIncidentId,
  getIncidentActivities
);
router.get(
  '/:id',
  authenticate,
  authorize(...User.ROLES),
  validateIncidentId,
  getIncident
);
router.patch(
  '/:id/assignment',
  authenticate,
  authorize('admin', 'engineer'),
  validateIncidentId,
  validateIncidentAssignment,
  assignIncident
);
router.patch(
  '/:id/status',
  authenticate,
  authorize('admin', 'engineer'),
  validateIncidentId,
  validateIncidentStatus,
  updateIncidentStatus
);
router.post(
  '/:id/reopen',
  authenticate,
  authorize('admin', 'engineer'),
  validateIncidentId,
  validateIncidentReopen,
  reopenIncident
);
router.patch(
  '/:id',
  authenticate,
  authorize('admin', 'engineer'),
  validateIncidentId,
  validateIncidentUpdate,
  updateIncident
);
router.post('/', authenticate, authorize('admin', 'engineer'), validateCreateIncident, createIncident);

module.exports = router;
