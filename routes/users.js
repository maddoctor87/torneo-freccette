import express from 'express';
import authenticateToken from '../middlewares/authenticateToken.js';
import db from '../database.js';

const router = express.Router();

// Profilo utente (recupera dati correnti dal DB, non solo dal token)
router.get('/me', authenticateToken, (req, res) => {
  db.get('SELECT id, email, nickname, role, profile_photo, profile_banner, layout_style FROM users WHERE id = ?', [req.user.id], (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    if (!row) return res.status(404).json({ error: 'Utente non trovato' });
    const nickname = row.nickname;
    // Recupera eventuale season attiva (solo se siamo dentro la finestra pianificata)
    db.get(
      "SELECT id, planned_start_date, duration_months, started_at FROM rating_seasons WHERE status = 'active' ORDER BY started_at DESC LIMIT 1",
      [],
      (errSeason, seasonRow) => {
        let seasonId = null;
        if (seasonRow && seasonRow.id) {
          const now = new Date();
          let start = null;
          if (seasonRow.planned_start_date) {
            const d = new Date(seasonRow.planned_start_date);
            if (!Number.isNaN(d.getTime())) start = d;
          }
          if (!start && seasonRow.started_at) {
            const d2 = new Date(seasonRow.started_at);
            if (!Number.isNaN(d2.getTime())) start = d2;
          }
          if (start && now >= start) {
            if (Number.isFinite(seasonRow.duration_months) && seasonRow.duration_months > 0) {
              const end = new Date(start);
              end.setMonth(end.getMonth() + seasonRow.duration_months);
              if (now < end) {
                seasonId = seasonRow.id;
              }
            } else {
              seasonId = seasonRow.id;
            }
          }
        }
        // Rating e stats globali (dalla registrazione)
        db.get('SELECT sr_301, sr_501, matches_301, matches_501 FROM user_ratings WHERE nickname = ?', [nickname], (errR, rating) => {
          const r = rating || {};
          db.get('SELECT total_points, total_darts, points_first9, darts_first9, matches FROM user_stats WHERE nickname = ?', [nickname], (errS, stats) => {
            const s = stats || {};
            const avg = s.total_darts > 0 ? (s.total_points / s.total_darts) * 3 : null;
            const first9 = s.darts_first9 > 0 ? (s.points_first9 / s.darts_first9) * 3 : null;
            // Rank overall globale
            db.all('SELECT nickname, sr_301, sr_501, matches_301, matches_501 FROM user_ratings', [], (errAll, rows) => {
              let rankOverall = null;
              if (rows && rows.length > 0) {
                const withOverall = rows.map(u => {
                  const m501 = u.matches_501 || 0;
                  const m301 = u.matches_301 || 0;
                  const w501 = Math.sqrt(m501 || 1);
                  const w301 = Math.sqrt(m301 || 1);
                  const sr501 = u.sr_501 || 1500;
                  const sr301 = u.sr_301 || 1500;
                  const denom = w501 + w301 || 1;
                  const overall = (w501 * sr501 + w301 * sr301) / denom;
                  return { nickname: u.nickname, overall };
                }).sort((a, b) => b.overall - a.overall);
                rankOverall = withOverall.findIndex(p => p.nickname === nickname);
                if (rankOverall !== -1) rankOverall += 1; // 1-based
                else rankOverall = null;
              }

              if (!seasonId) {
                // Nessuna season attiva: restituisci solo global
                return res.json({
                  id: row.id,
                  email: row.email,
                  nickname: row.nickname,
                  role: row.role,
                  profilePhoto: row.profile_photo || null,
                  profileBanner: row.profile_banner || null,
                  layoutStyle: row.layout_style || 'beta00',
                  rating: {
                    sr301: r.sr_301 || 1500,
                    sr501: r.sr_501 || 1500,
                    matches301: r.matches_301 || 0,
                    matches501: r.matches_501 || 0,
                    rankOverall
                  },
                  stats: {
                    avg,
                    first9: first9,
                    matches: s.matches || 0
                  },
                  ratingSeason: null,
                  statsSeason: null
                });
              }

              // Rating e stats per la season attiva
              db.get(
                'SELECT sr_301, sr_501, matches_301, matches_501 FROM user_season_ratings WHERE season_id = ? AND nickname = ?',
                [seasonId, nickname],
                (errRs, ratingSeasonRow) => {
                  const rs = ratingSeasonRow || {};
                  db.get(
                    'SELECT total_points, total_darts, points_first9, darts_first9, matches FROM user_season_stats WHERE season_id = ? AND nickname = ?',
                    [seasonId, nickname],
                    (errSs, statsSeasonRow) => {
                      const ss = statsSeasonRow || {};
                      const avgSeason = ss.total_darts > 0 ? (ss.total_points / ss.total_darts) * 3 : null;
                      const first9Season = ss.darts_first9 > 0 ? (ss.points_first9 / ss.darts_first9) * 3 : null;
                      // Rank overall di season
                      db.all(
                        'SELECT nickname, sr_301, sr_501, matches_301, matches_501 FROM user_season_ratings WHERE season_id = ?',
                        [seasonId],
                        (errAllSeason, seasonRows) => {
                          let rankSeasonOverall = null;
                          if (seasonRows && seasonRows.length > 0) {
                            const withOverallSeason = seasonRows.map(u => {
                              const m501 = u.matches_501 || 0;
                              const m301 = u.matches_301 || 0;
                              const w501 = Math.sqrt(m501 || 1);
                              const w301 = Math.sqrt(m301 || 1);
                              const sr501 = u.sr_501 || 1500;
                              const sr301 = u.sr_301 || 1500;
                              const denom = w501 + w301 || 1;
                              const overall = (w501 * sr501 + w301 * sr301) / denom;
                              return { nickname: u.nickname, overall };
                            }).sort((a, b) => b.overall - a.overall);
                            rankSeasonOverall = withOverallSeason.findIndex(p => p.nickname === nickname);
                            if (rankSeasonOverall !== -1) rankSeasonOverall += 1;
                            else rankSeasonOverall = null;
                          }

                          res.json({
                            id: row.id,
                            email: row.email,
                            nickname: row.nickname,
                            role: row.role,
                            profilePhoto: row.profile_photo || null,
                            profileBanner: row.profile_banner || null,
                            layoutStyle: row.layout_style || 'beta00',
                            // Rating globale
                            rating: {
                              sr301: r.sr_301 || 1500,
                              sr501: r.sr_501 || 1500,
                              matches301: r.matches_301 || 0,
                              matches501: r.matches_501 || 0,
                              rankOverall
                            },
                            // Stats globali
                            stats: {
                              avg,
                              first9: first9,
                              matches: s.matches || 0
                            },
                            // Rating di season corrente
                            ratingSeason: {
                              sr301: rs.sr_301 || 1500,
                              sr501: rs.sr_501 || 1500,
                              matches301: rs.matches_301 || 0,
                              matches501: rs.matches_501 || 0,
                              rankOverall: rankSeasonOverall
                            },
                            // Stats di season corrente
                            statsSeason: {
                              avg: avgSeason,
                              first9: first9Season,
                              matches: ss.matches || 0
                            }
                          });
                        }
                      );
                    }
                  );
                }
              );
            });
          });
        });
      }
    );
  });
});

// Preferenze dispositivi AV
router.get('/me/devices', authenticateToken, (req, res) => {
  db.get('SELECT audio_device_id, audio_label, video_device_id, video_label, video_resolution, video_fps, muted_by_default, video_enabled FROM user_devices WHERE user_id = ?', [req.user.id], (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    if (!row) return res.json(null);
    res.json({
      audioDeviceId: row.audio_device_id || '',
      audioLabel: row.audio_label || '',
      videoDeviceId: row.video_device_id || '',
      videoLabel: row.video_label || '',
      videoResolution: row.video_resolution || '',
      videoFps: row.video_fps || null,
      mutedByDefault: !!row.muted_by_default,
      videoEnabled: row.video_enabled === null || row.video_enabled === undefined ? true : !!row.video_enabled
    });
  });
});

router.post('/me/devices', authenticateToken, (req, res) => {
  const {
    audioDeviceId,
    audioLabel,
    videoDeviceId,
    videoLabel,
    videoResolution = '',
    videoFps = null,
    mutedByDefault = true,
    videoEnabled = true
  } = req.body || {};
  db.run(
    `INSERT INTO user_devices (user_id, audio_device_id, audio_label, video_device_id, video_label, video_resolution, video_fps, muted_by_default, video_enabled, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET
       audio_device_id=excluded.audio_device_id,
       audio_label=excluded.audio_label,
       video_device_id=excluded.video_device_id,
       video_label=excluded.video_label,
       video_resolution=excluded.video_resolution,
       video_fps=excluded.video_fps,
       muted_by_default=excluded.muted_by_default,
       video_enabled=excluded.video_enabled,
       updated_at=excluded.updated_at`,
    [
      req.user.id,
      audioDeviceId || '',
      audioLabel || '',
      videoDeviceId || '',
      videoLabel || '',
      videoResolution || '',
      videoFps || null,
      mutedByDefault ? 1 : 0,
      videoEnabled ? 1 : 0
    ],
    function (err) {
      if (err) {
        console.error('Errore salvataggio dispositivi:', err.message);
        return res.status(500).json({ error: `Errore salvataggio dispositivi: ${err.message}` });
      }
      res.json({ ok: true });
    }
  );
});

// Aggiorna profilo (nickname, foto)
router.post('/me/profile', authenticateToken, (req, res) => {
  const { nickname, profilePhoto, profileBanner, layoutStyle } = req.body || {};
  if (!nickname) return res.status(400).json({ error: 'Nickname richiesto' });
  db.get('SELECT id FROM users WHERE nickname = ? AND id != ?', [nickname, req.user.id], (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    if (row) return res.status(409).json({ error: 'Nickname già in uso' });
    db.run(
      'UPDATE users SET nickname = ?, profile_photo = ?, profile_banner = ?, layout_style = ? WHERE id = ?',
      [nickname, profilePhoto || null, profileBanner || null, layoutStyle || 'beta00', req.user.id],
      function (err2) {
        if (err2) return res.status(500).json({ error: 'Errore aggiornamento profilo' });
        res.json({
          ok: true,
          nickname,
          profilePhoto: profilePhoto || null,
          profileBanner: profileBanner || null,
          layoutStyle: layoutStyle || 'beta00'
        });
      }
    );
  });
});

// Lista utenti (admin)
router.get('/admin/users', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Accesso negato' });
  }
  db.all('SELECT id, email, nickname, role, profile_photo FROM users', [], (err, rows) => {
    if (err) return res.status(500).json({ error: 'Errore durante il recupero degli utenti.' });
    res.json(rows);
  });
});

// Aggiorna stato online sul DB (usato dalla dashboard)
router.post('/mark-online', authenticateToken, (req, res) => {
  const userId = req.user.id;
  db.run('UPDATE users SET online = 1 WHERE id = ?', [userId], (err) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    res.json({ ok: true });
  });
});

// Segna offline
router.post('/mark-offline', authenticateToken, (req, res) => {
  const userId = req.user.id;
  db.run('UPDATE users SET online = 0 WHERE id = ?', [userId], (err) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    res.json({ ok: true });
  });
});

// Restituisce gli utenti online dal DB
router.get('/online-users', authenticateToken, (req, res) => {
  db.all('SELECT id, nickname FROM users WHERE online = 1', [], (err, rows) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    res.json(rows);
  });
});

// Storico match per utente loggato
router.get('/me/history', authenticateToken, (req, res) => {
  db.all(
    `SELECT match_id, mode, avg, first9, total_points, total_darts, match_date, details
     FROM user_match_history
     WHERE nickname = ?
     ORDER BY datetime(match_date) DESC`,
    [req.user.nickname],
    (err, rows) => {
      if (err) return res.status(500).json({ error: 'Errore DB' });
      const parsed = (rows || []).map(r => {
        let details = null;
        if (r.details) {
          try { details = JSON.parse(r.details); } catch { details = null; }
        }
        return { ...r, details };
      });
      res.json(parsed);
    }
  );
});

// Season rating attiva (sola lettura, per dashboard/classifiche)
router.get('/rating-season-active', authenticateToken, (req, res) => {
  db.get(
    "SELECT id, name, status, started_at, ended_at, planned_start_date, duration_months FROM rating_seasons WHERE status = 'active' ORDER BY started_at DESC LIMIT 1",
    [],
    (err, row) => {
      if (err) return res.status(500).json({ error: 'Errore DB durante il recupero della season attiva.' });
      if (!row) return res.json(null);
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
        return res.json(null);
      }
      let plannedEndDate = null;
      if (Number.isFinite(row.duration_months) && row.duration_months > 0) {
        const end = new Date(start);
        end.setMonth(end.getMonth() + row.duration_months);
        if (now >= end) {
          return res.json(null);
        }
        plannedEndDate = end.toISOString();
      }
      res.json({
        ...row,
        planned_end_date: plannedEndDate
      });
    }
  );
});

export default router;
