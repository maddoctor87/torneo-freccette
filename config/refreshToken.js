import jwt from 'jsonwebtoken';
import { JWT_SECRET } from './jwt.js';

/**
 * Gestisce il rinnovo dell'access token a partire da un refresh token.
 * Riutilizzabile sia dal backend principale che dal signaling server.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('sqlite3').Database} db - istanza opzionale di sqlite3, se non fornita usa req.app.get('db')
 */
export function handleRefreshToken(req, res, db) {
  const refreshToken = req.cookies?.refreshToken;
  if (!refreshToken) {
    return res.status(401).json({ error: 'Refresh token mancante.' });
  }

  const database = db || (typeof req.app?.get === 'function' ? req.app.get('db') : null);
  if (!database) {
    return res.status(500).json({ error: 'Database non disponibile.' });
  }

  database.get('SELECT * FROM users WHERE refresh_token = ?', [refreshToken], (err, user) => {
    if (err || !user) {
      return res.status(403).json({ error: 'Refresh token non valido.' });
    }

    const payload = {
      id: user.id,
      email: user.email,
      nickname: user.nickname,
      role: user.role
    };
    const newAccessToken = jwt.sign(payload, JWT_SECRET, { expiresIn: '3h' });
    return res.json({ token: newAccessToken, user: payload });
  });
}

