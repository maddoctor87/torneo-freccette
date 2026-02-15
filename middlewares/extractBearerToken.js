import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../config/jwt.js';

/**
 * Estrae il token Bearer dall'header Authorization.
 * Restituisce null se mancante o malformato.
 */
export function extractBearerToken(req) {
  if (!req || !req.headers) return null;
  const header = req.headers.authorization || req.headers.Authorization || '';
  if (typeof header !== 'string') return null;
  const value = header.trim();
  if (!value.toLowerCase().startsWith('bearer ')) return null;
  const parts = value.split(' ');
  return parts[1] || null;
}

/**
 * Verifica e decodifica il token JWT.
 * Restituisce il payload oppure null se non valido.
 */
export function validateBearerToken(token) {
  if (!token) return null;
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

/**
 * Middleware Express che richiede un Bearer token valido.
 * Aggiunge il payload JWT a req.user.
 */
export function requiredBearerAuth(req, res, next) {
  const token = extractBearerToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Token mancante.' });
  }
  const user = validateBearerToken(token);
  if (!user) {
    return res.status(403).json({ error: 'Token non valido.' });
  }
  req.user = user;
  return next();
}

