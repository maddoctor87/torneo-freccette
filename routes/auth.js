import express from 'express';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { body, validationResult } from 'express-validator';
import db from '../database.js';
import authenticateToken from '../middlewares/authenticateToken.js';
import { JWT_SECRET } from '../config/jwt.js';

const router = express.Router();

const jsonRateLimitHandler = (req, res) => {
  return res.status(429).json({
    error: 'Troppi tentativi. Riprova più tardi.'
  });
};

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: jsonRateLimitHandler,
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: jsonRateLimitHandler,
});

const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler: jsonRateLimitHandler,
});

const refreshCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict',
  path: '/',
  maxAge: 7 * 24 * 60 * 60 * 1000,
};
const isPasswordResetEmailIntegrated = false;

function createAccessToken(user) {
  const payload = {
    id: user.id,
    email: user.email,
    nickname: user.nickname,
    role: user.role,
  };
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '3h' });
}

function normalizeLoginInput(body = {}) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
  const identifier = typeof body.identifier === 'string' ? body.identifier.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (email) return { mode: 'email', value: email, password };
  if (nickname) return { mode: 'nickname', value: nickname, password };
  if (identifier.includes('@')) return { mode: 'email', value: identifier.toLowerCase(), password };
  if (identifier) return { mode: 'nickname', value: identifier, password };

  return { mode: null, value: '', password };
}

// Registrazione (solo ruoli standard lato public: sempre "player")
router.post('/register', registerLimiter, [
  body('email').trim().isEmail().withMessage('Email non valida.'),
  body('password').isLength({ min: 6 }).withMessage('La password deve contenere almeno 6 caratteri.'),
  body('nickname').trim().notEmpty().withMessage('Il nickname è obbligatorio.'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const email = req.body.email.trim().toLowerCase();
  const nickname = req.body.nickname.trim();
  const { password } = req.body;

  try {
    const hashedPassword = await bcrypt.hash(password, 10);
    const query = `INSERT INTO users (email, password, nickname, role) VALUES (?, ?, ?, ?)`;
    db.run(query, [email, hashedPassword, nickname, 'player'], function (err) {
      if (err) {
        if (err.message && err.message.includes('UNIQUE constraint failed')) {
          const field = err.message.includes('users.email') ? 'email' : 'nickname';
          return res.status(409).json({ error: `${field} già registrata.` });
        }
        return res.status(500).json({ error: 'Errore durante la registrazione.' });
      }
      return res.status(201).json({ message: 'Utente registrato con successo.' });
    });
  } catch {
    return res.status(500).json({ error: 'Errore del server.' });
  }
});

// Login
router.post('/login', loginLimiter, [
  body('password').isString().notEmpty().withMessage('Password obbligatoria.'),
  body().custom((value) => {
    const hasEmail = typeof value.email === 'string' && value.email.trim().length > 0;
    const hasNickname = typeof value.nickname === 'string' && value.nickname.trim().length > 0;
    const hasIdentifier = typeof value.identifier === 'string' && value.identifier.trim().length > 0;
    if (!hasEmail && !hasNickname && !hasIdentifier) {
      throw new Error('Inserisci email o nickname.');
    }
    return true;
  }),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const loginInput = normalizeLoginInput(req.body);
  if (!loginInput.mode || !loginInput.value) {
    return res.status(400).json({ error: 'Credenziali non valide.' });
  }

  const query = loginInput.mode === 'email'
    ? `SELECT * FROM users WHERE email = ?`
    : `SELECT * FROM users WHERE nickname = ?`;

  db.get(query, [loginInput.value], async (err, user) => {
    if (err) return res.status(500).json({ error: 'Errore del server.' });
    if (!user) return res.status(401).json({ error: 'Credenziali non valide.' });

    const isPasswordValid = await bcrypt.compare(loginInput.password, user.password);
    if (!isPasswordValid) return res.status(401).json({ error: 'Credenziali non valide.' });

    const accessToken = createAccessToken(user);
    const refreshToken = crypto.randomBytes(64).toString('hex');

    db.run(`UPDATE users SET refresh_token = ? WHERE id = ?`, [refreshToken, user.id], (updateErr) => {
      if (updateErr) return res.status(500).json({ error: 'Errore del server.' });

      return res
        .cookie('refreshToken', refreshToken, refreshCookieOptions)
        .json({
          token: accessToken,
          user: {
            id: user.id,
            email: user.email,
            nickname: user.nickname,
            role: user.role,
          }
        });
    });
  });
});

// Password reset request (non rivela se account esiste)
router.post('/forgot-password', loginLimiter, [
  body('identifier').optional().isString(),
  body('email').optional().isString(),
], (req, res) => {
  if (process.env.NODE_ENV === 'production' && !isPasswordResetEmailIntegrated) {
    return res.status(501).json({
      error: 'Reset password non disponibile: integrazione email non configurata in produzione.'
    });
  }

  const rawIdentifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
  const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  const identifier = (rawEmail || rawIdentifier || '').trim();

  if (!identifier) {
    return res.status(400).json({ error: 'Inserisci email o nickname.' });
  }

  const mode = identifier.includes('@') ? 'email' : 'nickname';
  const query = mode === 'email'
    ? 'SELECT id, email FROM users WHERE email = ?'
    : 'SELECT id, email FROM users WHERE nickname = ?';
  const value = mode === 'email' ? identifier.toLowerCase() : identifier;

  db.get(query, [value], (err, user) => {
    if (!err && user) {
      const token = crypto.randomBytes(24).toString('hex');
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      db.run(
        'UPDATE users SET password_reset_token = ?, password_reset_expires_at = ? WHERE id = ?',
        [token, expiresAt, user.id]
      );

      // TODO: integrare invio email. In dev restituiamo token per testing rapido.
      if (process.env.NODE_ENV !== 'production') {
        return res.json({
          message: 'Se l\'account esiste, riceverai istruzioni per il reset password.',
          resetToken: token,
          expiresAt,
        });
      }
    }

    return res.json({ message: 'Se l\'account esiste, riceverai istruzioni per il reset password.' });
  });
});

router.post('/reset-password', loginLimiter, [
  body('token').isString().notEmpty().withMessage('Token mancante.'),
  body('password').isLength({ min: 6 }).withMessage('La password deve contenere almeno 6 caratteri.'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const token = req.body.token.trim();
  const password = req.body.password;

  db.get(
    'SELECT id, password_reset_expires_at FROM users WHERE password_reset_token = ?',
    [token],
    async (err, user) => {
      if (err) return res.status(500).json({ error: 'Errore del server.' });
      if (!user) return res.status(400).json({ error: 'Token reset non valido.' });

      const expires = user.password_reset_expires_at ? new Date(user.password_reset_expires_at).getTime() : 0;
      if (!expires || Date.now() > expires) {
        return res.status(400).json({ error: 'Token reset scaduto.' });
      }

      try {
        const hashedPassword = await bcrypt.hash(password, 10);
        db.run(
          'UPDATE users SET password = ?, password_reset_token = NULL, password_reset_expires_at = NULL, refresh_token = NULL WHERE id = ?',
          [hashedPassword, user.id],
          (updateErr) => {
            if (updateErr) return res.status(500).json({ error: 'Errore del server.' });
            return res.json({ message: 'Password aggiornata con successo.' });
          }
        );
      } catch {
        return res.status(500).json({ error: 'Errore del server.' });
      }
    }
  );
});

// Refresh token (con rotazione refresh token)
router.post('/refresh-token', refreshLimiter, (req, res) => {
  const refreshToken = req.cookies.refreshToken;
  if (!refreshToken) return res.status(401).json({ error: 'Refresh token mancante.' });

  db.get(`SELECT * FROM users WHERE refresh_token = ?`, [refreshToken], (err, user) => {
    if (err || !user) return res.status(403).json({ error: 'Refresh token non valido.' });

    const newAccessToken = createAccessToken(user);
    const newRefreshToken = crypto.randomBytes(64).toString('hex');

    db.run(`UPDATE users SET refresh_token = ? WHERE id = ?`, [newRefreshToken, user.id], (updateErr) => {
      if (updateErr) return res.status(500).json({ error: 'Errore del server.' });

      return res
        .cookie('refreshToken', newRefreshToken, refreshCookieOptions)
        .json({
          token: newAccessToken,
          user: {
            id: user.id,
            email: user.email,
            nickname: user.nickname,
            role: user.role,
          }
        });
    });
  });
});

// Logout
// Revoca via cookie di refresh: deve funzionare anche con access token scaduto
router.post('/logout', (req, res) => {
  const refreshToken = req.cookies?.refreshToken || null;
  db.run(`UPDATE users SET refresh_token = NULL WHERE refresh_token = ?`, [refreshToken], () => {
    res.clearCookie('refreshToken', {
      path: '/',
      sameSite: 'strict',
      secure: process.env.NODE_ENV === 'production',
      httpOnly: true,
    });
    return res.status(200).json({ message: 'Logout effettuato.' });
  });
});

export default router;
