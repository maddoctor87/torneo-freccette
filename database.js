import sqlite3 from 'sqlite3';

const db = new sqlite3.Database('./users.db', (err) => {
  if (err) {
    console.error('Errore durante l\'apertura del database:', err.message);
  } else {
    console.log('Connesso al database SQLite.');
    // Abilita WAL mode per migliori performance concorrenti
    db.run('PRAGMA journal_mode = WAL;');
    db.run('PRAGMA synchronous = NORMAL;');
    db.run('PRAGMA cache_size = 10000;');
    db.run('PRAGMA foreign_keys = ON;');
  }
});

// Crea la tabella utenti se non esiste
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      nickname TEXT UNIQUE NOT NULL,
      role TEXT DEFAULT 'player',
      profile_photo TEXT,
      profile_banner TEXT,
      layout_style TEXT DEFAULT 'beta00',
      online INTEGER DEFAULT 0,
      refresh_token TEXT
    )
  `, (err) => {
    if (err) {
      console.error('Errore durante la creazione della tabella users:', err.message);
    } else {
      console.log('Tabella utenti pronta.');
    }
  });

  db.run(`
    CREATE TABLE IF NOT EXISTS results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tournament_id INTEGER NOT NULL,
      match_id INTEGER NOT NULL,
      result TEXT,
      FOREIGN KEY (tournament_id) REFERENCES tournaments(id)
    )
  `, (err) => {
    if (err) {
      console.error('Errore durante la creazione della tabella results:', err.message);
    } else {
      console.log('Tabella results pronta.');
    }
  });

  db.run(`
    CREATE TABLE IF NOT EXISTS tournaments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      start_time TEXT,
      game_mode TEXT,
      variant TEXT,
      best_of INTEGER,
      finish_rule TEXT DEFAULT 'single-out',
      in_rule TEXT DEFAULT 'any-in',
      play_mode TEXT DEFAULT 'online',
      organizer TEXT NOT NULL,
      arbitro TEXT,
      published INTEGER DEFAULT 0,
      FOREIGN KEY (organizer) REFERENCES users(nickname)
    )
  `, (err) => {
    if (err) {
      console.error('Errore durante la creazione della tabella tournaments:', err.message);
    } else {
      console.log('Tabella tournaments pronta.');
    }
  });

  db.run(`
    CREATE TABLE IF NOT EXISTS tournament_players (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tournament_id INTEGER NOT NULL,
      nickname TEXT NOT NULL,
      role TEXT DEFAULT 'real',
      FOREIGN KEY (tournament_id) REFERENCES tournaments(id),
      FOREIGN KEY (nickname) REFERENCES users(nickname)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS brackets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tournament_id INTEGER NOT NULL,
      round INTEGER,
      match INTEGER,
      player1 TEXT,
      player2 TEXT,
      room_id TEXT,
      data TEXT,
      FOREIGN KEY (tournament_id) REFERENCES tournaments(id)
    )
  `);
  // Migrazioni tabelle già esistenti: aggiungi colonne se mancanti
  db.run(`ALTER TABLE brackets ADD COLUMN round INTEGER`, () => {});
  db.run(`ALTER TABLE brackets ADD COLUMN match INTEGER`, () => {});
  db.run(`ALTER TABLE brackets ADD COLUMN player1 TEXT`, () => {});
  db.run(`ALTER TABLE brackets ADD COLUMN player2 TEXT`, () => {});
  db.run(`ALTER TABLE brackets ADD COLUMN room_id TEXT`, () => {});

  // Migrazione tabella brackets legacy (tournament_id PRIMARY KEY) -> schema multi-riga
  db.all(`PRAGMA table_info(brackets)`, (err, columns) => {
    if (err || !columns) return;
    const hasId = columns.some(col => col.name === 'id');
    if (hasId) return;
    db.serialize(() => {
      db.run(`ALTER TABLE brackets RENAME TO brackets_old`);
      db.run(`
        CREATE TABLE IF NOT EXISTS brackets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tournament_id INTEGER NOT NULL,
          round INTEGER,
          match INTEGER,
          player1 TEXT,
          player2 TEXT,
          room_id TEXT,
          data TEXT,
          FOREIGN KEY (tournament_id) REFERENCES tournaments(id)
        )
      `);
      db.run(
        `INSERT INTO brackets (tournament_id, data)
         SELECT tournament_id, data FROM brackets_old`,
        () => {
          db.run(`DROP TABLE brackets_old`);
        }
      );
    });
  });

  db.run(`
    CREATE TABLE IF NOT EXISTS single_matches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      player1 TEXT NOT NULL,
      player2 TEXT NOT NULL,
      best_of INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      status TEXT DEFAULT 'open'
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS user_devices (
      user_id INTEGER PRIMARY KEY,
      audio_device_id TEXT,
      audio_label TEXT,
      video_device_id TEXT,
      video_label TEXT,
      video_resolution TEXT,
      video_fps INTEGER,
      muted_by_default INTEGER DEFAULT 1,
      video_enabled INTEGER DEFAULT 1,
      video_zoom_local REAL DEFAULT 1.0,
      autoscore_calibration TEXT,
      updated_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  // Migrazioni additive
  db.run(`ALTER TABLE users ADD COLUMN profile_photo TEXT`, () => {});
  db.run(`ALTER TABLE users ADD COLUMN profile_banner TEXT`, () => {});
  db.run(`ALTER TABLE users ADD COLUMN layout_style TEXT`, () => {});
  db.run(`ALTER TABLE users ADD COLUMN online INTEGER DEFAULT 0`, () => {});
  db.run(`ALTER TABLE users ADD COLUMN refresh_token TEXT`, () => {});
  db.run(`ALTER TABLE users ADD COLUMN password_reset_token TEXT`, () => {});
  db.run(`ALTER TABLE users ADD COLUMN password_reset_expires_at TEXT`, () => {});
  db.run(`ALTER TABLE tournaments ADD COLUMN arbitro TEXT`, () => {});
  db.run(`ALTER TABLE tournaments ADD COLUMN variant TEXT`, () => {});
  db.run(`ALTER TABLE tournaments ADD COLUMN finish_rule TEXT`, () => {});
  db.run(`ALTER TABLE tournaments ADD COLUMN in_rule TEXT`, () => {});
  db.run(`ALTER TABLE tournaments ADD COLUMN play_mode TEXT DEFAULT 'online'`, () => {});
  db.run(`ALTER TABLE user_devices ADD COLUMN video_enabled INTEGER`, () => {});
  db.run(`ALTER TABLE user_devices ADD COLUMN video_resolution TEXT`, () => {});
  db.run(`ALTER TABLE user_devices ADD COLUMN video_fps INTEGER`, () => {});
  db.run(`ALTER TABLE user_devices ADD COLUMN video_zoom_local REAL DEFAULT 1.0`, () => {});
  db.run(`ALTER TABLE user_devices ADD COLUMN autoscore_calibration TEXT`, () => {});

  // Rating e stats giocatori
  db.run(`
    CREATE TABLE IF NOT EXISTS user_ratings (
      user_id INTEGER UNIQUE,
      nickname TEXT UNIQUE,
      sr_301 REAL DEFAULT 1500,
      sr_501 REAL DEFAULT 1500,
      matches_301 INTEGER DEFAULT 0,
      matches_501 INTEGER DEFAULT 0,
      updated_at TEXT
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS user_stats (
      nickname TEXT UNIQUE,
      total_points INTEGER DEFAULT 0,
      total_darts INTEGER DEFAULT 0,
      points_first9 INTEGER DEFAULT 0,
      darts_first9 INTEGER DEFAULT 0,
      matches INTEGER DEFAULT 0,
      updated_at TEXT
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS user_match_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nickname TEXT NOT NULL,
      match_id TEXT NOT NULL,
      mode TEXT,
      avg REAL,
      first9 REAL,
      total_points INTEGER,
      total_darts INTEGER,
      match_date TEXT,
      details TEXT,
      UNIQUE(nickname, match_id)
    )
  `);

  // Migrazioni additive
  db.run(`ALTER TABLE user_match_history ADD COLUMN details TEXT`, () => {});

  // Seasons per il rating (metadati; i reset avvengono su user_ratings)
  db.run(`
    CREATE TABLE IF NOT EXISTS rating_seasons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT,
      status TEXT DEFAULT 'active',
      started_at TEXT,
      ended_at TEXT,
      planned_start_date TEXT,
      duration_months INTEGER
    )
  `);
  // Migrazioni additive per rating_seasons
  db.run(`ALTER TABLE rating_seasons ADD COLUMN planned_start_date TEXT`, () => {});
  db.run(`ALTER TABLE rating_seasons ADD COLUMN duration_months INTEGER`, () => {});

  // Albo d'oro seasons: snapshot delle classifiche a fine season
  db.run(`
    CREATE TABLE IF NOT EXISTS rating_season_results (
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
    )
  `);

  // Rating per singola season (separato dal rating globale)
  db.run(`
    CREATE TABLE IF NOT EXISTS user_season_ratings (
      season_id INTEGER NOT NULL,
      nickname TEXT NOT NULL,
      sr_301 REAL DEFAULT 1500,
      sr_501 REAL DEFAULT 1500,
      matches_301 INTEGER DEFAULT 0,
      matches_501 INTEGER DEFAULT 0,
      updated_at TEXT,
      PRIMARY KEY (season_id, nickname),
      FOREIGN KEY (season_id) REFERENCES rating_seasons(id)
    )
  `);

  // Stats per singola season
  db.run(`
    CREATE TABLE IF NOT EXISTS user_season_stats (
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
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS training_sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      routine_id TEXT NOT NULL,
      routine_title TEXT,
      status TEXT DEFAULT 'in_progress',
      data TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  // Indici per ottimizzare le query più comuni
  db.run(`CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_users_nickname ON users(nickname)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_users_refresh_token ON users(refresh_token)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_tournaments_organizer ON tournaments(organizer)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_tournaments_published ON tournaments(published)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_tournament_players_tournament_id ON tournament_players(tournament_id)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_tournament_players_nickname ON tournament_players(nickname)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_brackets_tournament_id ON brackets(tournament_id)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_brackets_room_id ON brackets(room_id)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_user_ratings_nickname ON user_ratings(nickname)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_user_stats_nickname ON user_stats(nickname)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_user_match_history_nickname ON user_match_history(nickname)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_user_match_history_match_id ON user_match_history(match_id)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_user_season_ratings_season_nickname ON user_season_ratings(season_id, nickname)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_user_season_stats_season_nickname ON user_season_stats(season_id, nickname)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_training_sessions_user_id ON training_sessions(user_id)`, () => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_training_sessions_status ON training_sessions(status)`, () => {});
});

export default db; // Usa "export default" invece di "module.exports"
