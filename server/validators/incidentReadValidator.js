const { failure } = require('../utils/apiResponse');

function validateIncidentId(req, res, next) {
  if (!/^[a-f\d]{24}$/i.test(req.params.id || '')) {
    return failure(res, 400, 'Invalid incident ID', [
      { field: 'id', message: 'Must be a valid incident ID' },
    ]);
  }
  return next();
}

module.exports = { validateIncidentId };
