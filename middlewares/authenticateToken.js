import { requiredBearerAuth } from './extractBearerToken.js';

export default function authenticateToken(req, res, next) {
  return requiredBearerAuth(req, res, next);
}
