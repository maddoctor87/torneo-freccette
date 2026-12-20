import express from 'express';
import crypto from 'crypto';
import authenticateToken from '../middlewares/authenticateToken.js';
import db from '../database.js';
import {
  DEFAULT_GAME_TYPE,
  resolveFinishRule,
  resolveInRule,
  resolvePlayMode
} from '../lib/gameRules.js';

const router = express.Router();
const SIGNALING_URL = (process.env.SIGNALING_URL || process.env.VITE_SIGNALING_URL || 'http://localhost:4000').replace(/\/$/, '');

const emitUpdate = (req, id, eventType) => {
  const io = req.app?.get('io');
  if (io) io.emit('tournamentUpdated', { tournamentId: id, eventType });
};

const isOrganizerOrAdmin = (user, organizer) => user && (user.role === 'admin' || user.nickname === organizer);

const sanitizeText = (value, maxLen = 200) => {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
};

const getTournament = (id, cb) => {
  db.get('SELECT * FROM tournaments WHERE id = ?', [id], (err, row) => cb(err, row));
};

const buildEliminationBrackets = (players) => {
  const rounds = [];
  const size = Math.pow(2, Math.ceil(Math.log2(players.length)));
  const padded = [...players];
  while (padded.length < size) padded.push(null);
  let current = padded;
  while (current.length >= 2) {
    const matches = [];
    for (let i = 0; i < current.length; i += 2) {
      matches.push({ player1: current[i] || null, player2: current[i + 1] || null });
    }
    rounds.push(matches);
    current = new Array(matches.length).fill(null);
  }
  return rounds;
};

const buildRoundRobinBrackets = (players) => {
  const list = [...players];
  if (list.length % 2 !== 0) list.push(null);
  const rounds = [];
  const totalRounds = list.length - 1;

  for (let r = 0; r < totalRounds; r++) {
    const matches = [];
    for (let i = 0; i < list.length / 2; i++) {
      const p1 = list[i];
      const p2 = list[list.length - 1 - i];
      if (p1 && p2) matches.push({ player1: p1, player2: p2 });
    }
    rounds.push(matches);
    const first = list.shift();
    const last = list.pop();
    list.unshift(first);
    if (last) list.splice(1, 0, last);
  }
  return rounds;
};

const makeRoomId = () => crypto.randomBytes(4).toString('hex');

const withRoomIds = (brackets) => (
  (brackets || []).map((round) => (
    (round || []).map((match) => ({
      ...match,
      room_id: match.room_id || match.roomId || makeRoomId()
    }))
  ))
);

const bestOfTarget = (bestOf) => Math.ceil((Number(bestOf) || 1) / 2);

const determineWinner = (match, result, bestOf) => {
  if (match.player1 && !match.player2) return match.player1;
  if (match.player2 && !match.player1) return match.player2;
  if (!match.player1 || !match.player2) return null;
  const winTarget = bestOfTarget(bestOf);
  const p1Wins = Array.isArray(result?.player1) ? result.player1.length : 0;
  const p2Wins = Array.isArray(result?.player2) ? result.player2.length : 0;
  if (p1Wins >= winTarget) return match.player1;
  if (p2Wins >= winTarget) return match.player2;
  return null;
};

const computeEliminationProgress = (brackets, matchResults, bestOf) => {
  const base = (brackets || []).map((round, rIdx) => (
    (round || []).map((match) => ({
      ...match,
      player1: rIdx === 0 ? match.player1 || null : null,
      player2: rIdx === 0 ? match.player2 || null : null
    }))
  ));

  for (let r = 0; r < base.length - 1; r += 1) {
    const round = base[r] || [];
    round.forEach((match, mIdx) => {
      const key = `${r}-${mIdx}`;
      const winner = determineWinner(match, matchResults?.[key], bestOf);
      const nextIndex = Math.floor(mIdx / 2);
      const slot = mIdx % 2 === 0 ? 'player1' : 'player2';
      if (!base[r + 1][nextIndex]) {
        base[r + 1][nextIndex] = { player1: null, player2: null };
      }
      base[r + 1][nextIndex][slot] = winner;
    });
  }
  return base;
};

const persistBrackets = (tournamentId, brackets) => (
  new Promise((resolve, reject) => {
    db.run('DELETE FROM brackets WHERE tournament_id = ?', [tournamentId], (err) => {
      if (err) return reject(err);
      const stmt = db.prepare('INSERT INTO brackets (tournament_id, round, match, player1, player2, room_id) VALUES (?, ?, ?, ?, ?, ?)');
      brackets.forEach((round, rIdx) => {
        round.forEach((match, mIdx) => {
          stmt.run(
            tournamentId,
            rIdx + 1,
            mIdx + 1,
            match.player1 || null,
            match.player2 || null,
            match.room_id || null
          );
        });
      });
      stmt.finalize();
      resolve(brackets);
    });
  })
);

const loadBracketRows = (tournamentId) => (
  new Promise((resolve, reject) => {
    db.all(
      'SELECT round, match, player1, player2, room_id FROM brackets WHERE tournament_id = ? ORDER BY round, match',
      [tournamentId],
      (err, rows) => {
        if (err) return reject(err);
        resolve(rows || []);
      }
    );
  })
);

const groupBrackets = (rows) => {
  const grouped = [];
  (rows || []).forEach((row) => {
    const rIdx = (row.round || 1) - 1;
    if (!grouped[rIdx]) grouped[rIdx] = [];
    grouped[rIdx].push({
      player1: row.player1 || null,
      player2: row.player2 || null,
      room_id: row.room_id || null
    });
  });
  return grouped;
};

const updateBracketPlayers = (tournamentId, brackets) => (
  new Promise((resolve, reject) => {
    const stmt = db.prepare('UPDATE brackets SET player1 = ?, player2 = ?, room_id = ? WHERE tournament_id = ? AND round = ? AND match = ?');
    brackets.forEach((round, rIdx) => {
      round.forEach((match, mIdx) => {
        stmt.run(
          match.player1 || null,
          match.player2 || null,
          match.room_id || null,
          tournamentId,
          rIdx + 1,
          mIdx + 1
        );
      });
    });
    stmt.finalize((err) => {
      if (err) return reject(err);
      resolve();
    });
  })
);

const saveMatchResults = (tournamentId, payload) => (
  new Promise((resolve, reject) => {
    db.get('SELECT id FROM results WHERE tournament_id = ? AND match_id = 0', [tournamentId], (errSel, row) => {
      if (errSel) return reject(errSel);
      if (row) {
        db.run('UPDATE results SET result = ? WHERE id = ?', [payload, row.id], function (errUpd) {
          if (errUpd) return reject(errUpd);
          resolve();
        });
      } else {
        db.run('INSERT INTO results (tournament_id, match_id, result) VALUES (?, 0, ?)', [tournamentId, payload], function (errIns) {
          if (errIns) return reject(errIns);
          resolve();
        });
      }
    });
  })
);

const resolveTournamentRules = (tournament) => {
  const gameType = tournament?.variant || DEFAULT_GAME_TYPE;
  const finishRule = resolveFinishRule(tournament?.finish_rule);
  const inRule = resolveInRule(gameType, tournament?.in_rule);
  const playMode = resolvePlayMode(tournament?.play_mode);
  return { gameType, finishRule, inRule, playMode };
};

const ensureTournamentRoom = async (req, tournament, match) => {
  if (!match?.room_id || !match?.player1 || !match?.player2) return;
  const { gameType, finishRule, inRule, playMode } = resolveTournamentRules(tournament);
  const token = req.headers.authorization;
  if (!token) return;
  try {
    await fetch(`${SIGNALING_URL}/tournament-matches`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: token
      },
      body: JSON.stringify({
        roomId: match.room_id,
        player1: match.player1,
        player2: match.player2,
        creator: match.player1,
        title: tournament?.name || 'Match Torneo',
        tournamentId: tournament?.id,
        settings: {
          gameType,
          bestOf: Number(tournament?.best_of) || 1,
          finishRule,
          inRule,
          playMode,
          startRule: 'random',
          maxPlayers: 2,
          settingsConfirmed: true
        }
      })
    });
  } catch (err) {
    console.warn('Errore creazione stanza torneo:', err.message);
  }
};

// Crea torneo
router.post('/create-tournament', authenticateToken, (req, res) => {
  const { name, startTime, gameMode, bestOf, variant, finishRule, inRule, playMode } = req.body || {};
  const safeName = sanitizeText(name, 120);
  if (!name || !gameMode || !bestOf) return res.status(400).json({ error: 'Dati mancanti.' });
  if (bestOf % 2 === 0) return res.status(400).json({ error: 'bestOf deve essere dispari.' });
  const organizerNickname = req.user.nickname;
  const gameType = variant || DEFAULT_GAME_TYPE;
  const resolvedFinishRule = resolveFinishRule(finishRule);
  const resolvedInRule = resolveInRule(gameType, inRule);
  const resolvedPlayMode = resolvePlayMode(playMode);
  const query = `
    INSERT INTO tournaments (name, start_time, game_mode, variant, best_of, finish_rule, in_rule, play_mode, organizer, published)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
  `;
  db.run(query, [safeName, startTime, gameMode, gameType, Number(bestOf), resolvedFinishRule, resolvedInRule, resolvedPlayMode, organizerNickname], function (err) {
    if (err) return res.status(500).json({ error: 'Errore durante la creazione del torneo.' });
    res.status(201).json({ id: this.lastID });
  });
});

// Tornei attivi
router.get('/tournaments/active', (req, res) => {
  const query = `SELECT id, name, start_time, organizer, game_mode, best_of, arbitro FROM tournaments WHERE published = 1`;
  db.all(query, [], (err, rows) => {
    if (err) return res.status(500).json({ error: 'Errore durante il recupero dei tornei.' });
    res.status(200).json(rows);
  });
});

// Dettaglio torneo
router.get('/tournaments/:id', authenticateToken, (req, res) => {
  getTournament(req.params.id, (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    if (!row) return res.status(404).json({ error: 'Torneo non trovato' });
    res.json(row);
  });
});

// Organizer check
router.get('/tournaments/:id/is-organizer', authenticateToken, (req, res) => {
  getTournament(req.params.id, (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    if (!row) return res.status(404).json({ error: 'Torneo non trovato' });
    res.json({ isOrganizer: isOrganizerOrAdmin(req.user, row.organizer) });
  });
});

// Iscrizione torneo
router.post('/tournaments/:id/join', authenticateToken, (req, res) => {
  const nickname = req.user.nickname;
  getTournament(req.params.id, (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    if (!row) return res.status(404).json({ error: 'Torneo non trovato' });
    db.get('SELECT id FROM tournament_players WHERE tournament_id = ? AND nickname = ?', [req.params.id, nickname], (errSel, existing) => {
      if (errSel) return res.status(500).json({ error: 'Errore DB' });
      if (existing) return res.json({ message: 'Già iscritto' });
      db.run('INSERT INTO tournament_players (tournament_id, nickname, role) VALUES (?, ?, ?)', [req.params.id, nickname, 'real'], function (errIns) {
        if (errIns) return res.status(500).json({ error: 'Errore iscrizione' });
        res.status(201).json({ ok: true });
        emitUpdate(req, req.params.id, 'join');
      });
    });
  });
});

// Partecipanti
router.get('/tournaments/:id/participants', authenticateToken, (req, res) => {
  db.all('SELECT id, nickname, role FROM tournament_players WHERE tournament_id = ?', [req.params.id], (err, rows) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    res.json(rows || []);
  });
});

// Aggiungi ospite
router.post('/tournaments/:id/add-guest', authenticateToken, (req, res) => {
  const { nickname } = req.body || {};
  if (!nickname) return res.status(400).json({ error: 'Nickname mancante' });
  getTournament(req.params.id, (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    if (!row) return res.status(404).json({ error: 'Torneo non trovato' });
    if (!isOrganizerOrAdmin(req.user, row.organizer)) return res.status(403).json({ error: 'Accesso negato' });
    if (row.play_mode !== 'local') return res.status(403).json({ error: 'Ospiti disponibili solo in modalità locale' });
    db.get('SELECT id FROM tournament_players WHERE tournament_id = ? AND nickname = ?', [req.params.id, nickname], (errSel, existing) => {
      if (errSel) return res.status(500).json({ error: 'Errore DB' });
      if (existing) return res.status(409).json({ error: 'Nickname già presente' });
      db.run('INSERT INTO tournament_players (tournament_id, nickname, role) VALUES (?, ?, ?)', [req.params.id, nickname, 'guest'], function (errIns) {
        if (errIns) return res.status(500).json({ error: 'Errore inserimento ospite' });
        res.status(201).json({ ok: true, nickname });
        emitUpdate(req, req.params.id, 'guestAdded');
      });
    });
  });
});

// Elimina partecipante
router.delete('/tournaments/:id/participants/:nickname', authenticateToken, (req, res, next) => {
  const nickname = req.params.nickname;
  if (nickname === 'all-guests') return next(); // gestita dalla route dedicata più sotto
  getTournament(req.params.id, (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    if (!row) return res.status(404).json({ error: 'Torneo non trovato' });
    if (!isOrganizerOrAdmin(req.user, row.organizer)) return res.status(403).json({ error: 'Accesso negato' });
    db.get('SELECT role FROM tournament_players WHERE tournament_id = ? AND nickname = ?', [req.params.id, nickname], (errSel, existing) => {
      if (errSel) return res.status(500).json({ error: 'Errore DB' });
      if (!existing) return res.status(404).json({ error: 'Partecipante non trovato' });
      db.run('DELETE FROM tournament_players WHERE tournament_id = ? AND nickname = ?', [req.params.id, nickname], function (errDel) {
        if (errDel) return res.status(500).json({ error: 'Errore cancellazione partecipante' });
        const eventType = existing.role === 'guest' ? 'guestDeleted' : 'participantDeleted';
        res.json({ ok: true });
        emitUpdate(req, req.params.id, eventType);
      });
    });
  });
});

// Elimina tutti gli ospiti
router.delete('/tournaments/:id/participants/all-guests', authenticateToken, (req, res) => {
  getTournament(req.params.id, (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    if (!row) return res.status(404).json({ error: 'Torneo non trovato' });
    if (!isOrganizerOrAdmin(req.user, row.organizer)) return res.status(403).json({ error: 'Accesso negato' });
    if (row.play_mode !== 'local') return res.status(403).json({ error: 'Ospiti disponibili solo in modalità locale' });
    db.run('DELETE FROM tournament_players WHERE tournament_id = ? AND role = ?', [req.params.id, 'guest'], function (errDel) {
      if (errDel) return res.status(500).json({ error: 'Errore cancellazione ospiti' });
      res.json({ ok: true, removed: this.changes || 0 });
      emitUpdate(req, req.params.id, 'allGuestsDeleted');
    });
  });
});

// Genera tabelloni
router.post('/tournaments/:id/generate-brackets', authenticateToken, async (req, res) => {
  getTournament(req.params.id, async (err, tournament) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    if (!tournament) return res.status(404).json({ error: 'Torneo non trovato' });
    if (!isOrganizerOrAdmin(req.user, tournament.organizer)) return res.status(403).json({ error: 'Accesso negato' });
    db.all('SELECT nickname FROM tournament_players WHERE tournament_id = ?', [req.params.id], async (errPlayers, rows) => {
      if (errPlayers) return res.status(500).json({ error: 'Errore DB' });
      const players = (rows || []).map(r => r.nickname);
      if (players.length < 2) return res.status(400).json({ error: 'Servono almeno 2 partecipanti' });
      try {
        let brackets = tournament.game_mode === 'round-robin'
          ? buildRoundRobinBrackets(players)
          : buildEliminationBrackets(players);
        brackets = withRoomIds(brackets);
        if (tournament.game_mode === 'elimination') {
          brackets = computeEliminationProgress(brackets, {}, tournament.best_of);
        }
        // Nuovi accoppiamenti: i risultati vecchi (indicizzati per posizione) non valgono più
        await new Promise((resolve, reject) => db.run('DELETE FROM results WHERE tournament_id = ?', [req.params.id], (e) => (e ? reject(e) : resolve())));
        await persistBrackets(req.params.id, brackets);
        await Promise.all(brackets.flat().map(match => ensureTournamentRoom(req, tournament, match)));
        emitUpdate(req, req.params.id, 'brackets');
        res.json({ brackets });
      } catch (saveErr) {
        res.status(500).json({ error: 'Errore salvataggio tabelloni.' });
      }
    });
  });
});

// Recupera tabelloni
router.get('/tournaments/:id/brackets', authenticateToken, (req, res) => {
  db.all('SELECT round, match, player1, player2, room_id, data FROM brackets WHERE tournament_id = ? ORDER BY round, match', [req.params.id], (err, rows) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    const grouped = [];
    (rows || []).forEach(r => {
      // Supporto legacy: se c'è un campo data JSON con bracket interi
      if (!r.round && r.data) {
        try {
          const parsed = JSON.parse(r.data);
          if (Array.isArray(parsed)) {
            parsed.forEach((round, rIdx) => {
              round.forEach(match => {
                if (!grouped[rIdx]) grouped[rIdx] = [];
                grouped[rIdx].push({ player1: match.player1 || match[0], player2: match.player2 || match[1], room_id: match.room_id || null });
              });
            });
          }
        } catch {
          /* ignore */
        }
        return;
      }
      const rIdx = (r.round || 1) - 1;
      if (!grouped[rIdx]) grouped[rIdx] = [];
      grouped[rIdx].push({ player1: r.player1, player2: r.player2, room_id: r.room_id || null });
    });
    res.json({ brackets: grouped });
  });
});

// Salva risultati partite torneo
router.post('/tournaments/:id/match-results', authenticateToken, async (req, res) => {
  const { matchResults } = req.body || {};
  if (!matchResults || typeof matchResults !== 'object') return res.status(400).json({ error: 'Dati mancanti' });
  getTournament(req.params.id, async (err, tournament) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    if (!tournament) return res.status(404).json({ error: 'Torneo non trovato' });
    if (!isOrganizerOrAdmin(req.user, tournament.organizer)) return res.status(403).json({ error: 'Accesso negato' });
    try {
      const payload = JSON.stringify(matchResults);
      await saveMatchResults(req.params.id, payload);

      if (tournament.game_mode === 'elimination') {
        const rows = await loadBracketRows(req.params.id);
        const current = withRoomIds(groupBrackets(rows));
        const progressed = computeEliminationProgress(current, matchResults, tournament.best_of);
        await updateBracketPlayers(req.params.id, progressed);
        await Promise.all(progressed.flat().map(match => ensureTournamentRoom(req, tournament, match)));
        emitUpdate(req, req.params.id, 'brackets');
      } else {
        emitUpdate(req, req.params.id, 'standings');
      }

      res.json({ ok: true });
    } catch (saveErr) {
      res.status(500).json({ error: 'Errore salvataggio risultati' });
    }
  });
});

// Recupera risultati partite
router.get('/tournaments/:id/match-results', authenticateToken, (req, res) => {
  db.get('SELECT result FROM results WHERE tournament_id = ? AND match_id = 0', [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    let matchResults = {};
    if (row?.result) {
      try {
        matchResults = JSON.parse(row.result);
      } catch {
        matchResults = {};
      }
    }
    res.json({ matchResults });
  });
});

// Classifica round-robin
router.get('/tournaments/:id/standings', authenticateToken, (req, res) => {
  db.get('SELECT result FROM results WHERE tournament_id = ? AND match_id = 0', [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    let matchResults = {};
    if (row?.result) {
      try { matchResults = JSON.parse(row.result); } catch { matchResults = {}; }
    }
    const table = {};
    Object.values(matchResults).forEach(m => {
      const p1 = m.player1Name || m.player1 || null;
      const p2 = m.player2Name || m.player2 || null;
      if (!p1 || !p2) return;
      const w1 = Array.isArray(m.player1) ? m.player1.length : 0;
      const w2 = Array.isArray(m.player2) ? m.player2.length : 0;
      if (!table[p1]) table[p1] = { player: p1, wins: 0, losses: 0 };
      if (!table[p2]) table[p2] = { player: p2, wins: 0, losses: 0 };
      if (w1 === 0 && w2 === 0) return;
      if (w1 > w2) {
        table[p1].wins += 1;
        table[p2].losses += 1;
      } else if (w2 > w1) {
        table[p2].wins += 1;
        table[p1].losses += 1;
      }
    });
    const standings = Object.values(table).sort((a, b) => b.wins - a.wins || a.losses - b.losses || a.player.localeCompare(b.player));
    res.json({ standings });
  });
});

// Pubblica torneo
router.put('/tournaments/:id/publish', authenticateToken, (req, res) => {
  getTournament(req.params.id, (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    if (!row) return res.status(404).json({ error: 'Torneo non trovato' });
    if (!isOrganizerOrAdmin(req.user, row.organizer)) return res.status(403).json({ error: 'Accesso negato' });
    db.run('UPDATE tournaments SET published = 1 WHERE id = ?', [req.params.id], function (errUpd) {
      if (errUpd) return res.status(500).json({ error: 'Errore pubblicazione' });
      res.json({ ok: true });
      emitUpdate(req, req.params.id, 'published');
    });
  });
});

// Elimina torneo
router.delete('/tournaments/:id', authenticateToken, (req, res) => {
  getTournament(req.params.id, (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    if (!row) return res.status(404).json({ error: 'Torneo non trovato' });
    if (!isOrganizerOrAdmin(req.user, row.organizer)) return res.status(403).json({ error: 'Accesso negato' });
    db.serialize(() => {
      db.run('DELETE FROM tournament_players WHERE tournament_id = ?', [req.params.id]);
      db.run('DELETE FROM brackets WHERE tournament_id = ?', [req.params.id]);
      db.run('DELETE FROM results WHERE tournament_id = ?', [req.params.id]);
      db.run('DELETE FROM tournaments WHERE id = ?', [req.params.id], function (errDel) {
        if (errDel) return res.status(500).json({ error: 'Errore eliminazione torneo' });
        res.json({ ok: true });
        emitUpdate(req, req.params.id, 'deleted');
      });
    });
  });
});

// Imposta arbitro
router.post('/tournaments/:id/set-arbitro', authenticateToken, (req, res) => {
  const { nickname } = req.body || {};
  if (!nickname) return res.status(400).json({ error: 'Nickname mancante' });
  getTournament(req.params.id, (err, row) => {
    if (err) return res.status(500).json({ error: 'Errore DB' });
    if (!row) return res.status(404).json({ error: 'Torneo non trovato' });
    if (!isOrganizerOrAdmin(req.user, row.organizer)) return res.status(403).json({ error: 'Accesso negato' });
    db.run('UPDATE tournaments SET arbitro = ? WHERE id = ?', [nickname, req.params.id], function (errUpd) {
      if (errUpd) return res.status(500).json({ error: 'Errore salvataggio arbitro' });
      res.json({ ok: true });
      emitUpdate(req, req.params.id, 'arbitroChanged');
    });
  });
});

export default router;
