import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import http from 'http';
import https from 'https';
import express from 'express';
import helmet from 'helmet';
import { Server } from 'socket.io';
import sqlite3 from 'sqlite3';
import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../config/jwt.js';
import {
  DEFAULT_GAME_TYPE,
  DEFAULT_START_RULE,
  getStartScore,
  resolveFinishRule,
  resolveInRule,
  resolveStartRule
} from '../lib/gameRules.js';

// Percorsi certificati Let's Encrypt (configurabili via env)
const keyPath = process.env.SSL_KEY_PATH || '/etc/letsencrypt/live/mad-dev.ddns.net/privkey.pem';
const certPath = process.env.SSL_CERT_PATH || '/etc/letsencrypt/live/mad-dev.ddns.net/fullchain.pem';

let server;
let usingHttps = false;

const DATA_DIR = path.join(process.cwd(), 'data', 'single-matches');
const DB_PATH = path.join(DATA_DIR, 'matches.db');
const AV_DIR = path.join(DATA_DIR, 'av');
const LOG_DIR = path.join(DATA_DIR, 'logs');
const USERS_DB_PATH = path.join(process.cwd(), 'users.db');
const SECRET_KEY = JWT_SECRET;
const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS || 'https://mad-dev.ddns.net,http://localhost:5173').split(',').map(o => o.trim()).filter(Boolean);

// Room id hardening: evita path traversal e input arbitrari (file/log/db keys)
const ROOM_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
function normalizeRoomId(value) {
  return typeof value === 'string' ? value.trim() : '';
}
function isValidRoomId(value) {
  const room = normalizeRoomId(value);
  return ROOM_ID_RE.test(room);
}

// Express per API REST
const app = express();
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));
app.use(express.json());

const publishedMatches = []; // [{ id, roomName, creator, maxPlayers, createdAt, playersCount }]
const completedMatches = []; // [{ id, roomName, creator, winner, legs, finishedAt }]
const rooms = {};
const dashboardChat = []; // { nickname, message, timestamp }
const dashboardSystem = []; // { type, nickname, message, timestamp }
const privateChats = new Map(); // key => [{ from, to, message, timestamp }]
const onlineSocketsByUserId = new Map(); // userId => Set(socketId)
const onlineUsersByUserId = new Set(); // userId => true (debounced presence)
const offlineTimersByUserId = new Map(); // userId => Timeout
const lastLoginNotifyAtByUserId = new Map(); // userId => epoch ms
let storageDb;
let usersDb;
let ioGlobal;

const LOG_WRITE_DEBOUNCE_MS = 800; // Aumentato per RPi: accumula più scritture prima di salvare
const STATS_EMIT_DEBOUNCE_MS = 300; // Debounce per match-stats emit: evita troppi update da RPi
const MATCHES_UPDATE_DEBOUNCE_MS = 500; // Debounce per matches-updated emit
const ROOM_CLEANUP_INTERVAL_MS = 5 * 60 * 1000; // Cleanup rooms ogni 5 minuti
const ROOM_INACTIVE_TIMEOUT_MS = 30 * 60 * 1000; // Elimina rooms inattive da 30 minuti
const pendingLogWrites = new Map();
const pendingStatsEmits = new Map(); // { room: { timer, pending } }
const pendingMatchesUpdate = { timer: null, pending: false }; // Debounce matches-updated
const queryCache = new Map(); // Semplice cache per queries frequenti

const PM_MAX_MESSAGE_LEN = 300;
const PM_MAX_HISTORY = 200;
const PM_HISTORY_SLICE = 50;

const OFFLINE_GRACE_MS_RAW = Number.parseInt(process.env.ONLINE_OFFLINE_GRACE_MS || '12000', 10);
const LOGIN_NOTIFY_COOLDOWN_MS_RAW = Number.parseInt(process.env.LOGIN_NOTIFY_COOLDOWN_MS || '120000', 10);
const LOGIN_NOTIFY_STARTUP_SUPPRESS_MS_RAW = Number.parseInt(process.env.LOGIN_NOTIFY_STARTUP_SUPPRESS_MS || '0', 10);
const OFFLINE_GRACE_MS = Number.isFinite(OFFLINE_GRACE_MS_RAW) ? OFFLINE_GRACE_MS_RAW : 12000;
const LOGIN_NOTIFY_COOLDOWN_MS = Number.isFinite(LOGIN_NOTIFY_COOLDOWN_MS_RAW) ? LOGIN_NOTIFY_COOLDOWN_MS_RAW : 120000;
const LOGIN_NOTIFY_STARTUP_SUPPRESS_MS = Number.isFinite(LOGIN_NOTIFY_STARTUP_SUPPRESS_MS_RAW) ? LOGIN_NOTIFY_STARTUP_SUPPRESS_MS_RAW : 5000;
const startedAt = Date.now();

function normalizeNickname(value) {
  return typeof value === 'string' ? value.trim().slice(0, 50) : '';
}

function pmKey(a, b) {
  const aa = normalizeNickname(a);
  const bb = normalizeNickname(b);
  return [aa, bb].sort((x, y) => x.localeCompare(y)).join('|');
}

function setUserOnlineInDb(userId, online, done) {
  if (!usersDb || userId === null || userId === undefined) return;
  usersDb.run('UPDATE users SET online = ? WHERE id = ?', [online ? 1 : 0, userId], (err) => {
    if (err) {
      console.warn('Errore aggiornamento online users:', err.message);
    }
    if (typeof done === 'function') done();
  });
}

function emitDashboardSystem(entry) {
  if (!entry || typeof entry !== 'object') return;
  dashboardSystem.push(entry);
  if (dashboardSystem.length > 200) dashboardSystem.splice(0, dashboardSystem.length - 200);
  ioGlobal?.to('dashboard-chat').emit('dashboard-system-message', entry);
}

function cancelOfflineTimer(userId) {
  const key = String(userId);
  const timer = offlineTimersByUserId.get(key);
  if (!timer) return;
  clearTimeout(timer);
  offlineTimersByUserId.delete(key);
}

function scheduleUserOffline(userId) {
  const key = String(userId);
  if (!onlineUsersByUserId.has(key)) return;
  if (offlineTimersByUserId.has(key)) return;
  const timer = setTimeout(() => {
    offlineTimersByUserId.delete(key);
    const sockets = onlineSocketsByUserId.get(key);
    if (sockets && sockets.size > 0) return;
    onlineSocketsByUserId.delete(key);
    onlineUsersByUserId.delete(key);
    setUserOnlineInDb(userId, false, () => ioGlobal?.emit('online-users-updated'));
  }, OFFLINE_GRACE_MS);
  offlineTimersByUserId.set(key, timer);
}

function maybeNotifyLogin(userId, nickname) {
  const key = String(userId);
  const safeNick = normalizeNickname(nickname);
  if (!safeNick) return;
  const now = Date.now();
  if (now - startedAt < LOGIN_NOTIFY_STARTUP_SUPPRESS_MS) return;
  const last = lastLoginNotifyAtByUserId.get(key) || 0;
  if (now - last < LOGIN_NOTIFY_COOLDOWN_MS) return;
  lastLoginNotifyAtByUserId.set(key, now);
  emitDashboardSystem({
    type: 'login',
    nickname: safeNick,
    message: `${safeNick} è entrato`,
    timestamp: new Date().toISOString()
  });
}

function registerOnlineSocket(userId, socketId, nickname) {
  const key = String(userId);
  cancelOfflineTimer(userId);
  const existing = onlineSocketsByUserId.get(key) || new Set();
  const wasEmpty = existing.size === 0;
  const wasOffline = !onlineUsersByUserId.has(key);
  existing.add(socketId);
  onlineSocketsByUserId.set(key, existing);
  // Mantieni il DB coerente: al primo socket attivo, segna online anche se "debounced-online".
  if (wasEmpty) setUserOnlineInDb(userId, true, () => ioGlobal?.emit('online-users-updated'));
  if (wasOffline) {
    onlineUsersByUserId.add(key);
    maybeNotifyLogin(userId, nickname);
  }
}

function unregisterOnlineSocket(userId, socketId) {
  const key = String(userId);
  const existing = onlineSocketsByUserId.get(key);
  if (!existing) return;
  existing.delete(socketId);
  if (existing.size === 0) {
    onlineSocketsByUserId.delete(key);
    scheduleUserOffline(userId);
  }
}

// Utility per normalizzare record (identità per payload in memoria)
const mapRowLike = (row) => row;

function updatePublishedCount(room) {
  const idx = publishedMatches.findIndex(m => m.id === room || m.roomName === room);
  if (idx !== -1) {
    publishedMatches[idx].playersCount = rooms[room]?.players?.length || 0;
  }
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(AV_DIR)) fs.mkdirSync(AV_DIR, { recursive: true });
  if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
}

function initStorage() {
  ensureDataDir();
  sqlite3.verbose();
  storageDb = new sqlite3.Database(DB_PATH);
  storageDb.serialize(() => {
    // Modalità WAL per ridurre i burst di scrittura e migliorare la concorrenza
    storageDb.get('PRAGMA journal_mode=WAL', (err, row) => {
      if (err) {
        console.error('WAL storageDb failed:', err.message);
      } else {
        const mode = row && (row.journal_mode || row.journal || Object.values(row)[0]);
        console.log('storageDb journal_mode:', mode);
      }
    });
    storageDb.run('PRAGMA synchronous=NORMAL');
    storageDb.run('PRAGMA busy_timeout=5000');
    storageDb.run('PRAGMA wal_autocheckpoint=1000');
    storageDb.run(
      `CREATE TABLE IF NOT EXISTS match_states (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        finished INTEGER DEFAULT 0,
        updated_at TEXT,
        players_count INTEGER,
        status TEXT
      )`
    );
    // In caso di tabella già esistente, aggiungi le colonne se mancano (ignora errori)
    storageDb.run(`ALTER TABLE match_states ADD COLUMN players_count INTEGER`, () => {});
    storageDb.run(`ALTER TABLE match_states ADD COLUMN status TEXT`, () => {});
  });
  // DB utenti per rating
  usersDb = new sqlite3.Database(USERS_DB_PATH);
  usersDb.serialize(() => {
    // Anche il DB utenti va in WAL per attenuare i picchi di I/O
    usersDb.get('PRAGMA journal_mode=WAL', (err, row) => {
      if (err) {
        console.error('WAL usersDb failed:', err.message);
      } else {
        const mode = row && (row.journal_mode || row.journal || Object.values(row)[0]);
        console.log('usersDb journal_mode:', mode);
      }
    });
    usersDb.run('PRAGMA synchronous=NORMAL');
    usersDb.run('PRAGMA busy_timeout=5000');
    usersDb.run('PRAGMA wal_autocheckpoint=1000');

    // Aggiungi colonna online in modo idempotente
    usersDb.all('PRAGMA table_info(users)', (err, cols) => {
      if (err) {
        console.error('Errore PRAGMA table_info(users):', err.message);
        // Anche se fallisce, prosegui con le altre inizializzazioni
        usersDb.run('UPDATE users SET online = 0', [], () => {});
        initUserRatingTables();
        return;
      }
      const hasOnline = Array.isArray(cols) && cols.some(c => c.name === 'online');
      const afterOnlineReady = () => {
        // Fonte di verità: se il signaling riparte, nessuna connessione è attiva → resetta online.
        usersDb.run('UPDATE users SET online = 0', [], () => {});
        initUserRatingTables();
      };
      if (!hasOnline) {
        usersDb.run('ALTER TABLE users ADD COLUMN online INTEGER DEFAULT 0', (alterErr) => {
          if (alterErr) {
            console.error('Errore aggiunta colonna online:', alterErr.message);
          }
          afterOnlineReady();
        });
      } else {
        afterOnlineReady();
      }
    });
  });
}

function initUserRatingTables() {
  if (!usersDb) return;
  // Tabelle rating globale
  usersDb.run(
    `CREATE TABLE IF NOT EXISTS user_ratings (
      user_id INTEGER UNIQUE,
      nickname TEXT UNIQUE,
      sr_301 REAL DEFAULT 1500,
      sr_501 REAL DEFAULT 1500,
      matches_301 INTEGER DEFAULT 0,
      matches_501 INTEGER DEFAULT 0,
      updated_at TEXT
    )`
  );
  usersDb.run(
    `CREATE TABLE IF NOT EXISTS user_stats (
      nickname TEXT UNIQUE,
      total_points INTEGER DEFAULT 0,
      total_darts INTEGER DEFAULT 0,
      points_first9 INTEGER DEFAULT 0,
      darts_first9 INTEGER DEFAULT 0,
      matches INTEGER DEFAULT 0,
      updated_at TEXT
    )`
  );
  // Seasons rating (metadati, condivisi con il backend principale)
  usersDb.run(
    `CREATE TABLE IF NOT EXISTS rating_seasons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT,
      status TEXT DEFAULT 'active',
      started_at TEXT,
      ended_at TEXT,
      planned_start_date TEXT,
      duration_months INTEGER
    )`
  );
  usersDb.run(
    `CREATE TABLE IF NOT EXISTS rating_season_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      season_id INTEGER NOT NULL,
      nickname TEXT NOT NULL,
      sr_301 REAL,
      sr_501 REAL,
      matches_301 INTEGER,
      matches_501 INTEGER,
      overall REAL,
      rank_overall INTEGER,
      created_at TEXT,
      FOREIGN KEY (season_id) REFERENCES rating_seasons(id)
    )`
  );
  usersDb.run(
    `CREATE TABLE IF NOT EXISTS user_season_ratings (
      season_id INTEGER NOT NULL,
      nickname TEXT NOT NULL,
      sr_301 REAL DEFAULT 1500,
      sr_501 REAL DEFAULT 1500,
      matches_301 INTEGER DEFAULT 0,
      matches_501 INTEGER DEFAULT 0,
      updated_at TEXT,
      PRIMARY KEY (season_id, nickname),
      FOREIGN KEY (season_id) REFERENCES rating_seasons(id)
    )`
  );
  usersDb.run(
    `CREATE TABLE IF NOT EXISTS user_season_stats (
      season_id INTEGER NOT NULL,
      nickname TEXT NOT NULL,
      total_points INTEGER DEFAULT 0,
      total_darts INTEGER DEFAULT 0,
      points_first9 INTEGER DEFAULT 0,
      darts_first9 INTEGER DEFAULT 0,
      matches INTEGER DEFAULT 0,
      updated_at TEXT,
      PRIMARY KEY (season_id, nickname),
      FOREIGN KEY (season_id) REFERENCES rating_seasons(id)
    )`
  );
}

function getActiveSeasonId(cb) {
  if (!usersDb) return cb(null, null);
  usersDb.get(
    "SELECT id, planned_start_date, duration_months, started_at FROM rating_seasons WHERE status = 'active' ORDER BY started_at DESC LIMIT 1",
    [],
    (err, row) => {
      if (err) return cb(err);
      if (!row) return cb(null, null);
      const now = new Date();
      let start = null;
      if (row.planned_start_date) {
        const d = new Date(row.planned_start_date);
        if (!Number.isNaN(d.getTime())) start = d;
      }
      if (!start && row.started_at) {
        const d2 = new Date(row.started_at);
        if (!Number.isNaN(d2.getTime())) start = d2;
      }
      if (!start || now < start) {
        return cb(null, null);
      }
      if (Number.isFinite(row.duration_months) && row.duration_months > 0) {
        const end = new Date(start);
        end.setMonth(end.getMonth() + row.duration_months);
        if (now >= end) {
          return cb(null, null);
        }
      }
      cb(null, row.id);
    }
  );
}

function emitMatchesUpdate() {
  // Debounce emit matches-updated per evitare troppi aggiornamenti alla dashboard
  if (pendingMatchesUpdate.timer) {
    pendingMatchesUpdate.pending = true;
    return;
  }
  pendingMatchesUpdate.timer = setTimeout(() => {
    pendingMatchesUpdate.timer = null;
    if (pendingMatchesUpdate.pending && ioGlobal) {
      ioGlobal.emit('matches-updated');
      pendingMatchesUpdate.pending = false;
      // Se ci sono altri update pending, restrigger il debounce
      if (pendingMatchesUpdate.pending) {
        emitMatchesUpdate();
      }
    }
  }, MATCHES_UPDATE_DEBOUNCE_MS);
}

// Rimuove match archiviati più vecchi di 30 giorni
function pruneOldMatches() {
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  if (storageDb) {
    // Pulisci solo i match CONCLUSI più vecchi di 30 giorni
    storageDb.all('SELECT id, finished FROM match_states WHERE updated_at < ?', [cutoff], (err, rows) => {
      if (err) {
        console.warn('Errore lettura match obsoleti:', err.message);
        return;
      }
      (rows || []).forEach(row => {
        if (!row.finished) {
          // Non eliminare match ancora aperti: devono sparire solo se cancellati esplicitamente
          return;
        }
        const id = row.id;
        storageDb.run('DELETE FROM match_states WHERE id = ?', [id]);
        removeAvFile(id);
        removeLogFile(id);
        const idx = publishedMatches.findIndex(m => m.id === id || m.roomName === id);
        if (idx !== -1) publishedMatches.splice(idx, 1);
        const cidx = completedMatches.findIndex(m => m.id === id || m.roomName === id);
        if (cidx !== -1) completedMatches.splice(cidx, 1);
        delete rooms[id];
      });
    });
  }
}

function addPublishedEntry(room, state) {
  if (!state || state.matchEnded || state.isTournamentMatch || !state.settings?.settingsConfirmed) return;
  const already = publishedMatches.find(m => m.id === room || m.roomName === room);
  if (already) return;
  publishedMatches.push({
    id: room,
    roomName: room,
    creator: state.creator || state.players?.[0] || 'player1',
    maxPlayers: state.maxPlayers || state.settings?.maxPlayers || 2,
    createdAt: state.createdAt || new Date().toISOString(),
    playersCount: state.players?.length || 0
  });
  state.published = true;
  // Invalida cache quando c'è un cambio
  queryCache.delete('single-matches-list');
}

function ensureAvFile(room) {
  ensureDataDir();
  const file = path.join(AV_DIR, `${room}.json`);
  if (!fs.existsSync(file)) {
    const avDefaults = {
      audioEnabled: false,
      videoEnabled: true,
      selectedMic: '',
      selectedCam: ''
    };
    fs.writeFileSync(file, JSON.stringify(avDefaults, null, 2));
  }
}

function removeAvFile(room) {
  const file = path.join(AV_DIR, `${room}.json`);
  if (fs.existsSync(file)) {
    fs.unlinkSync(file);
  }
}

function getLogPath(room) {
  return path.join(LOG_DIR, `${room}.json`);
}

function cancelPendingLogWrite(room) {
  const entry = pendingLogWrites.get(room);
  if (!entry) return;
  if (entry.timer) clearTimeout(entry.timer);
  pendingLogWrites.delete(room);
}

function flushLogWrite(room) {
  const entry = pendingLogWrites.get(room);
  if (!entry) return;
  if (entry.writing) {
    entry.pending = true;
    return;
  }
  const state = rooms[room];
  if (!state?.log) {
    pendingLogWrites.delete(room);
    return;
  }
  entry.pending = false;
  entry.writing = true;
  ensureDataDir();
  const file = getLogPath(room);
  let payload;
  try {
    payload = JSON.stringify(state.log);
  } catch (err) {
    entry.writing = false;
    console.warn('Errore serializzazione log:', room, err?.message || err);
    return;
  }
  fs.writeFile(file, payload, (err) => {
    entry.writing = false;
    if (err) console.warn('Errore scrittura log:', room, err.message);
    if (entry.pending) {
      if (!entry.timer) {
        entry.timer = setTimeout(() => {
          entry.timer = null;
          flushLogWrite(room);
        }, LOG_WRITE_DEBOUNCE_MS);
      }
      return;
    }
    if (!entry.timer) pendingLogWrites.delete(room);
  });
}

function emitStatsDebounced(room, state) {
  // Debounce match-stats emit per evitare troppi update da RPi
  if (!ioGlobal) return;
  const existing = pendingStatsEmits.get(room);
  if (existing) {
    existing.pending = true;
    return; // Già in attesa, salt skip
  }
  pendingStatsEmits.set(room, {
    timer: setTimeout(() => {
      const entry = pendingStatsEmits.get(room);
      if (!entry) return;
      const currentState = rooms[room];
      if (currentState) {
        ioGlobal.to(room).emit('match-stats', {
          room,
          stats: currentState.statsLive || {}
        });
      }
      pendingStatsEmits.delete(room);
    }, STATS_EMIT_DEBOUNCE_MS),
    pending: false
  });
}

function persistLog(room) {
  const state = rooms[room];
  if (!state?.log) return;
  const existing = pendingLogWrites.get(room);
  if (existing) {
    existing.pending = true;
    if (!existing.timer && !existing.writing) {
      existing.timer = setTimeout(() => {
        existing.timer = null;
        flushLogWrite(room);
      }, LOG_WRITE_DEBOUNCE_MS);
    }
    return;
  }
  pendingLogWrites.set(room, {
    timer: setTimeout(() => {
      const entry = pendingLogWrites.get(room);
      if (entry) entry.timer = null;
      flushLogWrite(room);
    }, LOG_WRITE_DEBOUNCE_MS),
    writing: false,
    pending: true
  });
}

function removeLogFile(room) {
  cancelPendingLogWrite(room);
  const file = getLogPath(room);
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

function cleanupInactiveRooms() {
  const now = Date.now();
  const toDelete = [];
  
  for (const [roomId, state] of Object.entries(rooms)) {
    // Elimina solo se match concluso E inattivo da 30 min
    if (state?.matchEnded && state?.lastActivityTime && (now - state.lastActivityTime) > ROOM_INACTIVE_TIMEOUT_MS) {
      toDelete.push(roomId);
    }
  }
  
  if (toDelete.length > 0) {
    console.log(`[Cleanup] Eliminando ${toDelete.length} rooms inattive`);
    toDelete.forEach(roomId => {
      removeLogFile(roomId);
      delete rooms[roomId];
      pendingLogWrites.delete(roomId);
      pendingStatsEmits.delete(roomId);
    });
  }
}

function computeStatus(state) {
  if (!state?.settings?.settingsConfirmed) return 'creata';
  if (state.matchEnded) return 'conclusa';
  if (state.matchStarted) return 'in_corso';
  const playersCount = state.players?.length || 0;
  const maxPlayers = state.maxPlayers || state.settings?.maxPlayers || 2;
  if (playersCount < maxPlayers) return 'postata_in_attesa';
  // Giocatori completi: se non è stato deciso chi inizia, fase "sorteggio"
  if (!state.settings?.startWinner) return 'sorteggio';
  return 'postata_avviabile';
}


function isDoubleThrow(throwObj, scoredVal) {
  const multiplier = Number(throwObj?.multiplier);
  const val = Number(scoredVal);
  if (!Number.isFinite(val) || val <= 0) return false;
  if (val === 50) return true;
  return Number.isFinite(multiplier) && multiplier === 2;
}

function ensureInState(state) {
  const inRule = resolveInRule(state?.settings?.gameType, state?.settings?.inRule);
  const players = state?.players || [];
  const defaultOpen = inRule !== 'double-in' || !!state?.matchStarted;
  if (!state.inState || typeof state.inState !== 'object') {
    state.inState = {};
  }
  players.forEach(p => {
    if (typeof state.inState[p] === 'undefined') state.inState[p] = defaultOpen;
  });
}

function getOrderedPlayers(state) {
  if (!state) return [];
  const roles = state.playerRoles || {};
  const ordered = [];
  if (roles.player1) ordered.push(roles.player1);
  if (roles.player2 && roles.player2 !== roles.player1) ordered.push(roles.player2);
  const rest = (state.players || []).filter(p => !ordered.includes(p));
  return Array.from(new Set([...ordered, ...rest].filter(Boolean)));
}

function normalizePlayers(state) {
  if (!state) return [];
  const ordered = getOrderedPlayers(state);
  if (ordered.length > 0) {
    state.players = ordered;
  } else if (!Array.isArray(state.players)) {
    state.players = [];
  }
  return state.players || [];
}

function isLocalRoom(state) {
  const mode = state?.settings?.playMode || state?.playMode || null;
  return mode === 'local';
}

function hasAssignedReferee(state) {
  return !!state?.playerRoles?.arbitro;
}

function isOnsiteController(state, nickname) {
  if (!nickname) return false;
  const referee = state?.playerRoles?.arbitro;
  return nickname === state?.creator || (referee && nickname === referee);
}

function ensureTurnBuffer(state, player) {
  if (!state) return;
  if (state.turnBuffer && state.turnBuffer.player === player) return;
  ensureInState(state);
  const opened = !!state.inState?.[player];
  state.turnBuffer = {
    player,
    startScore: state.scores?.[player],
    scoredSoFar: 0,
    throws: [],
    openedAtStart: opened
  };
  if (!Number.isFinite(state.turnStartTime)) {
    state.turnStartTime = Date.now();
  }
}

function finalizeTurn(room, state, options = {}) {
  if (!state?.log || !state.turnBuffer) return null;
  const buffer = state.turnBuffer;
  const throws = Array.isArray(options.overrideThrows)
    ? options.overrideThrows
    : (Array.isArray(buffer.throws) ? buffer.throws : []);
  if (!throws.length) return null;
  const scored = Number.isFinite(options.overrideScored)
    ? options.overrideScored
    : (buffer.scoredSoFar || 0);
  const remaining = Number.isFinite(options.overrideRemaining)
    ? options.overrideRemaining
    : state.scores?.[buffer.player];
  const now = Date.now();
  const completedLegs = state.legs ? Object.values(state.legs).reduce((a, b) => a + (b || 0), 0) : 0;
  const legNumber = completedLegs + 1;
  const summary = {
    player: buffer.player,
    scored,
    throws,
    remaining,
    turnDurationMs: state.turnStartTime ? now - state.turnStartTime : 0,
    leg: legNumber,
    timestamp: new Date().toISOString(),
    legsProgress: `${completedLegs}/${state.settings?.bestOf || 1}`
  };
  state.log.turns.push(summary);
  persistLog(room);
  // Aggiorna stats live per questo turno (server-side) ed emette match-stats
  try {
    if (!state.statsLive) state.statsLive = {};
    const player = summary.player;
    const throwsArr = Array.isArray(summary.throws) ? summary.throws : [];
    const turnTotal = Number(summary.scored) || 0;
    const dartsInTurn = throwsArr.length > 0 ? throwsArr.length : (turnTotal > 0 ? 3 : 0);
    const mode = (state.settings?.gameType || '').includes('301') ? '301' : '501';
    const prev = state.statsLive[player] || {
      totalPoints: 0,
      totalDarts: 0,
      avg: 0,
      first9: 0,
      first9Points: 0,
      first9Darts: 0,
      highest: 0,
      mode
    };
    const totalPoints = prev.totalPoints + turnTotal;
    const totalDarts = prev.totalDarts + dartsInTurn;
    let first9Points = prev.first9Points;
    let first9Darts = prev.first9Darts;
    if (dartsInTurn > 0 && first9Darts < 9) {
      const remaining = 9 - first9Darts;
      const take = Math.min(remaining, dartsInTurn);
      const perDart = dartsInTurn > 0 ? (turnTotal / dartsInTurn) : 0;
      first9Points += perDart * take;
      first9Darts += take;
    }
    const avg = totalDarts > 0 ? (totalPoints / totalDarts) * 3 : 0;
    const first9 = first9Darts > 0 ? (first9Points / first9Darts) * 3 : 0;
    state.statsLive[player] = {
      totalPoints,
      totalDarts,
      avg,
      first9,
      first9Points,
      first9Darts,
      highest: Math.max(prev.highest || 0, turnTotal),
      mode
    };
    if (ioGlobal) {
      // Usa debounce per evitare troppe emissioni su RPi
      emitStatsDebounced(room, state);
    }
  } catch {
    // Non bloccare il flusso partita se fallisce il calcolo stats live
  }
  if (ioGlobal) ioGlobal.to(room).emit('turn-complete', summary);
  return summary;
}

// --- Rating helpers (Elo semplificato, per modalità 301/501) ---
function ensureUserRating(nickname, cb) {
  if (!usersDb) return cb(null, null);
  usersDb.get('SELECT * FROM user_ratings WHERE nickname = ?', [nickname], (err, row) => {
    if (err) return cb(err);
    if (row) return cb(null, row);
    // create default row
    usersDb.run(
      `INSERT OR IGNORE INTO user_ratings (nickname, sr_301, sr_501, matches_301, matches_501, updated_at)
       VALUES (?, 1500, 1500, 0, 0, ?)`,
      [nickname, new Date().toISOString()],
      (insertErr) => {
        if (insertErr) return cb(insertErr);
        usersDb.get('SELECT * FROM user_ratings WHERE nickname = ?', [nickname], (err2, newRow) => cb(err2, newRow));
      }
    );
  });
}

function ensureSeasonRating(seasonId, nickname, cb) {
  if (!usersDb) return cb(null, null);
  if (!seasonId || !nickname) return cb(new Error('seasonId o nickname mancanti'));
  usersDb.get(
    'SELECT * FROM user_season_ratings WHERE season_id = ? AND nickname = ?',
    [seasonId, nickname],
    (err, row) => {
      if (err) return cb(err);
      if (row) return cb(null, row);
      const now = new Date().toISOString();
      usersDb.run(
        `INSERT OR IGNORE INTO user_season_ratings (season_id, nickname, sr_301, sr_501, matches_301, matches_501, updated_at)
         VALUES (?, ?, 1500, 1500, 0, 0, ?)`,
        [seasonId, nickname, now],
        (insertErr) => {
          if (insertErr) return cb(insertErr);
          usersDb.get(
            'SELECT * FROM user_season_ratings WHERE season_id = ? AND nickname = ?',
            [seasonId, nickname],
            (err2, newRow) => cb(err2, newRow)
          );
        }
      );
    }
  );
}

function updateRating(mode, playerA, playerB, scoreA, scoreB, bestOf) {
  return new Promise((resolve) => {
    ensureUserRating(playerA, (errA, raRow) => {
      ensureUserRating(playerB, (errB, rbRow) => {
        if (errA || errB) return resolve();
        const key = mode === '301' ? 'sr_301' : 'sr_501';
        const matchesKey = mode === '301' ? 'matches_301' : 'matches_501';
        const Ra = raRow?.[key] ?? 1500;
        const Rb = rbRow?.[key] ?? 1500;
        const KaBase = (raRow?.[matchesKey] ?? 0) < 10 ? 48 : 32;
        const KbBase = (rbRow?.[matchesKey] ?? 0) < 10 ? 48 : 32;
        const weight = bestOf === 3 ? 0.85 : bestOf === 7 ? 1.1 : 1.0;
        const Ea = 1 / (1 + Math.pow(10, (Rb - Ra) / 400));
        const Eb = 1 / (1 + Math.pow(10, (Ra - Rb) / 400));
        const Sa = scoreA; // già frazione 0..1
        const Sb = scoreB;
        const RaNew = Ra + KaBase * weight * (Sa - Ea);
        const RbNew = Rb + KbBase * weight * (Sb - Eb);
        const now = new Date().toISOString();
        usersDb.run(
          `UPDATE user_ratings SET ${key} = ?, ${matchesKey} = ${matchesKey} + 1, updated_at = ? WHERE nickname = ?`,
          [RaNew, now, playerA],
          () => {
            usersDb.run(
              `UPDATE user_ratings SET ${key} = ?, ${matchesKey} = ${matchesKey} + 1, updated_at = ? WHERE nickname = ?`,
              [RbNew, now, playerB],
              () => {
                // Aggiorna anche il rating di season, se esiste una season attiva
                getActiveSeasonId((seasonErr, seasonId) => {
                  if (seasonErr || !seasonId) return resolve();
                  ensureSeasonRating(seasonId, playerA, (errSa, saRow) => {
                    ensureSeasonRating(seasonId, playerB, (errSb, sbRow) => {
                      if (errSa || errSb) return resolve();
                      const SaKey = key;
                      const SaMatchesKey = matchesKey;
                      const SaRa = saRow?.[SaKey] ?? 1500;
                      const SaRb = sbRow?.[SaKey] ?? 1500;
                      const SaKaBase = (saRow?.[SaMatchesKey] ?? 0) < 10 ? 48 : 32;
                      const SaKbBase = (sbRow?.[SaMatchesKey] ?? 0) < 10 ? 48 : 32;
                      const Ea2 = 1 / (1 + Math.pow(10, (SaRb - SaRa) / 400));
                      const Eb2 = 1 / (1 + Math.pow(10, (SaRa - SaRb) / 400));
                      const RaSeasonNew = SaRa + SaKaBase * weight * (Sa - Ea2);
                      const RbSeasonNew = SaRb + SaKbBase * weight * (Sb - Eb2);
                      const now2 = new Date().toISOString();
                      usersDb.run(
                        `UPDATE user_season_ratings SET ${SaKey} = ?, ${SaMatchesKey} = ${SaMatchesKey} + 1, updated_at = ? WHERE season_id = ? AND nickname = ?`,
                        [RaSeasonNew, now2, seasonId, playerA],
                        () => {
                          usersDb.run(
                            `UPDATE user_season_ratings SET ${SaKey} = ?, ${SaMatchesKey} = ${SaMatchesKey} + 1, updated_at = ? WHERE season_id = ? AND nickname = ?`,
                            [RbSeasonNew, now2, seasonId, playerB],
                            () => resolve()
                          );
                        }
                      );
                    });
                  });
                });
              }
            );
          }
        );
      });
    });
  });
}

function computeOverall(row) {
  const m501 = row?.matches_501 || 0;
  const m301 = row?.matches_301 || 0;
  const w501 = Math.sqrt(m501 || 1);
  const w301 = Math.sqrt(m301 || 1);
  const sr501 = row?.sr_501 || 1500;
  const sr301 = row?.sr_301 || 1500;
  const denom = w501 + w301 || 1;
  return (w501 * sr501 + w301 * sr301) / denom;
}

function updateUserStatsFromLog(roomState) {
  if (!usersDb || !roomState?.log?.turns) return;
  const turns = roomState.log.turns || [];
  const players = roomState.players || [];
  const now = new Date().toISOString();
  const matchId = roomState.log?.room || roomState.roomName || roomState.id || `match-${now}`;
  const mode = (roomState.settings?.gameType || '').includes('301') ? '301' : (roomState.settings?.gameType || '501');
  const statsByPlayer = {};
  players.forEach(player => {
    const playerTurns = turns.filter(t => t.player === player);
    const perDart = [];
    const perTurn = [];
    const perLegMap = {};
    let totalPoints = 0;
    let totalDarts = 0;
    let points9 = 0;
    let darts9 = 0;
    playerTurns.forEach(t => {
      const scored = Number(t.scored) || 0;
      const darts = Array.isArray(t.throws) && t.throws.length > 0 ? t.throws.length : 3;
      totalPoints += scored;
      totalDarts += darts;
      perTurn.push(scored);
      const legNum = t.leg || 1;
      perLegMap[legNum] = (perLegMap[legNum] || 0) + scored;
      if (Array.isArray(t.throws)) {
        t.throws.forEach(th => {
          const valNum = typeof th === 'object' ? Number(th?.score ?? 0) : Number(th);
          perDart.push(Number.isFinite(valNum) ? valNum : 0);
        });
      } else {
        perDart.push(...new Array(darts).fill(darts > 0 ? scored / darts : 0));
      }
      const remainingToNine = Math.max(0, 9 - darts9);
      if (remainingToNine > 0) {
        const take = Math.min(remainingToNine, darts);
        const avgPerDart = darts > 0 ? scored / darts : 0;
        points9 += avgPerDart * take;
        darts9 += take;
      }
    });
    const avg = totalDarts > 0 ? (totalPoints / totalDarts) * 3 : null;
    const first9Avg = darts9 > 0 ? (points9 / darts9) * 3 : null;
    statsByPlayer[player] = {
      avg,
      first9: first9Avg,
      totalPoints,
      totalDarts,
      mode
    };
    usersDb.run(
      `INSERT INTO user_stats (nickname, total_points, total_darts, points_first9, darts_first9, matches, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(nickname) DO UPDATE SET
         total_points = total_points + excluded.total_points,
         total_darts = total_darts + excluded.total_darts,
         points_first9 = points_first9 + excluded.points_first9,
         darts_first9 = darts_first9 + excluded.darts_first9,
         matches = matches + 1,
         updated_at = excluded.updated_at`,
      [player, totalPoints, totalDarts, points9, darts9, now]
    );
    usersDb.run(
      `INSERT OR REPLACE INTO user_match_history
        (nickname, match_id, mode, avg, first9, total_points, total_darts, match_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [player, matchId, mode, avg, first9Avg, totalPoints, totalDarts, roomState.log?.matchEnd || now]
    );
    const perLeg = Object.entries(perLegMap).map(([leg, pts]) => ({ leg: Number(leg), points: pts }));
      const details = JSON.stringify({
        dartScores: perDart,
        turnScores: perTurn,
        legScores: perLeg,
        matchScore: totalPoints
      });
    usersDb.run(
      `UPDATE user_match_history SET details = ? WHERE nickname = ? AND match_id = ?`,
      [details, player, matchId]
    );
    // Stats per season, se esiste una season attiva
    getActiveSeasonId((seasonErr, seasonId) => {
      if (seasonErr || !seasonId) return;
      usersDb.run(
        `INSERT INTO user_season_stats (season_id, nickname, total_points, total_darts, points_first9, darts_first9, matches, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(season_id, nickname) DO UPDATE SET
           total_points = total_points + excluded.total_points,
           total_darts = total_darts + excluded.total_darts,
           points_first9 = points_first9 + excluded.points_first9,
           darts_first9 = darts_first9 + excluded.darts_first9,
           matches = matches + 1,
           updated_at = excluded.updated_at`,
        [seasonId, player, totalPoints, totalDarts, points9, darts9, now]
      );
    });
  });
  // Aggiorna anche il riepilogo nel log, se presente
  if (roomState.log && typeof roomState.log === 'object') {
    const summary = roomState.log.summary || {};
    const perPlayer = summary.perPlayer || {};
    const playersList = Array.isArray(summary.players) && summary.players.length > 0
      ? summary.players
      : players;
    playersList.forEach(p => {
      const s = statsByPlayer[p];
      perPlayer[p] = s ? {
        avg: typeof s.avg === 'number' ? s.avg : 0,
        first9: typeof s.first9 === 'number' ? s.first9 : 0,
        totalPoints: s.totalPoints || 0,
        totalDarts: s.totalDarts || 0,
        mode
      } : (perPlayer[p] || {
        avg: 0,
        first9: 0,
        totalPoints: 0,
        totalDarts: 0,
        mode
      });
    });
    roomState.log.summary = {
      players: playersList,
      perPlayer
    };
  }
  return statsByPlayer;
}

function persistRoomState(room) {
  const state = rooms[room];
  if (state?.ephemeral) return;
  if (!state || !storageDb) return;
  // Costruisci elenco giocatori ordinato in base ai ruoli
  const roles = state.playerRoles || {};
  const orderedPlayers = [];
  if (roles.player1) orderedPlayers.push(roles.player1);
  if (roles.player2 && roles.player2 !== roles.player1) orderedPlayers.push(roles.player2);
  const restPlayers = (state.players || []).filter(p => !orderedPlayers.includes(p));
  state.players = Array.from(new Set([...orderedPlayers, ...restPlayers]));
  const payload = {
    ...state,
    playerRoles: roles,
    drawState: state.drawState || null,
    roomName: room,
    createdAt: state.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    meta: {
      startIndex: state.currentLegStartIndex || 0,
      turnIndex: typeof state.currentTurn === 'number' ? state.currentTurn : 0,
      turnsPlayed: state.log?.turns?.length || 0,
      dartsThrown: state.log?.turns?.reduce((sum, t) => {
        const darts = Array.isArray(t.throws) && t.throws.length > 0 ? t.throws.length : 3;
        return sum + darts;
      }, 0) || 0,
      legsPlayed: state.legs ? Object.values(state.legs).reduce((a, b) => a + (b || 0), 0) : 0
    }
  };
  // Do not persist live socket presence map (contains transient socket ids)
  delete payload.connected;
  delete payload.turnBuffer;
  delete payload.turnStartTime;
  delete payload.log;
  const livePayload = {
    ...payload,
    turnBuffer: state.turnBuffer
      ? { player: state.turnBuffer.player, throws: Array.isArray(state.turnBuffer.throws) ? state.turnBuffer.throws : [] }
      : null
  };
  const playersCount = state.players?.length || 0;
  const status = computeStatus(state);
  ensureAvFile(room);
  storageDb.run(
    'INSERT OR REPLACE INTO match_states (id, data, finished, updated_at, players_count, status) VALUES (?, ?, ?, ?, ?, ?)',
    [room, JSON.stringify(payload), state.matchEnded ? 1 : 0, payload.updatedAt, playersCount, status]
  );
  // Invia payload completo ai client per UI alternative
  if (ioGlobal) {
    ioGlobal.to(room).emit('state-full', mapRowLike(livePayload));
  }
}

function loadAllStates() {
  if (!storageDb) return;
  storageDb.all('SELECT id, data, finished FROM match_states', (err, rows) => {
    if (err) {
      console.error('Errore caricando stati match:', err);
      return;
    }
    rows.forEach(row => {
      try {
        const data = JSON.parse(row.data);
        if (!data.log) {
          const logPath = getLogPath(row.id);
          if (fs.existsSync(logPath)) {
            try {
              data.log = JSON.parse(fs.readFileSync(logPath, 'utf8'));
            } catch {
            }
          }
        }
        if (!data.log && (data.matchStarted || data.matchEnded || row.finished)) {
          data.log = {
            room: row.id,
            turns: [],
            legDurations: [],
            matchStart: data.createdAt || new Date().toISOString(),
            matchEnd: data.matchEnded ? (data.finishedAt || data.updatedAt || new Date().toISOString()) : null
          };
        } else if (data.log && typeof data.log === 'object') {
          if (!data.log.room) data.log.room = row.id;
          if (!Array.isArray(data.log.turns)) data.log.turns = [];
          if (!Array.isArray(data.log.legDurations)) data.log.legDurations = [];
        }
        rooms[row.id] = data;
        if (data.isTournamentMatch) {
          return;
        }
        if (row.finished) {
          const exists = completedMatches.find(m => m.id === row.id || m.roomName === row.id);
          if (!exists) {
            const mode = (data.settings?.gameType || '').includes('301') ? '301' : '501';
            completedMatches.push({
              id: row.id,
              roomName: row.id,
              creator: data.creator || data.players?.[0] || 'player1',
              winner: data.winner || null,
              legs: data.legs || {},
              finishedAt: data.finishedAt || data.updatedAt || new Date().toISOString(),
              players: Array.isArray(data.players) ? [...data.players] : [],
              stats: null,
              mode
            });
          }
        } else {
          addPublishedEntry(row.id, data);
        }
      } catch (e) {
        console.error('Errore parsing stato match', row.id, e);
      }
    });
  });
}

// Espone il log di un match (turni, leg, tempi)
// Di default richiede autenticazione (admin o partecipante). Per log pubblici: setta PUBLIC_MATCH_LOGS=true
app.get('/single-matches/:id/log', (req, res) => {
  const id = normalizeRoomId(req.params.id);
  if (!isValidRoomId(id)) return res.status(400).json({ error: 'Id match non valido' });

  const publicLogs = String(process.env.PUBLIC_MATCH_LOGS || '').toLowerCase() === 'true';
  let authUser = null;
  if (!publicLogs) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
    if (!token) return res.status(401).json({ error: 'Token mancante' });
    try {
      authUser = jwt.verify(token, SECRET_KEY);
    } catch {
      return res.status(401).json({ error: 'Token non valido' });
    }
    const state = rooms[id];
    const isParticipant = !!state?.players?.includes(authUser.nickname);
    const isAdmin = authUser.role === 'admin';
  }

  // Authorization check (JS)
  if (!publicLogs) {
    const state = rooms[id];
    const isParticipant = !!state?.players?.includes(authUser.nickname);
    const isAdmin = authUser.role === 'admin';
    if (!isAdmin && !isParticipant) {
      return res.status(403).json({ error: 'Non autorizzato' });
    }
  }

  const logPath = getLogPath(id);
  if (!fs.existsSync(logPath)) {
    let log = rooms[id]?.log;
    if (!log || typeof log !== 'object') {
      log = {
        room: id,
        turns: [],
        legDurations: [],
        matchStart: null,
        matchEnd: null,
        summary: {
          players: [],
          // Per-player: verrà popolato a fine match; template iniziale a 0
          perPlayer: {}
        }
      };
      if (!rooms[id]) {
        rooms[id] = { roomName: id };
      }
      rooms[id].log = log;
    }
    persistLog(id);
    return res.json(log);
  }
  try {
    const data = JSON.parse(fs.readFileSync(logPath, 'utf8'));
    res.json(data);
  } catch {
    const log = rooms[id]?.log;
    if (log) return res.json(log);
    res.status(500).json({ error: 'Errore lettura log' });
  }
});


// Leaderboard ratings
app.get('/leaderboard', (req, res) => {
  if (!usersDb) return res.json({ sr301: [], sr501: [], overall: [] });
  usersDb.all('SELECT * FROM user_ratings', [], (err, rows) => {
    if (err) return res.status(500).json({ error: 'Errore lettura leaderboard' });
    const withOverall = (rows || []).map(r => ({
      nickname: r.nickname,
      sr_301: r.sr_301,
      sr_501: r.sr_501,
      matches_301: r.matches_301,
      matches_501: r.matches_501,
      overall: computeOverall(r)
    }));
    const sorted301 = [...withOverall].sort((a, b) => b.sr_301 - a.sr_301).slice(0, 20);
    const sorted501 = [...withOverall].sort((a, b) => b.sr_501 - a.sr_501).slice(0, 20);
    const sortedOverall = [...withOverall].sort((a, b) => b.overall - a.overall).slice(0, 20);
    res.json({ sr301: sorted301, sr501: sorted501, overall: sortedOverall });
  });
});

function pickStartingIndex(roomState) {
  const players = roomState.players || [];
  if (players.length === 0) return 0;
  const startRule = resolveStartRule(roomState.settings?.startRule);
  const explicit = roomState.settings?.startWinner;
  if (explicit && players.includes(explicit)) {
    return players.indexOf(explicit);
  }
  if (startRule === 'random') {
    return Math.floor(Math.random() * players.length);
  }
  return 0;
}

function ensurePublished(room) {
  const state = rooms[room];
  if (!state || state.ephemeral || state.isTournamentMatch || !state.settings || !state.settings.settingsConfirmed) return;
  const alreadyCompleted = completedMatches.find(m => m.id === room || m.roomName === room);
  if (alreadyCompleted) return;
  addPublishedEntry(room, state);
}

// API REST per dashboard - ottimizzato per evitare N+1 lookups
app.get('/single-matches', (req, res) => {
  const reqStart = Date.now();
  
  // Cache semplice: reuse ultimo output per 2 secondi
  const cacheKey = 'single-matches-list';
  const cached = queryCache.get(cacheKey);
  if (cached && cached.timestamp && (Date.now() - cached.timestamp < 2000)) {
    const cacheTime = Date.now() - reqStart;
    if (cacheTime > 50) console.log(`[PERF] GET /single-matches (cached): ${cacheTime}ms`);
    return res.json(cached.data);
  }
  
  const mapStart = Date.now();
  const result = publishedMatches.map(m => {
    const roomState = rooms[m.roomName] || rooms[m.id];
    return {
      id: m.id,
      roomName: m.roomName,
      creator: m.creator,
      maxPlayers: m.maxPlayers,
      createdAt: m.createdAt,
      playersCount: roomState?.players?.length || 0,
      players: roomState?.players || [],
      playerRoles: roomState?.playerRoles || {},
      status: roomState ? computeStatus(roomState) : 'postata_in_attesa'
    };
  });
  
  const mapTime = Date.now() - mapStart;
  // Cache il risultato
  queryCache.set(cacheKey, { data: result, timestamp: Date.now() });
  
  const totalTime = Date.now() - reqStart;
  if (totalTime > 50 || mapTime > 30) {
    console.log(`[PERF] GET /single-matches: total=${totalTime}ms map=${mapTime}ms items=${result.length}`);
  }
  
  res.json(result);
});

app.get('/single-matches/completed', (req, res) => {
  res.json(completedMatches);
});

// Crea/aggiorna una stanza torneo usando lo stesso modello del single match
app.post('/tournament-matches', (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
  let authUser = null;
  if (token) {
    try {
      authUser = jwt.verify(token, SECRET_KEY);
    } catch {
      return res.status(401).json({ error: 'Token non valido' });
    }
  } else {
    return res.status(401).json({ error: 'Token mancante' });
  }

  const {
    roomId,
    player1,
    player2,
    settings = {},
    creator,
    title,
    tournamentId
  } = req.body || {};

  if (!roomId) return res.status(400).json({ error: 'roomId mancante' });
  if (!isValidRoomId(roomId)) return res.status(400).json({ error: 'roomId non valido' });

  if (rooms[roomId]?.matchStarted || rooms[roomId]?.matchEnded) {
    return res.json({ ok: true, roomId, status: 'locked' });
  }

  if (!rooms[roomId]) {
    rooms[roomId] = {
      players: [],
      spettatori: [],
      published: false,
      maxPlayers: 2,
      creator: null,
      matchStarted: false,
      scores: {},
      playerRoles: {}
    };
  }

  const roomState = rooms[roomId];
  const players = [player1, player2].filter(Boolean);
  roomState.isTournamentMatch = true;
  roomState.title = title || roomState.title;
  roomState.tournamentId = tournamentId || roomState.tournamentId;
  roomState.creator = player1 || creator || roomState.creator || authUser.nickname;
  roomState.playerRoles = {
    player1: player1 || null,
    player2: player2 || null
  };
  roomState.players = players;
  roomState.maxPlayers = 2;
  roomState.matchStarted = false;
  roomState.matchEnded = false;
  roomState.winner = null;

  const resolvedGameType = settings.gameType || roomState.settings?.gameType || DEFAULT_GAME_TYPE;
  const resolvedFinishRule = resolveFinishRule(settings.finishRule || roomState.settings?.finishRule);
  const resolvedStartRule = resolveStartRule(settings.startRule || roomState.settings?.startRule);
  const resolvedInRule = resolveInRule(resolvedGameType, settings.inRule || roomState.settings?.inRule);
  const nextSettings = {
    gameType: resolvedGameType,
    bestOf: Number(settings.bestOf ?? roomState.settings?.bestOf ?? 3),
    finishRule: resolvedFinishRule,
    inRule: resolvedInRule,
    startRule: resolvedStartRule,
    startWinner: settings.startWinner ?? roomState.settings?.startWinner ?? null,
    maxPlayers: 2,
    players,
    settingsConfirmed: settings.settingsConfirmed !== false
  };
  roomState.settings = nextSettings;
  roomState.playMode = nextSettings.playMode === 'local' ? 'local' : 'online';
  if (!roomState.settings.inRule) {
    roomState.settings.inRule = resolveInRule(roomState.settings?.gameType, roomState.settings?.inRule);
  }

  ensureInState(roomState);
  persistRoomState(roomId);
  return res.json({ ok: true, roomId });
});

// Rimuove un giocatore da un match (self, creator o admin)
app.post('/single-matches/:id/remove-player', (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
  let authUser = null;
  if (token) {
    try {
      authUser = jwt.verify(token, SECRET_KEY);
    } catch {
      return res.status(401).json({ error: 'Token non valido' });
    }
  } else {
    return res.status(401).json({ error: 'Token mancante' });
  }
  const id = normalizeRoomId(req.params.id);
  if (!isValidRoomId(id)) return res.status(400).json({ error: 'Id match non valido' });
  const nickname = String(req.body?.nickname || '').trim();
  if (!nickname) return res.status(400).json({ error: 'Nickname mancante' });
  const state = rooms[id];
  if (!state) return res.status(404).json({ error: 'Match non trovato' });
  if (state.matchStarted || state.matchEnded) {
    return res.status(400).json({ error: 'Match già iniziato o concluso' });
  }
  if (state.creator === nickname) {
    return res.status(400).json({ error: 'Impossibile rimuovere il creatore' });
  }
  const isSelf = authUser.nickname === nickname;
  const isPrivileged = authUser.role === 'admin' || authUser.nickname === state.creator;
  if (!isSelf && !isPrivileged) {
    return res.status(403).json({ error: 'Non autorizzato' });
  }
  if (!state.players || !state.players.includes(nickname)) {
    return res.status(404).json({ error: 'Giocatore non trovato' });
  }
  state.players = state.players.filter(p => p !== nickname);
  if (state.playerRoles) {
    if (state.playerRoles.player2 === nickname) delete state.playerRoles.player2;
    if (state.playerRoles.player1 === nickname) delete state.playerRoles.player1;
  }
  if (state.settings?.startWinner === nickname) {
    state.settings.startWinner = null;
  }
  io.to(id).emit('players-updated', { players: state.players, playerRoles: state.playerRoles || {} });
  if (state.settings) {
    io.to(id).emit('match-settings', { settings: state.settings });
  }
  updatePublishedCount(id);
  persistRoomState(id);
  ensurePublished(id);
  emitMatchesUpdate();
  return res.json({ ok: true, players: state.players, playerRoles: state.playerRoles || {} });
});

// Cancella un match singolo (solo creatore o admin)
app.delete('/single-matches/:id', (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
  let authUser = null;
  if (token) {
    try {
      authUser = jwt.verify(token, SECRET_KEY);
    } catch {
      return res.status(401).json({ error: 'Token non valido' });
    }
  } else {
    return res.status(401).json({ error: 'Token mancante' });
  }
  const id = normalizeRoomId(req.params.id);
  if (!isValidRoomId(id)) return res.status(400).json({ error: 'Id match non valido' });
  const removeFromDb = () => {
    if (storageDb) {
      storageDb.run('DELETE FROM match_states WHERE id = ?', [id]);
    }
    removeAvFile(id);
  };
  const canDelete = (creator) => authUser && (authUser.role === 'admin' || authUser.nickname === creator);

  const idx = publishedMatches.findIndex(m => m.id === id || m.roomName === id);
  if (idx !== -1) {
    const match = publishedMatches[idx];
    if (!canDelete(match.creator)) {
      return res.status(403).json({ error: 'Non autorizzato' });
    }
    publishedMatches.splice(idx, 1);
    delete rooms[id];
    const completedIdx = completedMatches.findIndex(m => m.id === id || m.roomName === id);
    if (completedIdx !== -1) completedMatches.splice(completedIdx, 1);
    removeFromDb();
    removeLogFile(id);
    if (ioGlobal) ioGlobal.to(id).emit('match-closed');
    emitMatchesUpdate();
    return res.json({ ok: true });
  }
  if (rooms[id]) {
    if (!canDelete(rooms[id].creator)) {
      return res.status(403).json({ error: 'Non autorizzato' });
    }
    delete rooms[id];
    const completedIdx = completedMatches.findIndex(m => m.id === id || m.roomName === id);
    if (completedIdx !== -1) completedMatches.splice(completedIdx, 1);
    removeFromDb();
    removeLogFile(id);
    if (ioGlobal) ioGlobal.to(id).emit('match-closed');
    emitMatchesUpdate();
    return res.json({ ok: true, info: 'Stanza rimossa (non pubblicata).' });
  }
  removeFromDb();
  return res.status(404).json({ error: 'Match non trovato' });
});

// Crea server HTTPS se i certificati sono leggibili, altrimenti HTTP (dietro nginx terminazione SSL)
try {
  const options = {
    key: fs.readFileSync(keyPath),
    cert: fs.readFileSync(certPath)
  };
  server = https.createServer(options, app);
  usingHttps = true;
  console.log('Signaling server: HTTPS attivo');
} catch (err) {
  console.warn('Certificati non accessibili, uso HTTP per il signaling:', err.message);
  server = http.createServer(app);
}

const io = new Server(server, {
  cors: {
    origin: ALLOWED_ORIGINS,
    methods: ["GET", "POST"],
    credentials: false
  },
  path: '/socket.io'
});
ioGlobal = io;

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next();
  jwt.verify(token, SECRET_KEY, (err, user) => {
    if (err) return next(new Error('invalid-token'));
    socket.data.user = user;
    next();
  });
});

io.on('connection', (socket) => {
  console.log('Nuova connessione socket.io', socket.id);
  const connectedUser = socket.data?.user;
  if (connectedUser?.nickname) {
    socket.join(`user:${connectedUser.nickname}`);
  }
  if (connectedUser?.id) {
    registerOnlineSocket(connectedUser.id, socket.id, connectedUser.nickname);
  }

  // Chat pubblica dashboard
  socket.on('join-dashboard-chat', ({ nickname }) => {
    socket.join('dashboard-chat');
    socket.emit('dashboard-chat-history', dashboardChat.slice(-50));
    socket.emit('dashboard-system-history', dashboardSystem.slice(-50));
  });

  socket.on('dashboard-chat-message', ({ nickname, message }) => {
    if (!message || typeof message !== 'string') return;
    const trimmed = message.trim().slice(0, 300);
    if (!trimmed) return;
    const entry = { nickname: nickname || 'Anonimo', message: trimmed, timestamp: new Date().toISOString() };
    dashboardChat.push(entry);
    if (dashboardChat.length > 100) dashboardChat.shift();
    io.to('dashboard-chat').emit('dashboard-chat-message', entry);
  });

  // Chat privata (PM) tra utenti autenticati
  socket.on('pm-join', ({ with: peerNickname }) => {
    const authUser = socket.data?.user;
    if (!authUser?.nickname) {
      socket.emit('pm-error', { error: 'Autenticazione richiesta.' });
      return;
    }
    const peer = normalizeNickname(peerNickname);
    if (!peer || peer === authUser.nickname) return;
    const key = pmKey(authUser.nickname, peer);
    const history = privateChats.get(key) || [];
    socket.emit('pm-history', { with: peer, messages: history.slice(-PM_HISTORY_SLICE) });
  });

  socket.on('pm-message', ({ to, message }) => {
    const authUser = socket.data?.user;
    if (!authUser?.nickname) {
      socket.emit('pm-error', { error: 'Autenticazione richiesta.' });
      return;
    }
    if (!message || typeof message !== 'string') return;
    const trimmed = message.trim().slice(0, PM_MAX_MESSAGE_LEN);
    if (!trimmed) return;
    const toNick = normalizeNickname(to);
    if (!toNick || toNick === authUser.nickname) return;
    const entry = { from: authUser.nickname, to: toNick, message: trimmed, timestamp: new Date().toISOString() };
    const key = pmKey(entry.from, entry.to);
    const history = privateChats.get(key) || [];
    history.push(entry);
    if (history.length > PM_MAX_HISTORY) history.splice(0, history.length - PM_MAX_HISTORY);
    privateChats.set(key, history);

    io.to(`user:${entry.from}`).emit('pm-message', entry);
    io.to(`user:${entry.to}`).emit('pm-message', entry);
  });

  socket.on('join', ({ room, role, nickname, playMode }) => {
    room = normalizeRoomId(room);
    if (!isValidRoomId(room)) {
      socket.emit('room-error', { error: 'Room non valida.' });
      return;
    }
    const authUser = socket.data?.user;
    const isPrivilegedRole = role === 'player1' || role === 'player2' || role === 'arbitro';
    if (!rooms[room]) {
      rooms[room] = {
        players: [],
        spettatori: [],
        published: false,
        maxPlayers: 2,
        creator: null,
        matchStarted: false,
        scores: {},
        playerRoles: {}
      };
    }
    const roomState = rooms[room];
    const settingsMode = roomState.settings?.playMode || roomState.playMode || null;
    const localMode = settingsMode ? settingsMode === 'local' : playMode === 'local';
    // Se la stanza e' locale e senza autenticazione, la trattiamo come effimera (no persist su disco/DB)
    roomState.ephemeral = !!(localMode && !authUser);
    if (!authUser && !localMode) {
      socket.emit('auth-error', { error: 'Autenticazione richiesta per questa stanza.' });
      return;
    }
    if (localMode) roomState.playMode = 'local';
    const effectiveNickname = isPrivilegedRole && authUser
      ? authUser.nickname
      : (nickname || authUser?.nickname || `guest-${socket.id.slice(0, 5)}`);
    const playerRoles = roomState.playerRoles || {};
    const maxPlayers = roomState.maxPlayers || roomState.settings?.maxPlayers || 2;
    const alreadyPlayer1 = playerRoles.player1 === effectiveNickname;
    const alreadyPlayer2 = playerRoles.player2 === effectiveNickname;
    const alreadyArbitro = playerRoles.arbitro === effectiveNickname;
    const playersCount = roomState.players?.length || 0;

    let resolvedRole = role;
    // Safety: role 'arbitro' is only supported for on-site (local) rooms.
    if (resolvedRole === 'arbitro' && !localMode) {
      resolvedRole = 'spettatore';
    }
    if (role === 'player1') {
      if ((roomState.creator && roomState.creator !== effectiveNickname) || (playerRoles.player1 && !alreadyPlayer1)) {
        resolvedRole = 'spettatore';
      }
    } else if (role === 'player2') {
      if (playerRoles.player1 === effectiveNickname) {
        resolvedRole = 'player1';
      } else {
        const alreadyInPlayers = roomState.players?.includes(effectiveNickname);
        if (!alreadyInPlayers && playersCount >= maxPlayers && !alreadyPlayer2) {
          resolvedRole = 'spettatore';
        }
      }
    } else if (role === 'arbitro') {
      // Consenti un solo arbitro per stanza.
      // Se esiste gia', chi prova ad entrare come arbitro diventa spettatore.
      if (playerRoles.player1 === effectiveNickname || playerRoles.player2 === effectiveNickname) {
        resolvedRole = 'spettatore';
      } else if (playerRoles.arbitro && !alreadyArbitro) {
        resolvedRole = 'spettatore';
      }
    }

    socket.join(room);
    socket.data = { room, role: resolvedRole, nickname: effectiveNickname, user: authUser };
    // Track presence by socket id (used to enforce referee presence in on-site rooms).
    roomState.connected = roomState.connected || {};
    roomState.connected[socket.id] = { nickname: effectiveNickname, role: resolvedRole };
    roomState.playerRoles = playerRoles;
    // Players list must contain only scoring participants (player1/player2).
    const isScoringParticipant = resolvedRole === 'player1' || resolvedRole === 'player2';

    if (resolvedRole === 'player1') {
      if (!roomState.creator) roomState.creator = effectiveNickname;
      playerRoles.player1 = effectiveNickname;
    } else if (resolvedRole === 'player2') {
      if (!playerRoles.player2 || playerRoles.player2 === effectiveNickname) {
        playerRoles.player2 = effectiveNickname;
      }
    } else if (resolvedRole === 'arbitro') {
      // Arbitro (solo per on-site/local): non deve entrare nella lista "players" (turn order).
      // Rimane comunque nella stanza e riceve tutti gli eventi.
      if (!playerRoles.arbitro || playerRoles.arbitro === effectiveNickname) {
        playerRoles.arbitro = effectiveNickname;
      }
    }

    if (isScoringParticipant) {
      const ordered = [];
      if (playerRoles.player1) ordered.push(playerRoles.player1);
      if (playerRoles.player2 && playerRoles.player2 !== playerRoles.player1) ordered.push(playerRoles.player2);
      const existing = roomState.players || [];
      const rest = existing.filter(p => !ordered.includes(p));
      if (!ordered.includes(effectiveNickname)) ordered.push(effectiveNickname);
      roomState.players = Array.from(new Set([...ordered, ...rest]));
    } else {
      // Keep spectators list for real spectators only (exclude referee)
      if (resolvedRole === 'spettatore' && !roomState.spettatori.includes(socket.id)) {
        roomState.spettatori.push(socket.id);
      }
    }

    // Hardening: evita che "arbitro" finisca nella lista players (turn order) per errori passati.
    if (roomState.playerRoles?.arbitro && Array.isArray(roomState.players)) {
      roomState.players = roomState.players.filter(p => p !== roomState.playerRoles.arbitro);
    }
    io.to(room).emit('players-updated', { players: roomState.players, playerRoles: roomState.playerRoles });
    updatePublishedCount(room);
    persistRoomState(room);
    ensurePublished(room);
    emitMatchesUpdate();
    // Invia stato corrente a chi entra
    if (roomState.settings) {
      socket.emit('match-settings', { settings: roomState.settings });
    }
    if (roomState.matchStarted) {
      socket.emit('match-started', {
        scores: roomState.scores,
        currentTurn: roomState.currentTurn || 0,
        legs: roomState.legs,
        resume: true
      });
    }
    socket.to(room).emit('peer-joined', { role: resolvedRole, nickname: effectiveNickname, id: socket.id });
  });

  socket.on('player-joined', ({ room, nickname }) => {
    if (!rooms[room]) {
      rooms[room] = {
        players: [],
        spettatori: [],
        published: false,
        maxPlayers: 2,
        creator: null,
        matchStarted: false,
        scores: {},
        playerRoles: {}
      };
    }
    const roomState = rooms[room];
    const playerRoles = roomState.playerRoles || {};
    const maxPlayers = roomState.maxPlayers || roomState.settings?.maxPlayers || 2;
    if (!roomState.players.includes(nickname) && roomState.players.length >= maxPlayers) {
      return;
    }
    if (!playerRoles.player2 && playerRoles.player1 && playerRoles.player1 !== nickname) {
      playerRoles.player2 = nickname;
    }
    roomState.playerRoles = playerRoles;
    if (!roomState.players.includes(nickname)) {
      roomState.players.push(nickname);
    }
    io.to(room).emit('players-updated', { players: roomState.players, playerRoles: roomState.playerRoles });
    updatePublishedCount(room);
    persistRoomState(room);
    ensurePublished(room);
    emitMatchesUpdate();
  });

  socket.on('match-settings', ({ room, settings }) => {
    const eventStart = Date.now();
    if (!rooms[room]) rooms[room] = { players: [], spettatori: [] };
    rooms[room].settings = settings;
    if (settings?.playMode) {
      rooms[room].playMode = settings.playMode === 'local' ? 'local' : 'online';
    }
    if (!rooms[room].settings.startRule) rooms[room].settings.startRule = DEFAULT_START_RULE;
    if (typeof rooms[room].settings.startWinner === 'undefined') rooms[room].settings.startWinner = null;
    if (!rooms[room].settings.finishRule) {
      rooms[room].settings.finishRule = resolveFinishRule(rooms[room].settings.finishRule);
    }
    if (!rooms[room].settings.inRule) {
      rooms[room].settings.inRule = resolveInRule(rooms[room].settings?.gameType, rooms[room].settings?.inRule);
    }
    rooms[room].maxPlayers = settings.maxPlayers || 2;
    if (settings?.playMode === 'local') {
      if (Array.isArray(settings.players) && settings.players.length > 0) {
        rooms[room].players = settings.players;
      }
      if (settings.playerRoles) {
        rooms[room].playerRoles = settings.playerRoles;
      } else if (rooms[room].players?.length) {
        rooms[room].playerRoles = {
          player1: rooms[room].players[0] || null,
          player2: rooms[room].players[1] || null
        };
      }
    }
    if (settings.settingsConfirmed && !rooms[room].matchStarted) {
      rooms[room].currentTurn = 0;
    }
    // Pubblica il match se non già pubblicato e confermato
    const publishStart = Date.now();
    ensurePublished(room);
    const publishTime = Date.now() - publishStart;
    
    const persistStart = Date.now();
    persistRoomState(room);
    const persistTime = Date.now() - persistStart;
    
    io.to(room).emit('match-settings', { settings });
    emitMatchesUpdate();
    
    const eventTime = Date.now() - eventStart;
    if (eventTime > 50 || publishTime > 30 || persistTime > 30) {
      console.log(`[PERF] match-settings room=${room}: total=${eventTime}ms publish=${publishTime}ms persist=${persistTime}ms`);
    }
  });

  socket.on('start-match', ({ room }) => {
    const roomState = rooms[room];
    if (roomState) {
      // On-site: if requireReferee is enabled, the match cannot start until the referee is present.
      if (isLocalRoom(roomState) && roomState.settings?.requireReferee) {
        const p1 = roomState.playerRoles?.player1;
        const p2 = roomState.playerRoles?.player2;
        const refNick = roomState.playerRoles?.arbitro;
        const connected = roomState.connected || {};
        const refereePresent = !!refNick && Object.values(connected).some((c) => c && c.role === 'arbitro' && c.nickname === refNick);
        if (!p1 || !p2 || !refereePresent) {
          socket.emit('start-rejected', { message: 'On-site: partita non avviabile finche non sono presenti Player1, Player2 e Arbitro.' });
          return;
        }
      }
      rooms[room].matchStarted = true;
      rooms[room].matchEnded = false;
      rooms[room].winner = null;
      rooms[room].settings = rooms[room].settings || {};
      if (!rooms[room].settings.finishRule) {
        rooms[room].settings.finishRule = resolveFinishRule(rooms[room].settings.finishRule);
      }
      if (!rooms[room].settings.inRule) {
        rooms[room].settings.inRule = resolveInRule(rooms[room].settings?.gameType, rooms[room].settings?.inRule);
      }
      // Inizializza punteggi (esempio: 501 per ogni player)
      rooms[room].scores = {};
      const startScore = getStartScore(rooms[room]?.settings?.gameType);
      rooms[room].players.forEach(p => rooms[room].scores[p] = startScore);
      if (!rooms[room].legs) rooms[room].legs = {};
      rooms[room].players.forEach(p => { if (typeof rooms[room].legs[p] !== 'number') rooms[room].legs[p] = 0; });
      const starterIdx = pickStartingIndex(rooms[room]);
      rooms[room].currentLegStartIndex = starterIdx;
      rooms[room].currentTurn = starterIdx;
      rooms[room].currentLegNumber = 1;
      const now = Date.now();
      rooms[room].matchStartTime = now;
      rooms[room].legStartTime = now;
      rooms[room].turnStartTime = now;
      const inRule = resolveInRule(rooms[room]?.settings?.gameType, rooms[room]?.settings?.inRule);
      rooms[room].inState = {};
      rooms[room].players.forEach(p => { rooms[room].inState[p] = inRule !== 'double-in'; });
      const starter = rooms[room].players[starterIdx] || null;
      if (starter) {
        rooms[room].turnBuffer = {
          player: starter,
          startScore,
          scoredSoFar: 0,
          throws: [],
          openedAtStart: !!rooms[room].inState[starter]
        };
      } else {
        rooms[room].turnBuffer = null;
      }
      rooms[room].log = {
        room,
        starter,
        totalLegs: rooms[room].settings?.bestOf || 1,
        legsTarget: rooms[room].settings?.bestOf || 1,
        turns: [],
        legDurations: [],
        matchStart: new Date().toISOString(),
        matchEnd: null
      };
      io.to(room).emit('match-started', {
        scores: rooms[room].scores,
        currentTurn: rooms[room].currentTurn,
        legs: rooms[room].legs,
        startRule: resolveStartRule(rooms[room].settings?.startRule),
        startWinner: rooms[room].settings?.startWinner || null,
        currentStarter: rooms[room].players[starterIdx] || null,
        resume: false
      });
      persistRoomState(room);
      persistLog(room);
      emitMatchesUpdate();
    }
  });

  socket.on('score-update', ({ room, player, scored, throws = [], nextTurn, stayOnTurn = false }) => {
    const roomState = rooms[room];
    if (!roomState) return;
    if (roomState.matchEnded) return;
    
    // Track activity per cleanup
    roomState.lastActivityTime = Date.now();

    // --- On-site/local only: enforce who can write scores ---
    // Online matches remain unchanged.
    if (isLocalRoom(roomState)) {
      const requester = socket.data?.nickname;
      const hasRef = hasAssignedReferee(roomState);
      const isController = isOnsiteController(roomState, requester);
      if (!isController) {
        if (hasRef) {
          socket.emit('score-rejected', { message: 'Solo creatore o arbitro possono segnare in modalita on-site.', currentTurn: roomState.currentTurn });
          return;
        }
        // Fallback: senza arbitro, ogni player puo' segnare solo per se stesso.
        if (!requester || requester !== player) {
          socket.emit('score-rejected', { message: 'Puoi segnare solo per il tuo giocatore (modalita on-site senza arbitro).', currentTurn: roomState.currentTurn });
          return;
        }
      }
    }

    const orderedPlayers = normalizePlayers(roomState);
    const playerIndex = orderedPlayers.indexOf(player);
    if (playerIndex === -1) return;
    if (!Number.isFinite(roomState.currentTurn) || roomState.currentTurn < 0 || roomState.currentTurn >= orderedPlayers.length) {
      roomState.currentTurn = 0;
    }
    if (playerIndex !== roomState.currentTurn) {
      socket.emit('score-rejected', { message: 'Non è il tuo turno', currentTurn: roomState.currentTurn });
      return;
    }
    ensureInState(roomState);
    ensureTurnBuffer(roomState, player);
    const buffer = roomState.turnBuffer;
    const throwObj = Array.isArray(throws) && throws.length > 0 ? throws[0] : { score: scored, multiplier: 1 };
    const rawScore = Number(throwObj?.score ?? scored ?? 0);
    if (!Number.isFinite(rawScore) || rawScore < 0 || rawScore > 180) {
      socket.emit('score-rejected', { message: 'Inserisci solo numeri tra 0 e 180.' });
      return;
    }
    const previous = roomState.scores?.[player];
    if (typeof previous !== 'number') return;

    const finishRule = resolveFinishRule(roomState.settings?.finishRule);
    const inRule = resolveInRule(roomState.settings?.gameType, roomState.settings?.inRule);
    const targetLegs = Math.ceil((roomState.settings?.bestOf || 1) / 2);
    const startScore = getStartScore(roomState.settings?.gameType);

    const isDouble = isDoubleThrow(throwObj, rawScore);
    let effectiveScore = rawScore;
    if (inRule === 'double-in' && !roomState.inState[player]) {
      if (isDouble) {
        roomState.inState[player] = true;
      } else {
        effectiveScore = 0;
      }
    }

    const entry = {
      score: effectiveScore,
      multiplier: Number.isFinite(Number(throwObj?.multiplier)) ? Number(throwObj.multiplier) : 1
    };
    buffer.throws.push(entry);
    buffer.scoredSoFar += effectiveScore;

    const newScore = previous - effectiveScore;
    let bust = false;
    let bustMessage = '';
    if (effectiveScore > 0) {
      if (newScore < 0) {
        bust = true;
        bustMessage = 'Bust: hai superato lo zero, turno passato.';
      }
      if (finishRule === 'double-out') {
        if (newScore === 1) {
          bust = true;
          bustMessage = 'Double-out: non puoi lasciare 1, bust.';
        } else if (newScore === 0 && !isDouble) {
          bust = true;
          bustMessage = 'Double-out: serve un doppio per chiudere, bust.';
        }
      }
    }

    const advanceTurn = (forcedNextTurn) => {
      const updatedPlayers = normalizePlayers(roomState);
      const totalPlayers = updatedPlayers.length;
      const currentIndex = Number.isFinite(roomState.currentTurn) ? roomState.currentTurn : 0;
      let computedNextTurn = Number.isFinite(forcedNextTurn)
        ? forcedNextTurn
        : (totalPlayers > 0 ? (currentIndex + 1) % totalPlayers : 0);
      if (totalPlayers > 0 && (computedNextTurn < 0 || computedNextTurn >= totalPlayers)) {
        computedNextTurn = (currentIndex + 1) % totalPlayers;
      }
      roomState.currentTurn = computedNextTurn;
      roomState.turnBuffer = null;
      roomState.turnStartTime = Date.now();
      io.to(room).emit('turn-change', { currentTurn: computedNextTurn });
    };

    if (bust) {
      const resetScore = Number.isFinite(buffer.startScore) ? buffer.startScore : previous;
      roomState.scores[player] = resetScore;
      roomState.inState[player] = buffer.openedAtStart;
      const bustedThrows = buffer.throws.map(t => ({ ...t, score: 0 }));
      finalizeTurn(room, roomState, { overrideScored: 0, overrideThrows: bustedThrows, overrideRemaining: resetScore });
      roomState.turnBuffer = null;
      io.to(room).emit('score-update', { player, score: resetScore, scored: 0, throws: [], turnThrows: [], bust: true });
      if (bustMessage) {
        socket.emit('score-rejected', { message: bustMessage, currentTurn: roomState.currentTurn });
      }
      advanceTurn();
      persistRoomState(room);
      return;
    }

    roomState.scores[player] = newScore;
    io.to(room).emit('score-update', {
      player,
      score: newScore,
      scored: effectiveScore,
      throws: [entry],
      turnThrows: buffer.throws
    });

    if (newScore === 0) {
      const now = Date.now();
      finalizeTurn(room, roomState);
      roomState.turnBuffer = null;
      if (!roomState.legs) roomState.legs = {};
      roomState.legs[player] = (roomState.legs[player] || 0) + 1;
      const hasWinner = roomState.legs[player] >= targetLegs;
      if (hasWinner) {
        roomState.matchEnded = true;
        roomState.winner = player;
        const mode = (roomState.settings?.gameType || '').includes('301') ? '301' : '501';
        const perPlayerStats = updateUserStatsFromLog(roomState) || {};
        if (!roomState.isTournamentMatch) {
          const idx = publishedMatches.findIndex(m => m.id === room || m.roomName === room);
          if (idx !== -1) publishedMatches.splice(idx, 1);
          completedMatches.push({
            id: room,
            roomName: room,
            creator: roomState.creator || roomState.players?.[0] || 'player1',
            winner: player,
            legs: { ...(roomState.legs || {}) },
            finishedAt: new Date().toISOString(),
            players: Array.isArray(roomState.players) ? [...roomState.players] : [],
            stats: perPlayerStats,
            mode
          });
          roomState.published = false;
        }
        if (roomState.log) {
          const matchDurationMs = now - (roomState.matchStartTime || now);
          roomState.log.matchEnd = new Date().toISOString();
          roomState.log.matchDurationMs = matchDurationMs;
          roomState.log.legDurations.push({
            leg: (Object.values(roomState.legs || {}).reduce((a, b) => a + (b || 0), 0)),
            durationMs: now - (roomState.legStartTime || now)
          });
          persistLog(room);
        }
        removeAvFile(room);
        io.to(room).emit('match-ended', { winner: player, legs: roomState.legs, startRule: roomState.settings?.startRule, startWinner: roomState.settings?.startWinner || null });
        emitMatchesUpdate();
        const bestOf = Number(roomState.settings?.bestOf) || 3;
        const legs = roomState.legs || {};
        const players = roomState.players || [];
        if (players.length >= 2) {
          const a = players[0];
          const b = players[1];
          const legsA = legs[a] || 0;
          const legsB = legs[b] || 0;
          const played = legsA + legsB;
          if (played > 0) {
            const scoreA = legsA / played;
            const scoreB = legsB / played;
            updateRating(mode, a, b, scoreA, scoreB, bestOf);
          }
        }
        persistRoomState(room);
        return;
      }
      roomState.players.forEach(p => { roomState.scores[p] = startScore; });
      const nextStarterIdx = typeof roomState.currentLegStartIndex === 'number'
        ? (roomState.currentLegStartIndex + 1) % roomState.players.length
        : 0;
      roomState.currentLegStartIndex = nextStarterIdx;
      roomState.currentTurn = nextStarterIdx;
      const inRule = resolveInRule(roomState.settings?.gameType, roomState.settings?.inRule);
      roomState.inState = {};
      roomState.players.forEach(p => { roomState.inState[p] = inRule !== 'double-in'; });
      if (roomState.log) {
        roomState.log.legDurations.push({
          leg: Object.values(roomState.legs || {}).reduce((a, b) => a + (b || 0), 0),
          durationMs: now - (roomState.legStartTime || now)
        });
      }
      roomState.legStartTime = now;
      roomState.turnStartTime = now;
      roomState.turnBuffer = null;
      io.to(room).emit('leg-won', {
        winner: player,
        legs: roomState.legs,
        scores: roomState.scores,
        currentTurn: roomState.currentTurn,
        startRule: roomState.settings?.startRule,
        startWinner: roomState.settings?.startWinner || null,
        currentStarter: roomState.players[nextStarterIdx] || null
      });
      persistRoomState(room);
      persistLog(room);
      return;
    }
    const autoAdvance = stayOnTurn && buffer.throws.length >= 3;
    if (!stayOnTurn || autoAdvance) {
      finalizeTurn(room, roomState);
      roomState.turnBuffer = null;
      const forcedNext = (!autoAdvance && typeof nextTurn === 'number') ? nextTurn : undefined;
      advanceTurn(forcedNext);
      persistRoomState(room);
    }
  });

  socket.on('undo-throw', ({ room, player }) => {
    const state = rooms[room];
    if (!state || state.matchEnded) return;
    const orderedPlayers = normalizePlayers(state);
    const currentPlayer = orderedPlayers[state.currentTurn];

    // --- On-site/local only: enforce permissions (creator/referee) or self (no referee) ---
    if (isLocalRoom(state)) {
      const requester = socket.data?.nickname;
      const hasRef = hasAssignedReferee(state);
      const isController = isOnsiteController(state, requester);
      if (!isController) {
        if (hasRef) {
          socket.emit('undo-rejected', { message: 'Solo creatore o arbitro possono annullare (modalita on-site).' });
          return;
        }
        if (!currentPlayer || requester !== currentPlayer) {
          socket.emit('undo-rejected', { message: 'Non è il tuo turno.' });
          return;
        }
      }
    } else {
      // Online behaviour (unchanged)
      const requester = player || socket.data?.nickname;
      if (!currentPlayer || requester !== currentPlayer) {
        socket.emit('undo-rejected', { message: 'Non è il tuo turno.' });
        return;
      }
    }

    if (!state.turnBuffer || state.turnBuffer.player !== currentPlayer) {
      socket.emit('undo-rejected', { message: 'Nessun lancio da annullare.' });
      return;
    }
    const buffer = state.turnBuffer;
    if (!Array.isArray(buffer.throws) || buffer.throws.length === 0) {
      socket.emit('undo-rejected', { message: 'Nessun lancio da annullare.' });
      return;
    }
    const last = buffer.throws.pop();
    const lastScore = Number(last?.score ?? 0);
    buffer.scoredSoFar = Math.max(0, (buffer.scoredSoFar || 0) - (Number.isFinite(lastScore) ? lastScore : 0));
    state.scores = state.scores || {};
    if (Number.isFinite(lastScore)) {
      state.scores[currentPlayer] = (state.scores[currentPlayer] || 0) + lastScore;
    }
    const inRule = resolveInRule(state.settings?.gameType, state.settings?.inRule);
    if (inRule === 'double-in' && !buffer.openedAtStart) {
      const stillOpened = buffer.throws.some(t => {
        const scoreVal = Number(t?.score ?? 0);
        return scoreVal > 0 && isDoubleThrow(t, scoreVal);
      });
      state.inState = state.inState || {};
      state.inState[currentPlayer] = !!stillOpened;
    }
    io.to(room).emit('throw-undo', {
      player: currentPlayer,
      score: state.scores[currentPlayer],
      turnThrows: buffer.throws
    });
  });

  socket.on('turn-change', ({ room, currentTurn }) => {
    const state = rooms[room];
    if (!state) return;
    if (state.matchEnded) return;

    // --- On-site/local only: only creator/referee, or self (no referee) ---
    if (isLocalRoom(state)) {
      const requester = socket.data?.nickname;
      const hasRef = hasAssignedReferee(state);
      const isController = isOnsiteController(state, requester);
      if (!isController) {
        if (hasRef) {
          socket.emit('turn-rejected', { message: 'Solo creatore o arbitro possono cambiare turno (modalita on-site).' });
          return;
        }
        const orderedPlayers = normalizePlayers(state);
        const currentPlayer = orderedPlayers?.[state.currentTurn];
        if (!currentPlayer || requester !== currentPlayer) {
          socket.emit('turn-rejected', { message: 'Non è il tuo turno.' });
          return;
        }
      }
    }

    const orderedPlayers = normalizePlayers(state);
    const totalPlayers = orderedPlayers.length;
    let nextTurn = Number.isFinite(currentTurn) ? currentTurn : NaN;
    if (!Number.isFinite(nextTurn) || nextTurn < 0 || nextTurn >= totalPlayers || nextTurn === state.currentTurn) {
      const currentIndex = Number.isFinite(state.currentTurn) ? state.currentTurn : 0;
      nextTurn = totalPlayers > 0 ? (currentIndex + 1) % totalPlayers : 0;
    }
    const currentPlayer = orderedPlayers?.[state.currentTurn];
    if (state.turnBuffer && currentPlayer && state.turnBuffer.player === currentPlayer) {
      finalizeTurn(room, state);
    }
    state.turnBuffer = null;
    state.currentTurn = nextTurn;
    state.turnStartTime = Date.now();
    persistRoomState(room);
    io.to(room).emit('turn-change', { currentTurn: nextTurn });
  });

  socket.on('undo-turn', ({ room }) => {
    const state = rooms[room];
    if (!state || state.matchEnded) return;

    // --- On-site/local only: only creator/referee, or self (no referee) ---
    if (isLocalRoom(state)) {
      const requester = socket.data?.nickname;
      const hasRef = hasAssignedReferee(state);
      const isController = isOnsiteController(state, requester);
      if (!isController) {
        if (hasRef) {
          socket.emit('undo-rejected', { message: 'Solo creatore o arbitro possono annullare il turno (modalita on-site).' });
          return;
        }
        const orderedPlayers = normalizePlayers(state);
        const currentPlayer = orderedPlayers?.[state.currentTurn];
        if (!currentPlayer || requester !== currentPlayer) {
          socket.emit('undo-rejected', { message: 'Non è il tuo turno.' });
          return;
        }
      }
    }

    if (!state.log || !Array.isArray(state.log.turns) || state.log.turns.length === 0) {
      socket.emit('undo-rejected', { message: 'Nessun turno da annullare.' });
      return;
    }
    const orderedPlayers = normalizePlayers(state);
    const lastTurn = state.log.turns[state.log.turns.length - 1];
    if (!lastTurn?.player) {
      socket.emit('undo-rejected', { message: 'Impossibile annullare il turno.' });
      return;
    }
    if (Number(lastTurn.remaining) === 0) {
      socket.emit('undo-rejected', { message: 'Non puoi annullare un turno che ha chiuso il leg.' });
      return;
    }
    if (state.turnBuffer && state.turnBuffer.player !== lastTurn.player) {
      const buffer = state.turnBuffer;
      const bufferedThrows = Array.isArray(buffer.throws) ? buffer.throws : [];
      if (bufferedThrows.length > 0) {
        const rollbackScore = bufferedThrows.reduce((sum, t) => {
          const val = Number(t?.score ?? 0);
          return sum + (Number.isFinite(val) ? val : 0);
        }, 0);
        state.scores = state.scores || {};
        state.scores[buffer.player] = (state.scores[buffer.player] || 0) + rollbackScore;
        state.inState = state.inState || {};
        state.inState[buffer.player] = buffer.openedAtStart;
        io.to(room).emit('throw-undo', {
          player: buffer.player,
          score: state.scores[buffer.player],
          turnThrows: []
        });
      }
      state.turnBuffer = null;
    }
    const playerIndex = orderedPlayers.indexOf(lastTurn.player);
    if (playerIndex === -1) {
      socket.emit('undo-rejected', { message: 'Giocatore non valido per undo.' });
      return;
    }
    const scored = Number(lastTurn.scored) || 0;
    const remaining = Number.isFinite(Number(lastTurn.remaining)) ? Number(lastTurn.remaining) : null;
    const startScore = getStartScore(state.settings?.gameType);
    const previousScore = remaining === null ? startScore : Math.min(remaining + scored, startScore);
    state.scores = state.scores || {};
    state.scores[lastTurn.player] = previousScore;
    state.currentTurn = playerIndex;
    state.turnBuffer = null;
    state.turnStartTime = Date.now();
    state.log.turns.pop();
    persistLog(room);
    persistRoomState(room);
    io.to(room).emit('turn-undo', {
      currentTurn: state.currentTurn,
      scores: state.scores,
      turns: state.log.turns
    });
  });

socket.on('signal', ({ room, data }) => {
    const to = data?.to;
    if (to) {
      io.to(to).emit('signal', { from: socket.id, data });
      return;
    }
    socket.to(room).emit('signal', { from: socket.id, data });
});

  // Gestione sorteggio / chi inizia
  socket.on('start-draw', ({ room, mode }) => {
    if (!rooms[room]) return;
    rooms[room].drawState = {
      mode: resolveStartRule(mode || rooms[room].settings?.startRule),
      entries: {},
      rollResults: {},
      winnerCandidate: null
    };
    persistRoomState(room);
    io.to(room).emit('draw-state', rooms[room].drawState);
  });

  socket.on('draw-entry', ({ room, entries = {}, rollResults = {}, winnerCandidate = null }) => {
    if (!rooms[room] || !rooms[room].drawState) return;
    rooms[room].drawState.entries = { ...(rooms[room].drawState.entries || {}), ...entries };
    rooms[room].drawState.rollResults = { ...(rooms[room].drawState.rollResults || {}), ...rollResults };
    if (winnerCandidate) rooms[room].drawState.winnerCandidate = winnerCandidate;
    persistRoomState(room);
    io.to(room).emit('draw-state', rooms[room].drawState);
  });

  socket.on('draw-set-winner', ({ room, winner }) => {
    if (!rooms[room] || !rooms[room].drawState) return;
    rooms[room].drawState.winnerCandidate = winner || null;
    persistRoomState(room);
    io.to(room).emit('draw-state', rooms[room].drawState);
  });

  socket.on('confirm-draw', ({ room }) => {
    if (!rooms[room] || !rooms[room].drawState) return;
    const winner = rooms[room].drawState.winnerCandidate;
    if (winner) {
      rooms[room].settings = rooms[room].settings || {};
      rooms[room].settings.startWinner = winner;
      persistRoomState(room);
      io.to(room).emit('match-settings', { settings: rooms[room].settings });
      emitMatchesUpdate();
    }
  });

  socket.on('request-state', ({ room }) => {
    const state = rooms[room];
    if (state) {
      ensurePublished(room);
      socket.emit('state', {
        settings: state.settings || {},
        matchStarted: !!state.matchStarted,
        matchEnded: !!state.matchEnded,
        winner: state.winner || null,
        scores: state.scores || {},
        legs: state.legs || {},
        startRule: resolveStartRule(state.settings?.startRule),
        startWinner: state.settings?.startWinner || null,
        currentStarter: typeof state.currentLegStartIndex === 'number' ? (state.players?.[state.currentLegStartIndex] || null) : null,
        currentTurn: state.currentTurn || 0,
        players: state.players || [],
        playerRoles: state.playerRoles || {},
        statsLive: state.statsLive || {},
        maxPlayers: state.maxPlayers || 2,
        creator: state.creator,
        drawState: state.drawState || null,
        turnBuffer: state.turnBuffer
          ? { player: state.turnBuffer.player, throws: Array.isArray(state.turnBuffer.throws) ? state.turnBuffer.throws : [] }
          : null
      });
    }
  });

  socket.on('disconnect', () => {
    const { room, role, nickname } = socket.data || {};
    const userId = socket.data?.user?.id;
    if (userId) {
      unregisterOnlineSocket(userId, socket.id);
    }
    if (room && rooms[room]) {
      // Remove live presence tracking
      if (rooms[room].connected) {
        delete rooms[room].connected[socket.id];
      }
      // Non rimuovere i player dalla stanza: così un refresh non li fa sparire né cambia l'ordine.
      if (role === 'spettatore') {
        rooms[room].spettatori = rooms[room].spettatori.filter(id => id !== socket.id);
      }
      persistRoomState(room);
      emitMatchesUpdate();
      socket.to(room).emit('peer-left', { id: socket.id, role });
    }
  });
});

initStorage();
loadAllStates();
// Esegui prune all'avvio e ogni 24h
pruneOldMatches();
setInterval(pruneOldMatches, 24 * 60 * 60 * 1000);
// Checkpoint periodico WAL per evitare burst troppo grandi
setInterval(() => {
  if (storageDb) storageDb.run('PRAGMA wal_checkpoint(TRUNCATE)');
  if (usersDb) usersDb.run('PRAGMA wal_checkpoint(TRUNCATE)');
}, 5 * 60 * 1000);
// Cleanup rooms inattive ogni 5 minuti
setInterval(cleanupInactiveRooms, ROOM_CLEANUP_INTERVAL_MS);

server.listen(4000, '0.0.0.0', () => {
  console.log(`Signaling server ${usingHttps ? 'HTTPS' : 'HTTP'} in ascolto sulla porta 4000`);
});
