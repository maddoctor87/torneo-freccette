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

  db.serialize(() => {
    db.run('DELETE FROM results');
    db.run('DELETE FROM brackets');
    db.run('DELETE FROM tournament_players');
    db.run('DELETE FROM tournaments');
    db.run('DELETE FROM single_matches');
    db.run('DELETE FROM single_matches_v2');
  });

  res.json({ message: 'Dati tornei e match rimossi (utenti lasciati intatti).' });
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

export default router;
