import express from 'express';
import db from '../database.js';
import fs from 'fs';
import path from 'path';
import authenticateToken from '../middlewares/authenticateToken.js';

const router = express.Router();

// Lista utenti (solo admin)
router.get('/admin/users', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Accesso negato' });
  }

  db.all(
    'SELECT id, email, nickname, role FROM users ORDER BY id ASC',
    [],
    (err, rows) => {
      if (err) return res.status(500).json({ error: 'Errore durante il recupero degli utenti.' });
      res.json(rows || []);
    }
  );
});

// Health check admin (solo admin)
router.get('/admin/health', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Accesso negato' });
  }
  const uptimeSeconds = Math.floor(process.uptime());
  const startedAt = new Date(Date.now() - uptimeSeconds * 1000).toISOString();
  db.get('SELECT 1 AS ok', [], (err, row) => {
    const dbOk = !err && row && row.ok === 1;
    res.json({
      ok: dbOk,
      timestamp: new Date().toISOString(),
      uptimeSeconds,
      startedAt,
      nodeEnv: process.env.NODE_ENV || 'development',
      db: {
        ok: dbOk
      }
    });
  });
});

// Statistiche frame validi autoscore (solo admin)
router.get('/admin/autoscore/stats', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Accesso negato' });
  }
  const baseDir = path.resolve(process.cwd(), 'autoscore-captures');
  const validCode = /^(M|SB|DB|D(?:[1-9]|1\d|20)|T(?:[1-9]|1\d|20)|S(?:[1-9]|1\d|20)(?:I|O))$/;
  const noteRe = /^pred\s+([A-Z0-9]+)\s+atteso\s+([A-Z0-9]+)(\s*-\s*.+)?(\s*\[borderline\])?$/i;
  const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d);

  let validFrames = 0;
  let totalFrames = 0;

  try {
    if (!fs.existsSync(baseDir)) return res.json({ validFrames: 0, totalFrames: 0 });
    const days = fs.readdirSync(baseDir).filter((d) => isDay(d));
    for (const day of days) {
      const dayDir = path.join(baseDir, day);
      if (!fs.statSync(dayDir).isDirectory()) continue;
      const files = fs.readdirSync(dayDir).filter((f) => f.endsWith('.json'));
      for (const f of files) {
        totalFrames += 1;
        try {
          const d = JSON.parse(fs.readFileSync(path.join(dayDir, f), 'utf8'));
          const pred = (d.predictedCode || '').trim();
          const exp = (d.expectedCode || '').trim();
          const note = (d.note || '').trim();
          let ok = !!exp && validCode.test(exp) && (!pred || validCode.test(pred));
          if (note) {
            const m = note.match(noteRe);
            if (!m) ok = false;
            else {
              if (pred && m[1].toUpperCase() !== pred.toUpperCase()) ok = false;
              if (exp && m[2].toUpperCase() !== exp.toUpperCase()) ok = false;
            }
          }
          if (ok) validFrames += 1;
        } catch {
          // skip invalid json
        }
      }
    }
    return res.json({ validFrames, totalFrames });
  } catch (err) {
    return res.status(500).json({ error: 'Errore lettura statistiche autoscore.' });
  }
});

// Aggiorna ruolo utente
router.put('/admin/users/:id/role', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Accesso negato' });
  }
  const { role } = req.body || {};
  if (!['admin', 'player', 'user'].includes(role)) {
    return res.status(400).json({ error: 'Ruolo non valido' });
  }
  db.run('UPDATE users SET role = ? WHERE id = ?', [role, req.params.id], function (err) {
    if (err) return res.status(500).json({ error: 'Errore durante l\'aggiornamento del ruolo.' });
    if (this.changes === 0) return res.status(404).json({ error: 'Utente non trovato.' });
    res.json({ message: 'Ruolo aggiornato.', role });
  });
});

// Pulisce i dati dei tornei e match, lasciando intatti gli utenti
router.delete('/admin/clean-database', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Accesso negato' });
  }

  const deleteStatements = [
    'DELETE FROM results',
    'DELETE FROM brackets',
    'DELETE FROM tournament_players',
    'DELETE FROM tournaments',
    'DELETE FROM single_matches',
    'DELETE FROM single_matches_v2',
    'DELETE FROM training_sessions',
  ];

  const rollbackAndRespond = () => {
    db.run('ROLLBACK', (rollbackErr) => {
      if (rollbackErr) {
        console.error('Errore rollback clean-database:', rollbackErr);
      }
      return res.status(500).json({ error: 'Errore durante la pulizia del database.' });
    });
  };

  db.serialize(() => {
    db.run('BEGIN IMMEDIATE', (beginErr) => {
      if (beginErr) {
        console.error('Errore BEGIN clean-database:', beginErr);
        return res.status(500).json({ error: 'Errore durante la pulizia del database.' });
      }

      let idx = 0;
      const runNextDelete = () => {
        if (idx >= deleteStatements.length) {
          return db.run('COMMIT', (commitErr) => {
            if (commitErr) {
              console.error('Errore COMMIT clean-database:', commitErr);
              return rollbackAndRespond();
            }
            return res.json({ message: 'Dati tornei e match rimossi (utenti lasciati intatti).' });
          });
        }

        const sql = deleteStatements[idx];
        idx += 1;
        db.run(sql, (deleteErr) => {
          if (deleteErr) {
            console.error(`Errore query clean-database (${sql}):`, deleteErr);
            return rollbackAndRespond();
          }
          return runNextDelete();
        });
      };

      return runNextDelete();
    });
  });
});

// Elimina un utente (solo admin)
router.delete('/admin/users/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Accesso negato' });
  }
  const userId = req.params.id;
  db.run('DELETE FROM users WHERE id = ?', [userId], function (err) {
    if (err) return res.status(500).json({ error: 'Errore durante l\'eliminazione.' });
    if (this.changes === 0) return res.status(404).json({ error: 'Utente non trovato.' });
    res.json({ message: 'Utente eliminato.' });
  });
});

// Restituisce le seasons del rating (storico, ultima per prima)
router.get('/admin/rating-seasons', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Accesso negato' });
  }
  db.all(
    'SELECT id, name, status, started_at, ended_at, planned_start_date, duration_months FROM rating_seasons ORDER BY id DESC',
    [],
    (err, rows) => {
      if (err) return res.status(500).json({ error: 'Errore durante il recupero delle seasons.' });
      res.json(rows || []);
    }
  );
});

// Avvia una nuova season per il rating
router.post('/admin/rating-seasons/start', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Accesso negato' });
  }
  const { name, startDate, durationMonths } = req.body || {};
  db.get("SELECT id FROM rating_seasons WHERE status = 'active' LIMIT 1", [], (err, active) => {
    if (err) return res.status(500).json({ error: 'Errore DB durante la verifica season attiva.' });
    if (active) {
      return res.status(400).json({ error: 'Esiste già una season attiva.' });
    }
    const startedAt = new Date().toISOString();
    const trimmedName = (name || '').toString().trim();
    const finalName = trimmedName || `Season ${startedAt.substring(0, 10)}`;
    let plannedStartDate = null;
    if (startDate && typeof startDate === 'string' && startDate.trim()) {
      plannedStartDate = startDate.trim();
    }
    let duration = null;
    if (Number.isFinite(durationMonths)) {
      duration = durationMonths;
    } else if (typeof durationMonths === 'string' && durationMonths.trim()) {
      const parsed = Number.parseInt(durationMonths.trim(), 10);
      if (Number.isFinite(parsed) && parsed > 0 && parsed < 60) {
        duration = parsed;
      }
    }
    db.run(
      'INSERT INTO rating_seasons (name, status, started_at, planned_start_date, duration_months) VALUES (?, ?, ?, ?, ?)',
      [finalName, 'active', startedAt, plannedStartDate, duration],
      function (insertErr) {
        if (insertErr) return res.status(500).json({ error: 'Errore creazione nuova season.' });
        res.json({
          id: this.lastID,
          name: finalName,
          status: 'active',
          started_at: startedAt,
          ended_at: null,
          planned_start_date: plannedStartDate,
          duration_months: duration
        });
      }
    );
  });
});

// Chiude la season attiva (se presente)
router.post('/admin/rating-seasons/stop', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Accesso negato' });
  }
  db.get(
    "SELECT id, name, started_at FROM rating_seasons WHERE status = 'active' ORDER BY started_at DESC LIMIT 1",
    [],
    (err, active) => {
      if (err) return res.status(500).json({ error: 'Errore DB durante la ricerca della season attiva.' });
      if (!active) {
        return res.status(400).json({ error: 'Nessuna season attiva da chiudere.' });
      }
      const endedAt = new Date().toISOString();
      // Calcola classifica corrente dalla tabella di rating stagionale e archivia nell'albo d'oro
      db.all(
        'SELECT nickname, sr_301, sr_501, matches_301, matches_501 FROM user_season_ratings WHERE season_id = ?',
        [active.id],
        (errRatings, rows) => {
          if (errRatings) return res.status(500).json({ error: 'Errore lettura rating corrente.' });
          const list = Array.isArray(rows) ? rows : [];
          const withOverall = list.map((u) => {
            const m501 = u.matches_501 || 0;
            const m301 = u.matches_301 || 0;
            const w501 = Math.sqrt(m501 || 1);
            const w301 = Math.sqrt(m301 || 1);
            const sr501 = u.sr_501 || 1500;
            const sr301 = u.sr_301 || 1500;
            const denom = w501 + w301 || 1;
            const overall = (w501 * sr501 + w301 * sr301) / denom;
            return { ...u, overall };
          }).sort((a, b) => b.overall - a.overall);
          const now = new Date().toISOString();
          withOverall.forEach((u, idx) => {
            db.run(
              `INSERT INTO rating_season_results
                 (season_id, nickname, sr_301, sr_501, matches_301, matches_501, overall, rank_overall, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                active.id,
                u.nickname,
                u.sr_301,
                u.sr_501,
                u.matches_301,
                u.matches_501,
                u.overall,
                idx + 1,
                now
              ]
            );
          });
          // Chiudi la season (il rating globale rimane, quello stagionale è separato per season_id)
          db.run(
            'UPDATE rating_seasons SET status = ?, ended_at = ? WHERE id = ?',
            ['closed', endedAt, active.id],
            (updateErr) => {
              if (updateErr) return res.status(500).json({ error: 'Errore chiusura season attiva.' });
              res.json({
                id: active.id,
                name: active.name,
                status: 'closed',
                started_at: active.started_at,
                ended_at: endedAt
              });
            }
          );
        }
      );
    }
  );
});

// Reset completo dei rating per tutti i giocatori (non tocca le stats di carriera)
router.post('/admin/rating-seasons/reset-ratings', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Accesso negato' });
  }
  db.run('DELETE FROM user_ratings', [], (err) => {
    if (err) return res.status(500).json({ error: 'Errore durante il reset dei rating.' });
    res.json({ message: 'Rating resettato per tutti i giocatori.' });
  });
});

// Review UI helpers (autoscore captures)
router.get('/admin/autoscore/review-list', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accesso negato' });
  const date = String(req.query.date || new Date().toISOString().slice(0, 10));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'Data non valida' });
  const baseDir = path.resolve(process.cwd(), 'autoscore-captures', date);
  try {
    if (!fs.existsSync(baseDir)) return res.json({ date, items: [] });
    const items = fs.readdirSync(baseDir)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => {
        const id = f.replace(/\.json$/, '');
        let meta = {};
        try { meta = JSON.parse(fs.readFileSync(path.join(baseDir, f), 'utf8')); } catch { meta = {}; }
        return {
          id,
          expectedCode: meta.expectedCode || null,
          predictedCode: meta.predictedCode || null,
          confidence: meta.confidence ?? null,
          note: meta.note || null,
          dartsInFrame: meta.dartsInFrame ?? null,
          createdAt: meta.createdAt || null,
        };
      });
    return res.json({ date, items });
  } catch {
    return res.status(500).json({ error: 'Errore lettura review list.' });
  }
});

router.get('/admin/autoscore/review-image/:date/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accesso negato' });
  const { date, id } = req.params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^[a-zA-Z0-9\-]+$/.test(id)) return res.status(400).json({ error: 'Parametri non validi' });
  const imgPath = path.resolve(process.cwd(), 'autoscore-captures', date, `${id}.jpg`);
  if (!imgPath.startsWith(path.resolve(process.cwd(), 'autoscore-captures'))) return res.status(400).json({ error: 'Path non valido' });
  if (!fs.existsSync(imgPath)) return res.status(404).json({ error: 'Immagine non trovata' });
  res.sendFile(imgPath);
});

router.put('/admin/autoscore/review-item/:date/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accesso negato' });
  const { date, id } = req.params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^[a-zA-Z0-9\-]+$/.test(id)) return res.status(400).json({ error: 'Parametri non validi' });
  const jsonPath = path.resolve(process.cwd(), 'autoscore-captures', date, `${id}.json`);
  if (!jsonPath.startsWith(path.resolve(process.cwd(), 'autoscore-captures'))) return res.status(400).json({ error: 'Path non valido' });
  if (!fs.existsSync(jsonPath)) return res.status(404).json({ error: 'Item non trovato' });
  try {
    const current = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    const next = {
      ...current,
      expectedCode: req.body.expectedCode ?? current.expectedCode ?? null,
      note: req.body.note ?? current.note ?? null,
      dartsInFrame: Number.isFinite(Number(req.body.dartsInFrame)) ? Number(req.body.dartsInFrame) : current.dartsInFrame ?? null,
      reviewedAt: new Date().toISOString(),
      reviewedBy: req.user.id,
    };
    fs.writeFileSync(jsonPath, JSON.stringify(next, null, 2));
    return res.json({ ok: true, item: next });
  } catch {
    return res.status(500).json({ error: 'Errore aggiornamento review item.' });
  }
});

// Segmentation dataset review
const SEG_REVIEW_DIR = process.env.SEG_REVIEW_DIR || path.resolve(process.cwd(), 'segmentation-review/board-seg-v1-clean/data');
const VALID_SPLITS = new Set(['train', 'valid', 'test']);
const SEG_IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp'];

const resolveLocalSegImagePath = (split, id) => {
  const base = path.resolve(SEG_REVIEW_DIR);
  for (const ext of SEG_IMAGE_EXTS) {
    const p = path.resolve(SEG_REVIEW_DIR, split, 'images', `${id}${ext}`);
    if (!p.startsWith(base)) continue;
    if (fs.existsSync(p)) return p;
  }
  return null;
};

const resolveRemoteSegImageUrls = (split, id) => {
  const remoteBase = (process.env.SEG_REVIEW_REMOTE_BASE_URL || 'http://100.122.195.67:8777').replace(/\/$/, '');
  return SEG_IMAGE_EXTS.map((ext) => `${remoteBase}/${split}/images/${encodeURIComponent(id)}${ext}`);
};

router.get('/admin/seg-review/list', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accesso negato' });
  const split = String(req.query.split || 'train');
  if (!VALID_SPLITS.has(split)) return res.status(400).json({ error: 'Split non valido' });
  const lblDir = path.join(SEG_REVIEW_DIR, split, 'labels');
  try {
    if (!fs.existsSync(lblDir)) return res.json({ split, items: [], editedToday: 0 });
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    const files = fs.readdirSync(lblDir).filter((f) => f.endsWith('.txt')).sort();
    const itemMeta = files.map((f) => {
      const id = f.replace(/\.txt$/, '');
      const fullPath = path.join(lblDir, f);
      const st = fs.statSync(fullPath);
      return { id, modifiedAt: st.mtimeMs };
    });
    const items = itemMeta.map((x) => x.id);
    const editedToday = itemMeta.filter((x) => Number(x.modifiedAt) >= todayStart).length;

    res.json({ split, items, itemMeta, editedToday });
  } catch {
    res.status(500).json({ error: 'Errore lettura segmentation review list' });
  }
});

router.get('/admin/seg-review/item/:split/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accesso negato' });
  const { split, id } = req.params;
  if (!VALID_SPLITS.has(split) || !/^[a-zA-Z0-9._\-]+$/.test(id)) return res.status(400).json({ error: 'Parametri non validi' });
  const lblPath = path.resolve(SEG_REVIEW_DIR, split, 'labels', `${id}.txt`);
  if (!lblPath.startsWith(path.resolve(SEG_REVIEW_DIR))) return res.status(400).json({ error: 'Path non valido' });
  if (!fs.existsSync(lblPath)) return res.status(404).json({ error: 'Label non trovata' });
  try {
    const labelText = fs.readFileSync(lblPath, 'utf8');
    const localImagePath = resolveLocalSegImagePath(split, id);
    const hasImage = !!localImagePath;
    res.json({ split, id, labelText, hasImage });
  } catch {
    res.status(500).json({ error: 'Errore lettura item' });
  }
});

router.put('/admin/seg-review/item/:split/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accesso negato' });
  const { split, id } = req.params;
  if (!VALID_SPLITS.has(split) || !/^[a-zA-Z0-9._\-]+$/.test(id)) return res.status(400).json({ error: 'Parametri non validi' });
  const lblPath = path.resolve(SEG_REVIEW_DIR, split, 'labels', `${id}.txt`);
  if (!lblPath.startsWith(path.resolve(SEG_REVIEW_DIR))) return res.status(400).json({ error: 'Path non valido' });
  if (!fs.existsSync(lblPath)) return res.status(404).json({ error: 'Label non trovata' });
  const text = String(req.body?.labelText || '');
  try {
    fs.writeFileSync(lblPath, text.endsWith('\n') ? text : `${text}\n`);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Errore salvataggio label' });
  }
});

router.get('/admin/seg-review/image/:split/:id', authenticateToken, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Accesso negato' });
  const { split, id } = req.params;
  if (!VALID_SPLITS.has(split) || !/^[a-zA-Z0-9._\-]+$/.test(id)) return res.status(400).json({ error: 'Parametri non validi' });

  const localPath = resolveLocalSegImagePath(split, id);
  if (localPath) return res.sendFile(localPath);

  try {
    const candidates = resolveRemoteSegImageUrls(split, id);
    for (const remoteUrl of candidates) {
      const r = await fetch(remoteUrl);
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      res.setHeader('Content-Type', r.headers.get('content-type') || 'image/jpeg');
      return res.send(buf);
    }
    return res.status(404).json({ error: 'Immagine non trovata' });
  } catch {
    return res.status(500).json({ error: 'Errore fetch immagine remota' });
  }
});

export default router;
