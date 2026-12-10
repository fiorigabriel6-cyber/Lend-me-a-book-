const jwt = require('jsonwebtoken');
const { env } = require('../config/env');
const { AppError } = require('./errorMiddleware');

function authMiddleware(req, _res, next) {
  const authorization = req.headers.authorization;
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null;

  if (!token) {
    return next(new AppError('Authentication token is required', 401, 'UNAUTHORIZED'));
  }

  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    req.user = { id: payload.sub };
    return next();
  } catch {
    return next(new AppError('Invalid or expired authentication token', 401, 'UNAUTHORIZED'));
  }
}

module.exports = { authMiddleware };
