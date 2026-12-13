const { SEVERITIES, CATEGORIES } = require('../models/Incident');
const { failure } = require('../utils/apiResponse');

const UPDATE_FIELDS = ['title', 'description', 'severity', 'category', 'service', 'rootCause'];
const STATUS_TARGETS = ['investigating', 'monitoring', 'resolved'];
const isObjectId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);

function objectBody(req, res, next) {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    failure(res, 400, 'Request body must be a JSON object');
    return false;
  }
  return true;
}

function validateAllowedFields(body, allowed, errors) {
  Object.keys(body)
    .filter((key) => !allowed.includes(key))
    .forEach((key) => errors.push({ field: key, message: 'Field is not allowed' }));
}

function validateText(body, clean, errors, field, min, max) {
  if (typeof body[field] !== 'string') {
    errors.push({ field, message: 'Must be a string' });
    return;
  }
  const value = body[field].trim();
  if (value.length < min || value.length > max) {
    errors.push({ field, message: `Must be a string of ${min}-${max} characters` });
  } else {
    clean[field] = value;
  }
}

function finishValidation(req, res, next, errors, clean) {
  if (errors.length) return failure(res, 400, 'Validation failed', errors);
  req.body = clean;
  return next();
}

function validateIncidentUpdate(req, res, next) {
  if (!objectBody(req, res, next)) return;

  const errors = [];
  const clean = {};
  validateAllowedFields(req.body, UPDATE_FIELDS, errors);

  const fields = Object.keys(req.body).filter((field) => UPDATE_FIELDS.includes(field));
  if (!fields.length) {
    errors.push({ field: 'body', message: 'At least one editable field is required' });
  }

  for (const field of fields) {
    switch (field) {
      case 'title':
        validateText(req.body, clean, errors, field, 5, 150);
        break;
      case 'description':
        validateText(req.body, clean, errors, field, 10, 5000);
        break;
      case 'severity':
        if (!SEVERITIES.includes(req.body[field])) {
          errors.push({ field, message: `Must be one of: ${SEVERITIES.join(', ')}` });
        } else {
          clean[field] = req.body[field];
        }
        break;
      case 'category':
        if (!CATEGORIES.includes(req.body[field])) {
          errors.push({ field, message: `Must be one of: ${CATEGORIES.join(', ')}` });
        } else {
          clean[field] = req.body[field];
        }
        break;
      case 'service':
        if (!isObjectId(req.body[field])) {
          errors.push({ field, message: 'Must be a valid service ID' });
        } else {
          clean[field] = req.body[field];
        }
        break;
      case 'rootCause':
        validateText(req.body, clean, errors, field, 0, 5000);
        break;
      default:
        break;
    }
  }

  return finishValidation(req, res, next, errors, clean);
}

function validateIncidentAssignment(req, res, next) {
  if (!objectBody(req, res, next)) return;

  const errors = [];
  const clean = {};
  validateAllowedFields(req.body, ['assignedTo', 'unassign'], errors);

  const hasAssignee = Object.prototype.hasOwnProperty.call(req.body, 'assignedTo');
  const hasUnassign = Object.prototype.hasOwnProperty.call(req.body, 'unassign');
  if (hasAssignee === hasUnassign) {
    errors.push({
      field: 'body',
      message: 'Provide either an assignee ID or unassign: true',
    });
  }

  if (hasAssignee) {
    if (!isObjectId(req.body.assignedTo)) {
      errors.push({ field: 'assignedTo', message: 'Must be a valid user ID' });
    } else {
      clean.assignedTo = req.body.assignedTo;
    }
  }

  if (hasUnassign) {
    if (req.body.unassign !== true) {
      errors.push({ field: 'unassign', message: 'Must be true to unassign an incident' });
    } else {
      clean.unassign = true;
    }
  }

  return finishValidation(req, res, next, errors, clean);
}

function validateIncidentStatus(req, res, next) {
  if (!objectBody(req, res, next)) return;

  const errors = [];
  const clean = {};
  validateAllowedFields(req.body, ['status', 'resolutionNotes', 'rootCause'], errors);

  if (!STATUS_TARGETS.includes(req.body.status)) {
    errors.push({
      field: 'status',
      message: `Must be one of: ${STATUS_TARGETS.join(', ')}`,
    });
  } else {
    clean.status = req.body.status;
  }

  if (req.body.status === 'resolved') {
    validateText(req.body, clean, errors, 'resolutionNotes', 1, 5000);
    if (req.body.rootCause !== undefined) {
      validateText(req.body, clean, errors, 'rootCause', 0, 5000);
    }
  } else if (req.body.resolutionNotes !== undefined || req.body.rootCause !== undefined) {
    errors.push({
      field: 'resolutionNotes',
      message: 'Resolution details are only accepted when resolving an incident',
    });
  }

  return finishValidation(req, res, next, errors, clean);
}

function validateIncidentReopen(req, res, next) {
  if (!objectBody(req, res, next)) return;

  const errors = [];
  const clean = {};
  validateAllowedFields(req.body, ['reason'], errors);
  validateText(req.body, clean, errors, 'reason', 1, 5000);
  return finishValidation(req, res, next, errors, clean);
}

module.exports = {
  validateIncidentUpdate,
  validateIncidentAssignment,
  validateIncidentStatus,
  validateIncidentReopen,
};
