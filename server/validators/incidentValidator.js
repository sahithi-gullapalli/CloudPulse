const { SEVERITIES, CATEGORIES } = require('../models/Incident');
const { failure } = require('../utils/apiResponse');

const ALLOWED = ['title', 'description', 'severity', 'category', 'service', 'assignedTo'];
const isObjectId = (v) => typeof v === 'string' && /^[a-f\d]{24}$/i.test(v);

function validateCreateIncident(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return failure(res, 400, 'Request body must be a JSON object');
  }

  const errors = [];
  const add = (field, message) => errors.push({ field, message });
  const clean = {};

  Object.keys(body)
    .filter((key) => !ALLOWED.includes(key))
    .forEach((key) => add(key, 'Field is not allowed'));

  const text = (field, min, max) => {
    const value = typeof body[field] === 'string' ? body[field].trim() : '';
    if (value.length < min || value.length > max) {
      add(field, `Must be a string of ${min}-${max} characters`);
    } else {
      clean[field] = value;
    }
  };

  const oneOf = (field, values) => {
    if (!values.includes(body[field])) add(field, `Must be one of: ${values.join(', ')}`);
    else clean[field] = body[field];
  };

  text('title', 5, 150);
  text('description', 10, 5000);
  oneOf('severity', SEVERITIES);
  oneOf('category', CATEGORIES);

  if (!isObjectId(body.service)) add('service', 'Must be a valid service ID');
  else clean.service = body.service;

  if (body.assignedTo !== undefined && body.assignedTo !== null) {
    if (!isObjectId(body.assignedTo)) add('assignedTo', 'Must be a valid user ID');
    else clean.assignedTo = body.assignedTo;
  }

  if (errors.length) return failure(res, 400, 'Validation failed', errors);

  req.body = clean;
  return next();
}

module.exports = validateCreateIncident;
