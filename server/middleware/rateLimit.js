const { failure } = require('../utils/apiResponse');

module.exports = function createRateLimiter({ windowMs, maxRequests }) {
  if (!Number.isInteger(windowMs) || windowMs < 1) {
    throw new Error('Rate limit window must be a positive integer');
  }
  if (!Number.isInteger(maxRequests) || maxRequests < 1) {
    throw new Error('Rate limit request count must be a positive integer');
  }

  const clients = new Map();
  let nextCleanup = 0;

  return function rateLimit(req, res, next) {
    const now = Date.now();
    if (now >= nextCleanup) {
      for (const [key, entry] of clients) {
        if (entry.resetAt <= now) clients.delete(key);
      }
      nextCleanup = now + windowMs;
    }

    const key = req.ip || req.socket.remoteAddress || 'unknown';
    let entry = clients.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      clients.set(key, entry);
    }

    if (entry.count >= maxRequests) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
      return failure(res, 429, 'Too many requests. Please try again later.');
    }

    entry.count += 1;
    return next();
  };
};
