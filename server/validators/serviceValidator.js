const Service = require('../models/Service');
const { failure } = require('../utils/apiResponse');

const FIELDS = ['name', 'description', 'provider', 'environment', 'healthStatus'];

function validateServiceId(req, res, next) {
  if (!/^[a-f\d]{24}$/i.test(req.params.id || '')) {
    return failure(res, 400, 'Invalid service ID', [
      { field: 'id', message: 'Must be a valid service ID' },
    ]);
  }
  return next();
}

function createServiceValidator(partial) {
  return async function validateService(req, res, next) {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return failure(res, 400, 'Request body must be a JSON object');
    }

    const errors = [];
    const clean = {};
    const add = (field, message) => errors.push({ field, message });

    for (const key of Object.keys(body)) {
      if (!FIELDS.includes(key)) add(key, 'Field is not allowed');
    }
    if (partial && Object.keys(body).length === 0) {
      add('body', 'At least one field is required');
    }

    if (!partial && !Object.prototype.hasOwnProperty.call(body, 'name')) {
      add('name', 'Name is required');
    }
    if (!partial && !Object.prototype.hasOwnProperty.call(body, 'provider')) {
      add('provider', 'Provider is required');
    }
    if (!partial && !Object.prototype.hasOwnProperty.call(body, 'environment')) {
      add('environment', 'Environment is required');
    }

    if (Object.prototype.hasOwnProperty.call(body, 'name')) {
      if (typeof body.name !== 'string') {
        add('name', 'Must be a string');
      } else {
        const name = body.name.trim();
        if (!name || name.length > 120) {
          add('name', 'Must be 1-120 characters after trimming');
        } else {
          clean.name = name;
        }
      }
    }

    if (Object.prototype.hasOwnProperty.call(body, 'description')) {
      if (typeof body.description !== 'string') {
        add('description', 'Must be a string');
      } else if (body.description.trim().length > 2000) {
        add('description', 'Must be no more than 2000 characters');
      } else {
        clean.description = body.description.trim();
      }
    }

    for (const [field, values] of [
      ['provider', Service.PROVIDERS],
      ['environment', Service.ENVIRONMENTS],
      ['healthStatus', Service.HEALTH_STATUSES],
    ]) {
      if (Object.prototype.hasOwnProperty.call(body, field)) {
        if (typeof body[field] !== 'string' || !values.includes(body[field])) {
          add(field, `Must be one of: ${values.join(', ')}`);
        } else {
          clean[field] = body[field];
        }
      }
    }

    if (errors.length) return failure(res, 400, 'Validation failed', errors);

    if (clean.name) {
      try {
        const filter = { name: clean.name, isActive: true };
        if (partial) filter._id = { $ne: req.params.id };
        const duplicate = await Service.findOne(filter)
          .collation(Service.NAME_COLLATION)
          .select('_id')
          .lean();
        if (duplicate) {
          return failure(res, 409, 'Service name already exists', [
            { field: 'name', message: 'An active service with this name already exists' },
          ]);
        }
      } catch (err) {
        return next(err);
      }
    }

    req.body = clean;
    return next();
  };
}

module.exports = {
  validateServiceId,
  validateCreateService: createServiceValidator(false),
  validateUpdateService: createServiceValidator(true),
};
