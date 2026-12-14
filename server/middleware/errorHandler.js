const { failure } = require('../utils/apiResponse');

const UNAVAILABLE = [
  'MongoNetworkError',
  'MongoServerSelectionError',
  'MongoNotConnectedError',
  'MongoTopologyClosedError',
  'MongoServerClosedError',
  'MongooseServerSelectionError',
];

module.exports = function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  if (err.type === 'entity.parse.failed') {
    return failure(res, 400, 'Malformed JSON body');
  }
  if (err.type === 'entity.too.large') {
    return failure(res, 413, 'Request body is too large');
  }
  if (err.name === 'ValidationError') {
    const errors = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message }));
    return failure(res, 400, 'Validation failed', errors);
  }
  if (err.name === 'CastError') {
    return failure(res, 400, 'Invalid value', [{ field: err.path, message: 'Invalid format' }]);
  }
  if (err.code === 11000) {
    return failure(res, 409, 'Duplicate record');
  }

  if (
    UNAVAILABLE.includes(err.name)
    || /buffering timed out|topology is closed|client must be connected/i.test(err.message || '')
  ) {
    return failure(res, 503, 'Database unavailable, please try again');
  }

  console.error(err);
  return failure(res, 500, 'Internal server error');
};
