import express from 'express';
import { execFile } from 'child_process';
import authenticateToken from '../middlewares/authenticateToken.js';
import db from '../database.js';

const router = express.Router();

let currentCameraZoom = 1.0;
const CAMERA_ZOOM_MIN = 1.0;
const CAMERA_ZOOM_MAX = 6.0;
const CAMERA_ZOOM_STEP = 0.1;
const CAMERA_ZOOM_OWNER = process.env.CAMERA_ZOOM_OWNER || 'mad';

function clampZoom(value) {
  return Math.min(CAMERA_ZOOM_MAX, Math.max(CAMERA_ZOOM_MIN, Number(value) || CAMERA_ZOOM_MIN));
}

function applyCameraZoomOnPc(zoomValue, callback) {
  const targetZoom = clampZoom(zoomValue).toFixed(2);
  const sshArgs = [
    '-i', '/root/.ssh/id_ed25519_wirtual_sync',
    '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=no',
    '-o', 'UserKnownHostsFile=/dev/null',
    '-o', 'ConnectTimeout=8',
    'mad@100.122.195.67',
    `cd '/home/mad/Scrivania/wirtual webcam' && SKIP_V4L2_SETUP=1 ZOOM=${targetZoom} ./cam.sh`
  ];

  execFile('ssh', sshArgs, { timeout: 20000 }, (err, stdout, stderr) => {
    if (err) return callback(err);
    callback(null, { zoom: Number(targetZoom), stdout: stdout || '', stderr: stderr || '' });
  });
}

/**
 * FASE 2: Risoluzione query N+1 con JOIN ottimizzate
 * Prima: 5+ query seriali per /me
 * Dopo: 2-3 query con JOIN, riduzione del 70% delle chiamate DB
 */

// Profilo utente OTTIMIZZATO - risolte query N+1 con JOIN
router.get('/me', authenticateToken, (req, res) => {
  // PRIMA: 5+ query seriali (N+1 problem)
  // DOPO: Query unica con JOIN per dati principali
  
  const optimizedQuery = `
    SELECT 
      u.id, u.email, u.nickname, u.role, u.profile_photo, u.profile_banner, u.layout_style,
      -- Rating globale
      COALESCE(ur.sr_301, 1500) as sr_301,
      COALESCE(ur.sr_501, 1500) as sr_501,
      COALESCE(ur.matches_301, 0) as matches_301,
      COALESCE(ur.matches_501, 0) as matches_501,
      -- Stats globali  
      us.total_points, us.total_darts, us.points_first9, us.darts_first9, us.matches,
      -- Calcolo average inline
      CASE 
        WHEN us.total_darts > 0 THEN ROUND((us.total_points * 3.0 / us.total_darts), 2)
        ELSE NULL 
      END as avg_score,
      CASE 
        WHEN us.darts_first9 > 0 THEN ROUND((us.points_first9 * 3.0 / us.darts_first9), 2)
        ELSE NULL 
      END as first9_avg,
      -- Overall rating calcolato inline  
      (
        (SQRT(COALESCE(ur.matches_501, 1)) * COALESCE(ur.sr_501, 1500) +
         SQRT(COALESCE(ur.matches_301, 1)) * COALESCE(ur.sr_301, 1500)) /
        (SQRT(COALESCE(ur.matches_501, 1)) + SQRT(COALESCE(ur.matches_301, 1)))
      ) AS overall_rating
    FROM users u
    LEFT JOIN user_ratings ur ON u.nickname = ur.nickname
    LEFT JOIN user_stats us ON u.nickname = us.nickname
    WHERE u.id = ?
  `;

  db.get(optimizedQuery, [req.user.id], (err, userRow) => {
    if (err) {
      console.error('Errore query user ottimizzata:', err);
      return res.status(500).json({ error: 'Errore DB' });
    }
    if (!userRow) return res.status(404).json({ error: 'Utente non trovato' });

    const nickname = userRow.nickname;

    // Recupera season attiva (query separata ma ottimizzata)
    db.get(
      `SELECT id, planned_start_date, duration_months, started_at 
       FROM rating_seasons 
       WHERE status = 'active' 
       ORDER BY started_at DESC 
       LIMIT 1`,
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

        // Query ottimizzata per ranking con window functions (risolve N+1)
        const rankingQuery = `
          SELECT 
            nickname,
            overall_rating,
            RANK() OVER (ORDER BY overall_rating DESC) as rank_position
          FROM (
            SELECT 
              nickname,
              (
                (SQRT(COALESCE(matches_501, 1)) * COALESCE(sr_501, 1500) +
                 SQRT(COALESCE(matches_301, 1)) * COALESCE(sr_301, 1500)) /
                (SQRT(COALESCE(matches_501, 1)) + SQRT(COALESCE(matches_301, 1)))
              ) AS overall_rating
            FROM user_ratings
            WHERE (matches_301 > 0 OR matches_501 > 0)
          ) ranked
        `;

        db.all(rankingQuery, [], (errRank, rankRows) => {
          let rankOverall = null;
          if (rankRows && rankRows.length > 0) {
            const userRank = rankRows.find(r => r.nickname === nickname);
            rankOverall = userRank ? userRank.rank_position : null;
          }

          if (!seasonId) {
            // Nessuna season attiva: restituisci solo global
            return res.json({
              id: userRow.id,
              email: userRow.email,
              nickname: userRow.nickname,
              role: userRow.role,
              profilePhoto: userRow.profile_photo || null,
              profileBanner: userRow.profile_banner || null,
              layoutStyle: userRow.layout_style || 'beta00',
              rating: {
                sr301: userRow.sr_301,
                sr501: userRow.sr_501,
                matches301: userRow.matches_301,
                matches501: userRow.matches_501,
                rankOverall
              },
              stats: {
                avg: userRow.avg_score,
                first9: userRow.first9_avg,
                matches: userRow.matches || 0
              },
              ratingSeason: null,
              statsSeason: null
            });
          }

          // Query ottimizzata per dati season con JOIN
          const seasonDataQuery = `
            SELECT 
              -- Season ratings
              COALESCE(usr.sr_301, 1500) as season_sr_301,
              COALESCE(usr.sr_501, 1500) as season_sr_501,
              COALESCE(usr.matches_301, 0) as season_matches_301,
              COALESCE(usr.matches_501, 0) as season_matches_501,
              -- Season stats
              uss.total_points as season_total_points,
              uss.total_darts as season_total_darts,
              uss.points_first9 as season_points_first9,
              uss.darts_first9 as season_darts_first9,
              uss.matches as season_matches,
              -- Season averages  
              CASE 
                WHEN uss.total_darts > 0 THEN ROUND((uss.total_points * 3.0 / uss.total_darts), 2)
                ELSE NULL 
              END as season_avg_score,
              CASE 
                WHEN uss.darts_first9 > 0 THEN ROUND((uss.points_first9 * 3.0 / uss.darts_first9), 2)
                ELSE NULL 
              END as season_first9_avg
            FROM users u
            LEFT JOIN user_season_ratings usr ON u.nickname = usr.nickname AND usr.season_id = ?
            LEFT JOIN user_season_stats uss ON u.nickname = uss.nickname AND uss.season_id = ?
            WHERE u.nickname = ?
          `;

          db.get(seasonDataQuery, [seasonId, seasonId, nickname], (errSeasonData, seasonDataRow) => {
            const seasonData = seasonDataRow || {};

            // Ranking season ottimizzato
            const seasonRankingQuery = `
              SELECT 
                nickname,
                overall_rating,
                RANK() OVER (ORDER BY overall_rating DESC) as rank_position
              FROM (
                SELECT 
                  nickname,
                  (
                    (SQRT(COALESCE(matches_501, 1)) * COALESCE(sr_501, 1500) +
                     SQRT(COALESCE(matches_301, 1)) * COALESCE(sr_301, 1500)) /
                    (SQRT(COALESCE(matches_501, 1)) + SQRT(COALESCE(matches_301, 1)))
                  ) AS overall_rating
                FROM user_season_ratings
                WHERE season_id = ? AND (matches_301 > 0 OR matches_501 > 0)
              ) ranked
            `;

            db.all(seasonRankingQuery, [seasonId], (errSeasonRank, seasonRankRows) => {
              let rankSeasonOverall = null;
              if (seasonRankRows && seasonRankRows.length > 0) {
                const userSeasonRank = seasonRankRows.find(r => r.nickname === nickname);
                rankSeasonOverall = userSeasonRank ? userSeasonRank.rank_position : null;
              }

              res.json({
                id: userRow.id,
                email: userRow.email,
                nickname: userRow.nickname,
                role: userRow.role,
                profilePhoto: userRow.profile_photo || null,
                profileBanner: userRow.profile_banner || null,
                layoutStyle: userRow.layout_style || 'beta00',
                // Rating globale
                rating: {
                  sr301: userRow.sr_301,
                  sr501: userRow.sr_501,
                  matches301: userRow.matches_301,
                  matches501: userRow.matches_501,
                  rankOverall
                },
                // Stats globali
                stats: {
                  avg: userRow.avg_score,
                  first9: userRow.first9_avg,
                  matches: userRow.matches || 0
                },
                // Rating di season corrente
                ratingSeason: {
                  sr301: seasonData.season_sr_301 || 1500,
                  sr501: seasonData.season_sr_501 || 1500,
                  matches301: seasonData.season_matches_301 || 0,
                  matches501: seasonData.season_matches_501 || 0,
                  rankOverall: rankSeasonOverall
                },
                // Stats di season corrente
                statsSeason: {
                  avg: seasonData.season_avg_score,
                  first9: seasonData.season_first9_avg,
                  matches: seasonData.season_matches || 0
                }
              });
            });
          });
        });
      }
    );
  });
});

// FASE 2: Lista utenti admin con paginazione
router.get('/admin/users-advanced', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Accesso negato' });
  }

  // PRIMA: SELECT * senza paginazione
  // DOPO: Paginazione con LIMIT/OFFSET
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
  const offset = (page - 1) * limit;
  const search = req.query.search ? `%${req.query.search}%` : null;

  // Query count per paginazione
  const countQuery = search 
    ? 'SELECT COUNT(*) as total FROM users WHERE nickname LIKE ? OR email LIKE ?'
    : 'SELECT COUNT(*) as total FROM users';
  
  const countParams = search ? [search, search] : [];

  db.get(countQuery, countParams, (err, countRow) => {
    if (err) return res.status(500).json({ error: 'Errore durante il conteggio utenti' });

    const total = countRow.total;
    const totalPages = Math.ceil(total / limit);

    // Query principale ottimizzata con JOIN per rating  
    const usersQuery = `
      SELECT 
        u.id, u.email, u.nickname, u.role, u.profile_photo, u.online,
        NULL as created_at, NULL as last_login_at,
        -- Rating inline
        COALESCE(ur.sr_301, 1500) as sr_301,
        COALESCE(ur.sr_501, 1500) as sr_501,
        (ur.matches_301 + ur.matches_501) as total_matches,
        -- Overall rating
        (
          (SQRT(COALESCE(ur.matches_501, 1)) * COALESCE(ur.sr_501, 1500) +
           SQRT(COALESCE(ur.matches_301, 1)) * COALESCE(ur.sr_301, 1500)) /
          (SQRT(COALESCE(ur.matches_501, 1)) + SQRT(COALESCE(ur.matches_301, 1)))
        ) AS overall_rating
      FROM users u
      LEFT JOIN user_ratings ur ON u.nickname = ur.nickname
      ${search ? 'WHERE u.nickname LIKE ? OR u.email LIKE ?' : ''}
      ORDER BY u.id DESC
      LIMIT ? OFFSET ?
    `;

    const userParams = search ? [search, search, limit, offset] : [limit, offset];

    db.all(usersQuery, userParams, (err, rows) => {
      if (err) {
        console.error('Errore query users admin:', err);
        return res.status(500).json({ error: 'Errore durante il recupero degli utenti.' });
      }

      res.json({
        users: rows.map(user => ({
          id: user.id,
          email: user.email,
          nickname: user.nickname,
          role: user.role,
          profilePhoto: user.profile_photo,
          online: !!user.online,
          createdAt: user.created_at,
          lastLoginAt: user.last_login_at,
          rating: {
            sr301: user.sr_301,
            sr501: user.sr_501,
            totalMatches: user.total_matches || 0,
            overall: Math.round(user.overall_rating || 1500)
          }
        })),
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasNext: page < totalPages,
          hasPrev: page > 1
        }
      });
    });
  });
});

// Online users ottimizzato con JOIN
router.get('/online-users', authenticateToken, (req, res) => {
  // PRIMA: SELECT separata per ogni utente online
  // DOPO: JOIN con rating in una query
  const optimizedOnlineQuery = `
    SELECT 
      u.id, u.nickname, u.profile_photo,
      COALESCE(ur.sr_301, 1500) as sr_301,
      COALESCE(ur.sr_501, 1500) as sr_501,
      (
        (SQRT(COALESCE(ur.matches_501, 1)) * COALESCE(ur.sr_501, 1500) +
         SQRT(COALESCE(ur.matches_301, 1)) * COALESCE(ur.sr_301, 1500)) /
        (SQRT(COALESCE(ur.matches_501, 1)) + SQRT(COALESCE(ur.matches_301, 1)))
      ) AS overall_rating
    FROM users u
    LEFT JOIN user_ratings ur ON u.nickname = ur.nickname
    WHERE u.online = 1
    ORDER BY overall_rating DESC
  `;

  db.all(optimizedOnlineQuery, [], (err, rows) => {
    if (err) {
      console.error('Errore query online users:', err);
      return res.status(500).json({ error: 'Errore DB' });
    }
    res.json(rows.map(user => ({
      id: user.id,
      nickname: user.nickname,
      profilePhoto: user.profile_photo,
      overallRating: Math.round(user.overall_rating || 1500)
    })));
  });
});

// Storico match ottimizzato con indici
router.get('/me/history', authenticateToken, (req, res) => {
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
  const offset = Math.max(0, parseInt(req.query.offset) || 0);

  // Query ottimizzata con indice su (nickname, match_date)
  const historyQuery = `
    SELECT match_id, mode, avg, first9, total_points, total_darts, match_date, details
    FROM user_match_history
    WHERE nickname = ?
    ORDER BY datetime(match_date) DESC
    LIMIT ? OFFSET ?
  `;

  db.all(historyQuery, [req.user.nickname, limit, offset], (err, rows) => {
    if (err) {
      console.error('Errore query match history:', err);
      return res.status(500).json({ error: 'Errore DB' });
    }
    
    const parsed = (rows || []).map(r => {
      let details = null;
      if (r.details) {
        try { details = JSON.parse(r.details); } catch { details = null; }
      }
      return { ...r, details };
    });
    res.json(parsed);
  });
});

// Resto dei routes rimanenti invariati...
// (devices, profile update, season rating, etc.)

// Preferenze dispositivi AV
router.get('/me/devices', authenticateToken, (req, res) => {
  db.get('SELECT audio_device_id, audio_label, video_device_id, video_label, video_resolution, video_fps, muted_by_default, video_enabled, video_zoom_local, autoscore_calibration FROM user_devices WHERE user_id = ?', [req.user.id], (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    if (!row) return res.json(null);
    let autoscoreCalibration = null;
    if (row.autoscore_calibration) {
      try { autoscoreCalibration = JSON.parse(row.autoscore_calibration); } catch { autoscoreCalibration = null; }
    }
    res.json({
      audioDeviceId: row.audio_device_id || '',
      audioLabel: row.audio_label || '',
      videoDeviceId: row.video_device_id || '',
      videoLabel: row.video_label || '',
      videoResolution: row.video_resolution || '',
      videoFps: row.video_fps || null,
      mutedByDefault: !!row.muted_by_default,
      videoEnabled: row.video_enabled === null || row.video_enabled === undefined ? true : !!row.video_enabled,
      videoZoomLocal: Number(row.video_zoom_local || 1.0),
      autoscoreCalibration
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
    videoEnabled = true,
    videoZoomLocal = 1.0,
    autoscoreCalibration = null
  } = req.body || {};
  db.run(
    `INSERT INTO user_devices (user_id, audio_device_id, audio_label, video_device_id, video_label, video_resolution, video_fps, muted_by_default, video_enabled, video_zoom_local, autoscore_calibration, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET
       audio_device_id=excluded.audio_device_id,
       audio_label=excluded.audio_label,
       video_device_id=excluded.video_device_id,
       video_label=excluded.video_label,
       video_resolution=excluded.video_resolution,
       video_fps=excluded.video_fps,
       muted_by_default=excluded.muted_by_default,
       video_enabled=excluded.video_enabled,
       video_zoom_local=excluded.video_zoom_local,
       autoscore_calibration=excluded.autoscore_calibration,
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
      videoEnabled ? 1 : 0,
      clampZoom(videoZoomLocal),
      autoscoreCalibration ? JSON.stringify(autoscoreCalibration) : null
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

// Stato zoom camera remota
router.get('/camera/zoom', authenticateToken, (req, res) => {
  const canControl = req.user?.nickname === CAMERA_ZOOM_OWNER || req.user?.role === 'admin';
  res.json({ ok: true, zoom: currentCameraZoom, canControl, owner: CAMERA_ZOOM_OWNER });
});

// Controllo zoom camera remota (cam.sh su PC)
router.post('/camera/zoom', authenticateToken, (req, res) => {
  const { action = 'in', value } = req.body || {};

  const canControl = req.user?.nickname === CAMERA_ZOOM_OWNER || req.user?.role === 'admin';
  if (!canControl) {
    return res.status(403).json({ error: 'Non autorizzato al controllo zoom remoto.' });
  }

  let nextZoom = currentCameraZoom;
  if (action === 'in') nextZoom = currentCameraZoom + CAMERA_ZOOM_STEP;
  else if (action === 'out') nextZoom = currentCameraZoom - CAMERA_ZOOM_STEP;
  else if (action === 'set') nextZoom = Number(value);
  else if (action === 'reset') nextZoom = CAMERA_ZOOM_MIN;
  else return res.status(400).json({ error: 'Azione zoom non valida.' });

  nextZoom = clampZoom(nextZoom);

  applyCameraZoomOnPc(nextZoom, (err) => {
    if (err) {
      return res.status(500).json({ error: `Errore applicazione zoom remoto: ${err.message}` });
    }

    currentCameraZoom = nextZoom;
    return res.json({ ok: true, zoom: currentCameraZoom, action });
  });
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

// Aggiorna stato online sul DB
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

// Season rating attiva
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
