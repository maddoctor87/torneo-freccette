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

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
});
const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
});

// Registrazione (solo ruoli standard lato public: sempre "player")
router.post('/register', registerLimiter, [
  body('email').isEmail().withMessage('Email non valida.'),
  body('password').isLength({ min: 6 }).withMessage('La password deve contenere almeno 6 caratteri.'),
  body('nickname').notEmpty().withMessage('Il nickname è obbligatorio.'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  const { email, password, nickname } = req.body;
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
      res.status(201).json({ message: 'Utente registrato con successo.' });
    });
  } catch (err) {
    res.status(500).json({ error: 'Errore del server.' });
  }
});

// Login
router.post('/login', loginLimiter, async (req, res) => {
  const { email, password, nickname } = req.body;
  
  // Permetti login con email O nickname
  const loginField = email || nickname;
  const query = email 
    ? `SELECT * FROM users WHERE email = ?`
    : `SELECT * FROM users WHERE nickname = ?`;
  
  db.get(query, [loginField], async (err, user) => {
    if (err) return res.status(500).json({ error: 'Errore del server.' });
    if (!user) return res.status(401).json({ error: 'Credenziali non valide.' });
    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) return res.status(401).json({ error: 'Credenziali non valide.' });

    const payload = { id: user.id, email: user.email, nickname: user.nickname, role: user.role };
    const accessToken = jwt.sign(payload, JWT_SECRET, { expiresIn: '3h' });
    const refreshToken = crypto.randomBytes(64).toString('hex');

    db.run(`UPDATE users SET refresh_token = ? WHERE id = ?`, [refreshToken, user.id], (err) => {
      if (err) return res.status(500).json({ error: 'Errore del server.' });

      res
        .cookie('refreshToken', refreshToken, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'strict',
          maxAge: 7 * 24 * 60 * 60 * 1000,
        })
        .json({ token: accessToken, user: payload });
    });
  });
});

// Refresh token
router.post('/refresh-token', refreshLimiter, (req, res) => {
  const refreshToken = req.cookies.refreshToken;
  if (!refreshToken) return res.status(401).json({ error: 'Refresh token mancante.' });

  db.get(`SELECT * FROM users WHERE refresh_token = ?`, [refreshToken], (err, user) => {
    if (err || !user) return res.status(403).json({ error: 'Refresh token non valido.' });

    const payload = { id: user.id, email: user.email, nickname: user.nickname, role: user.role };
    const newAccessToken = jwt.sign(payload, JWT_SECRET, { expiresIn: '3h' });

    res.json({ token: newAccessToken, user: payload });
  });
});

// Logout
router.post('/logout', authenticateToken, (req, res) => {
  db.run(`UPDATE users SET refresh_token = NULL WHERE id = ?`, [req.user.id], (err) => {
    res.clearCookie('refreshToken');
    res.status(200).json({ message: 'Logout effettuato.' });
  });
});

export default router;
