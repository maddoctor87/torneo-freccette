import fs from 'fs';
import path from 'path';
import sqlite3 from 'sqlite3';

/**
 * DatabaseService - Gestisce connessioni e operazioni database
 * Estratto dal monolite video-signaling.js per migliorare manutenibilità
 */
export class DatabaseService {
  constructor() {
    this.storageDb = null;
    this.usersDb = null;
    
    // Paths configurabili
    this.DATA_DIR = path.join(process.cwd(), 'data', 'single-matches');
    this.DB_PATH = path.join(this.DATA_DIR, 'matches.db');
    this.AV_DIR = path.join(this.DATA_DIR, 'av');
    this.LOG_DIR = path.join(this.DATA_DIR, 'logs');
    this.USERS_DB_PATH = path.join(process.cwd(), 'users.db');
  }

  /**
   * Inizializza le directory necessarie
   */
  ensureDataDir() {
    if (!fs.existsSync(this.DATA_DIR)) fs.mkdirSync(this.DATA_DIR, { recursive: true });
    if (!fs.existsSync(this.AV_DIR)) fs.mkdirSync(this.AV_DIR, { recursive: true });
    if (!fs.existsSync(this.LOG_DIR)) fs.mkdirSync(this.LOG_DIR, { recursive: true });
  }

  /**
   * Inizializza le connessioni database
   */
  async initStorage() {
    return new Promise((resolve, reject) => {
      this.ensureDataDir();
      sqlite3.verbose();
      
      // Database per match states
      this.storageDb = new sqlite3.Database(this.DB_PATH, (err) => {
        if (err) {
          console.error('Errore apertura storage DB:', err);
          reject(err);
          return;
        }
        
        this.storageDb.serialize(() => {
          // FASE 2: Abilita WAL mode e foreign keys
          this.storageDb.run('PRAGMA journal_mode = WAL', (err) => {
            if (err) console.warn('Warning setting WAL mode:', err.message);
            else console.log('✅ WAL mode enabled for storage DB');
          });
          this.storageDb.run('PRAGMA foreign_keys = ON');
          this.storageDb.run('PRAGMA synchronous = NORMAL');
          this.storageDb.run('PRAGMA cache_size = -2000'); // 2MB cache
          
          this.storageDb.run(
            `CREATE TABLE IF NOT EXISTS match_states (
              id TEXT PRIMARY KEY,
              data TEXT NOT NULL,
              finished INTEGER DEFAULT 0,
              updated_at TEXT DEFAULT (datetime('now')),
              players_count INTEGER,
              status TEXT
            )`
          );
          
          // Aggiungi colonne se mancanti (ignora errori)
          this.storageDb.run(`ALTER TABLE match_states ADD COLUMN players_count INTEGER`, () => {});
          this.storageDb.run(`ALTER TABLE match_states ADD COLUMN status TEXT`, () => {});
          
          // FASE 2: Aggiungi indici per performance
          this.createStorageIndexes();
        });
      });

      // Database utenti per rating
      this.usersDb = new sqlite3.Database(this.USERS_DB_PATH, (err) => {
        if (err) {
          console.error('Errore apertura users DB:', err);
          reject(err);
          return;
        }
        
        this.usersDb.serialize(() => {
          // FASE 2: Abilita WAL mode e foreign keys per users DB
          this.usersDb.run('PRAGMA journal_mode = WAL', (err) => {
            if (err) console.warn('Warning setting WAL mode:', err.message);
            else console.log('✅ WAL mode enabled for users DB');
          });
          this.usersDb.run('PRAGMA foreign_keys = ON');
          this.usersDb.run('PRAGMA synchronous = NORMAL');
          this.usersDb.run('PRAGMA cache_size = -4000'); // 4MB cache
          
          this.usersDb.run(`ALTER TABLE users ADD COLUMN online INTEGER DEFAULT 0`, () => {});
          // Reset online users at startup
          this.usersDb.run('UPDATE users SET online = 0', [], () => {});
          
          // Tabelle rating globale
          this.createRatingTables().then(() => {
            // FASE 2: Crea indici per performance
            return this.createDatabaseIndexes();
          }).then(() => {
            console.log('✅ DatabaseService initialized successfully');
            resolve();
          }).catch(reject);
        });
      });
    });
  }

  /**
   * Crea tabelle rating e stagioni
   */
  async createRatingTables() {
    return new Promise((resolve, reject) => {
      const queries = [
        `CREATE TABLE IF NOT EXISTS user_ratings (
          user_id INTEGER UNIQUE,
          nickname TEXT UNIQUE,
          sr_301 REAL DEFAULT 1500,
          sr_501 REAL DEFAULT 1500,
          matches_301 INTEGER DEFAULT 0,
          matches_501 INTEGER DEFAULT 0,
          updated_at TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS user_stats (
          nickname TEXT UNIQUE,
          total_points INTEGER DEFAULT 0,
          total_darts INTEGER DEFAULT 0,
          points_first9 INTEGER DEFAULT 0,
          darts_first9 INTEGER DEFAULT 0,
          matches INTEGER DEFAULT 0,
          updated_at TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS rating_seasons (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT,
          status TEXT DEFAULT 'active',
          started_at TEXT,
          ended_at TEXT,
          planned_start_date TEXT,
          duration_months INTEGER
        )`,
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
        )`,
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
        )`,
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
      ];

      let completed = 0;
      queries.forEach(query => {
        this.usersDb.run(query, (err) => {
          if (err) {
            console.warn('Warning creating table:', err.message);
          }
          completed++;
          if (completed === queries.length) {
            resolve();
          }
        });
      });
    });
  }

  /**
   * Salva stato match nel database
   */
  saveMatchState(roomId, matchData, callback) {
    if (!this.storageDb) {
      if (callback) callback(new Error('Database not initialized'));
      return;
    }

    const serialized = JSON.stringify(matchData);
    const finished = matchData.finished ? 1 : 0;
    const playersCount = matchData.players?.length || 0;
    const status = matchData.status || 'active';

    this.storageDb.run(
      `INSERT OR REPLACE INTO match_states 
       (id, data, finished, updated_at, players_count, status) 
       VALUES (?, ?, ?, datetime('now'), ?, ?)`,
      [roomId, serialized, finished, playersCount, status],
      callback
    );
  }

  /**
   * Carica stato match dal database
   */
  loadMatchState(roomId, callback) {
    if (!this.storageDb) {
      if (callback) callback(new Error('Database not initialized'));
      return;
    }

    this.storageDb.get(
      'SELECT * FROM match_states WHERE id = ?',
      [roomId],
      (err, row) => {
        if (err) {
          callback(err);
          return;
        }
        
        if (!row) {
          callback(null, null);
          return;
        }

        try {
          const matchData = JSON.parse(row.data);
          callback(null, matchData);
        } catch (parseErr) {
          callback(parseErr);
        }
      }
    );
  }

  /**
   * Aggiorna stato online utente
   */
  setUserOnline(userId, online, callback) {
    if (!this.usersDb || userId === null || userId === undefined) {
      if (callback) callback();
      return;
    }

    this.usersDb.run(
      'UPDATE users SET online = ? WHERE id = ?',
      [online ? 1 : 0, userId],
      (err) => {
        if (err) {
          console.warn('Errore aggiornamento online users:', err.message);
        }
        if (callback) callback(err);
      }
    );
  }

  /**
   * Ottieni tutti i match pubblicati
   */
  getPublishedMatches(callback) {
    if (!this.storageDb) {
      if (callback) callback(new Error('Database not initialized'));
      return;
    }

    this.storageDb.all(
      'SELECT * FROM match_states WHERE finished = 0 ORDER BY updated_at DESC',
      [],
      callback
    );
  }

  /**
   * Ottieni match completati
   */
  getCompletedMatches(callback) {
    if (!this.storageDb) {
      if (callback) callback(new Error('Database not initialized'));
      return;
    }

    this.storageDb.all(
      'SELECT * FROM match_states WHERE finished = 1 ORDER BY updated_at DESC LIMIT 50',
      [],
      callback
    );
  }

  /**
   * Crea indici per storage database
   */
  createStorageIndexes() {
    const indexes = [
      'CREATE INDEX IF NOT EXISTS idx_match_states_finished ON match_states(finished)',
      'CREATE INDEX IF NOT EXISTS idx_match_states_updated ON match_states(updated_at DESC)',
      'CREATE INDEX IF NOT EXISTS idx_match_states_status ON match_states(status)',
      'CREATE INDEX IF NOT EXISTS idx_match_states_players_count ON match_states(players_count)'
    ];

    indexes.forEach(indexQuery => {
      this.storageDb.run(indexQuery, (err) => {
        if (err) console.warn('Warning creating storage index:', err.message);
      });
    });

    console.log('✅ Storage database indexes created');
  }

  /**
   * FASE 2: Crea indici per performance ottimali
   */
  async createDatabaseIndexes() {
    return new Promise((resolve) => {
      const indexes = [
        // Indici per user_ratings (query principali)
        'CREATE INDEX IF NOT EXISTS idx_user_ratings_nickname ON user_ratings(nickname)',
        'CREATE INDEX IF NOT EXISTS idx_user_ratings_sr_301 ON user_ratings(sr_301 DESC)',
        'CREATE INDEX IF NOT EXISTS idx_user_ratings_sr_501 ON user_ratings(sr_501 DESC)',
        'CREATE INDEX IF NOT EXISTS idx_user_ratings_matches_301 ON user_ratings(matches_301)',
        'CREATE INDEX IF NOT EXISTS idx_user_ratings_matches_501 ON user_ratings(matches_501)',
        
        // Indice composito per ranking overall (risolve query N+1)
        `CREATE INDEX IF NOT EXISTS idx_user_ratings_overall ON user_ratings(
          ((SQRT(COALESCE(matches_501, 1)) * COALESCE(sr_501, 1500) + 
             SQRT(COALESCE(matches_301, 1)) * COALESCE(sr_301, 1500)) /
            (SQRT(COALESCE(matches_501, 1)) + SQRT(COALESCE(matches_301, 1)))) DESC
        )`,
        
        // Indici per user_stats
        'CREATE INDEX IF NOT EXISTS idx_user_stats_nickname ON user_stats(nickname)',
        'CREATE INDEX IF NOT EXISTS idx_user_stats_total_points ON user_stats(total_points DESC)',
        'CREATE INDEX IF NOT EXISTS idx_user_stats_matches ON user_stats(matches DESC)',
        
        // Indici per users table
        'CREATE INDEX IF NOT EXISTS idx_users_online ON users(online)',
        'CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)',
        'CREATE INDEX IF NOT EXISTS idx_users_nickname ON users(nickname)',
        
        // Indici per season tables
        'CREATE INDEX IF NOT EXISTS idx_rating_seasons_status ON rating_seasons(status)',
        'CREATE INDEX IF NOT EXISTS idx_rating_season_results_season ON rating_season_results(season_id)',
        'CREATE INDEX IF NOT EXISTS idx_rating_season_results_nickname ON rating_season_results(nickname)',
        'CREATE INDEX IF NOT EXISTS idx_user_season_ratings_season ON user_season_ratings(season_id)',
        'CREATE INDEX IF NOT EXISTS idx_user_season_stats_season ON user_season_stats(season_id)'
      ];

      let completed = 0;
      indexes.forEach(indexQuery => {
        this.usersDb.run(indexQuery, (err) => {
          if (err) {
            console.warn('Warning creating index:', err.message);
          }
          completed++;
          if (completed === indexes.length) {
            console.log('✅ Database performance indexes created');
            resolve();
          }
        });
      });
    });
  }

  /**
   * Chiude connessioni database
   */
  close() {
    if (this.storageDb) {
      this.storageDb.close((err) => {
        if (err) console.error('Errore chiusura storage DB:', err);
      });
    }
    
    if (this.usersDb) {
      this.usersDb.close((err) => {
        if (err) console.error('Errore chiusura users DB:', err);
      });
    }
  }
}