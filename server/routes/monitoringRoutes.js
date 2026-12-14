const express = require('express');
const User = require('../models/User');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const {
  validateMonitoringServiceId,
  validateMonitoringAlertId,
  validateMonitoringConfig,
  validateAlertStatusFilter,
} = require('../validators/monitoringValidator');
const {
  getChecks,
  getAlerts,
  getEpisodes,
  getConfig,
  updateConfig,
  acknowledgeAlert,
} = require('../controllers/monitoringController');

const router = express.Router();
const allowRead = authorize(...User.ROLES);

router.use(authenticate);
router.get('/services/:serviceId/checks', allowRead, validateMonitoringServiceId, getChecks);
router.get('/services/:serviceId/alerts', allowRead, validateMonitoringServiceId, validateAlertStatusFilter, getAlerts);
router.get('/services/:serviceId/episodes', allowRead, validateMonitoringServiceId, getEpisodes);
router.get('/services/:serviceId/config', allowRead, validateMonitoringServiceId, getConfig);
router.put(
  '/services/:serviceId/config',
  authorize('admin'),
  validateMonitoringServiceId,
  validateMonitoringConfig,
  updateConfig
);
router.patch(
  '/alerts/:id/acknowledge',
  authorize('admin', 'engineer'),
  validateMonitoringAlertId,
  acknowledgeAlert
);

module.exports = router;
