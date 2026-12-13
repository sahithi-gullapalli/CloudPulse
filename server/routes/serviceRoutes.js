const express = require('express');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const {
  getServices,
  getService,
  createService,
  updateService,
  archiveService,
} = require('../controllers/serviceController');
const {
  validateServiceId,
  validateCreateService,
  validateUpdateService,
} = require('../validators/serviceValidator');

const router = express.Router();

router.use(authenticate);
router.get('/', getServices);
router.get('/:id', validateServiceId, getService);
router.post('/', authorize('admin'), validateCreateService, createService);
router.patch(
  '/:id',
  authorize('admin'),
  validateServiceId,
  validateUpdateService,
  updateService
);
router.delete('/:id', authorize('admin'), validateServiceId, archiveService);

module.exports = router;
