import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import db from '../database.js';
import authenticateToken from '../middlewares/authenticateToken.js';
import {
  DEFAULT_FINISH_RULE,
  DEFAULT_GAME_TYPE,
  DEFAULT_START_RULE
} from '../lib/gameRules.js';
import { getAllValidStates } from '../lib/matchStatus.js';

const router = express.Router();
const TABLE = 'single_matches_v2';
const STATI = getAllValidStates();

const sanitizeText = (value, maxLen = 200) => {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
};

// Assicura la tabella flessibile per i match singoli
db.serialize(() => {
  // Crea la tabella con le colonne complete
  db.run(
    `CREATE TABLE IF NOT EXISTS ${TABLE} (
      id TEXT PRIMARY KEY,
      title TEXT,
      creator TEXT NOT NULL,
      game_type TEXT DEFAULT '501',
      best_of INTEGER DEFAULT 3,
      max_players INTEGER DEFAULT 2,
      finish_rule TEXT DEFAULT 'single-out',
      start_rule TEXT DEFAULT 'random',
      in_rule TEXT DEFAULT 'any-in',
      play_mode TEXT DEFAULT 'online',
      status TEXT DEFAULT 'postata_in_attesa',
      players TEXT DEFAULT '[]',
      settings_confirmed INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`
  );
  
  // Aggiungi le colonne mancanti se non esistono (migration)
  db.all(`PRAGMA table_info(${TABLE})`, [], (err, rows) => {
    if (err) return;
    const columnNames = (rows || []).map(r => r.name);
    const requiredColumns = {
      'in_rule': "ALTER TABLE " + TABLE + " ADD COLUMN in_rule TEXT DEFAULT 'any-in'",
      'play_mode': "ALTER TABLE " + TABLE + " ADD COLUMN play_mode TEXT DEFAULT 'online'"
    };
    
    Object.entries(requiredColumns).forEach(([col, sql]) => {
      if (!columnNames.includes(col)) {
        db.run(sql, (err) => {
          if (err && !err.message.includes('duplicate column')) {
            console.log(`Migrazione ${col}: colonna potrebbe già esistere`);
          }
        });
      }
    });
  });
});

const mapRow = (row) => ({
  ...row,
  players: row.players ? JSON.parse(row.players) : [],
  settings_confirmed: !!row.settings_confirmed,
});

// Crea un nuovo match singolo
router.post('/single-matches', authenticateToken, (req, res) => {
  const {
    title,
    gameType = DEFAULT_GAME_TYPE,
    bestOf = 3,
    maxPlayers = 2,
    finishRule = DEFAULT_FINISH_RULE,
    startRule = DEFAULT_START_RULE,
    inRule = 'any-in',
    playMode = 'online',
    settingsConfirmed = true,
  } = req.body || {};

  const id = uuidv4().slice(0, 8);
  const now = new Date().toISOString();
  const creator = req.user.nickname;
  const players = [creator];
  const status = players.length >= Number(maxPlayers) ? 'postata_avviabile' : 'postata_in_attesa';
  const safeTitle = title ? sanitizeText(title, 120) : `Match di ${creator}`;

  db.run(
    `INSERT INTO ${TABLE} (id, title, creator, game_type, best_of, max_players, finish_rule, start_rule, in_rule, play_mode, status, players, settings_confirmed, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      safeTitle,
      creator,
      gameType,
      Number(bestOf) || 3,
      Number(maxPlayers) || 2,
      finishRule,
      startRule,
      inRule,
      playMode,
      status,
      JSON.stringify(players),
      settingsConfirmed ? 1 : 0,
      now,
      now,
    ],
    function (err) {
      if (err) return res.status(500).json({ error: 'Errore creazione match.' });
      res.status(201).json({
        id,
        title: safeTitle,
        creator,
        gameType,
        bestOf: Number(bestOf) || 3,
        maxPlayers: Number(maxPlayers) || 2,
        finishRule,
        startRule,
        inRule,
        playMode,
        status,
        players,
        settingsConfirmed: !!settingsConfirmed,
        createdAt: now,
      });
    }
  );
});

// Lista match; di default solo quelli non conclusi
router.get('/single-matches', (req, res) => {
  const { status } = req.query;
  const sql =
    status === 'all'
      ? `SELECT * FROM ${TABLE} ORDER BY created_at DESC`
      : `SELECT * FROM ${TABLE} WHERE status != 'conclusa' ORDER BY created_at DESC`;
  db.all(sql, [], (err, rows) => {
    if (err) return res.status(500).json({ error: 'Errore recupero match.' });
    res.json(rows.map(mapRow));
  });
});

// Dettaglio match
router.get('/single-matches/:id', (req, res) => {
  db.get(`SELECT * FROM ${TABLE} WHERE id = ?`, [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore recupero match.' });
    if (!row) return res.status(404).json({ error: 'Match non trovato.' });
    res.json(mapRow(row));
  });
});

// Iscrizione di un giocatore
router.post('/single-matches/:id/join', authenticateToken, (req, res) => {
  const userNick = req.user.nickname;
  db.get(`SELECT * FROM ${TABLE} WHERE id = ?`, [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore recupero match.' });
    if (!row) return res.status(404).json({ error: 'Match non trovato.' });
    const players = row.players ? JSON.parse(row.players) : [];
    if (players.includes(userNick)) return res.json(mapRow(row));
    if (players.length >= row.max_players) {
      return res.status(400).json({ error: 'Match pieno.' });
    }
    players.push(userNick);
    const newStatus = players.length >= row.max_players ? 'postata_avviabile' : 'postata_in_attesa';
    db.run(
      `UPDATE ${TABLE} SET players = ?, status = ?, updated_at = ? WHERE id = ?`,
      [JSON.stringify(players), newStatus, new Date().toISOString(), req.params.id],
      function (err2) {
        if (err2) return res.status(500).json({ error: 'Errore aggiornamento match.' });
        res.json(mapRow({ ...row, players: JSON.stringify(players), status: newStatus }));
      }
    );
  });
});

// Aggiorna stato (solo creatore o admin)
router.put('/single-matches/:id/status', authenticateToken, (req, res) => {
  const { status } = req.body || {};
  if (!STATI.includes(status)) return res.status(400).json({ error: 'Stato non valido.' });
  db.get(`SELECT * FROM ${TABLE} WHERE id = ?`, [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore recupero match.' });
    if (!row) return res.status(404).json({ error: 'Match non trovato.' });
    if (row.creator !== req.user.nickname && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Non autorizzato.' });
    }
    db.run(
      `UPDATE ${TABLE} SET status = ?, updated_at = ? WHERE id = ?`,
      [status, new Date().toISOString(), req.params.id],
      function (err2) {
        if (err2) return res.status(500).json({ error: 'Errore aggiornamento stato.' });
        res.json(mapRow({ ...row, status }));
      }
    );
  });
});

// Cancella un match (solo creatore o admin)
router.delete('/single-matches/:id', authenticateToken, (req, res) => {
  db.get(`SELECT * FROM ${TABLE} WHERE id = ?`, [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore recupero match.' });
    if (!row) return res.status(404).json({ error: 'Match non trovato.' });
    if (row.creator !== req.user.nickname && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Non autorizzato.' });
    }
    db.run(`DELETE FROM ${TABLE} WHERE id = ?`, [req.params.id], function (err2) {
      if (err2) return res.status(500).json({ error: 'Errore eliminazione match.' });
      res.json({ ok: true });
    });
  });
});

export default router;
