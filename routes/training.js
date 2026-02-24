import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import authenticateToken from '../middlewares/authenticateToken.js';
import db from '../database.js';
import { promises as fs } from 'fs';
import path from 'path';
import {
  buildSectionFromGame,
  listTrainingGames,
  CLOCK_NUMBERS,
  CLOCK_DOUBLES_WITH_BULL,
  CRICKET_TARGETS,
  SCORE_MARKS,
  CHECKOUT_LADDER_TWO_DART,
  CHECKOUT_LADDER_THREE_DART
} from '../lib/trainingGames.js';

const router = express.Router();

const ROUTINES = [
  {
    id: 'giorno-1-singoli',
    title: 'Giorno 1 - Singoli',
    description: 'Routine base con singoli, score e checkout.',
    sections: [
      {
        id: 'clock-single-3',
        gameId: 'clock-advance',
        overrides: {
          title: 'Giro orologio singoli (avanzamento S/D/T)',
          targetType: 'single'
        }
      },
      {
        id: 'clock-single-1',
        gameId: 'clock-hitmiss',
        overrides: {
          title: 'Giro orologio singoli (Hit/Miss, 3 frecce)',
          targetType: 'single',
          dartsPerTarget: 3,
          targets: CLOCK_NUMBERS,
          note: 'Ogni freccia vale 1 se colpisci il singolo, 0 se miss. Si passa al numero successivo dopo 3 tiri.'
        }
      },
      {
        id: 'score',
        gameId: 'score-visits',
        overrides: {
          title: 'Score (5 visite da 3 frecce)',
          visits: 5,
          marks: SCORE_MARKS,
          targets: [
            { id: 'bull', label: 'Bull', allowedMarks: [0, 1, 2] },
            { id: '20', label: '20', allowedMarks: [0, 1, 2, 3] },
            { id: '19', label: '19', allowedMarks: [0, 1, 2, 3] },
            { id: '18', label: '18', allowedMarks: [0, 1, 2, 3] },
            { id: '20-19-18', label: '20-19-18', allowedMarks: [0, 1, 2, 3] }
          ]
        }
      },
      {
        id: 'checkout',
        gameId: 'checkout',
        overrides: {
          title: 'Checkout (max 2 frecce)',
          maxDarts: 2,
          attempts: 5,
          targets: [50, 40, 36, 32]
        }
      },
      {
        id: 'checkout-121',
        gameId: 'checkout',
        overrides: {
          title: '121 in 6 frecce',
          maxDarts: 6,
          attempts: 5,
          targets: [121],
          note: 'Limite rigido: 121 chiuso in 6 frecce.'
        }
      },
      {
        id: 'legs-33',
        gameId: 'power-33',
        overrides: {
          title: '33 power training',
          turns: 5,
          dartsPerTurn: 3,
          startScore: 33,
          allowedSectors: [5, 20, 1, 18, 7, 19, 3, 17],
          note: 'Si parte da 33 e si arriva a 0. Punti validi su 5-20-1-18-7-19-3-17 e S/D-Bull.'
        }
      },
      {
        id: 'best-of-5',
        gameId: 'todo',
        overrides: {
          title: 'Partita al meglio dei 5 : av',
          note: 'Da implementare.'
        }
      }
    ]
  },
  {
    id: 'giorno-2-doppi',
    title: 'Giorno 2 - Doppi',
    description: 'Routine base con doppi, score e checkout.',
    sections: [
      {
        id: 'clock-double-3',
        gameId: 'clock-advance',
        overrides: {
          title: 'Giro orologio doppi (avanzamento S/D/T)',
          targetType: 'double'
        }
      },
      {
        id: 'clock-double-1',
        gameId: 'clock-hitmiss',
        overrides: {
          title: 'Giro orologio doppi (Hit/Miss, 3 frecce)',
          targetType: 'double',
          dartsPerTarget: 3,
          targets: CLOCK_NUMBERS,
          note: 'Ogni freccia vale 1 se colpisci il doppio, 0 se miss. Si passa al numero successivo dopo 3 tiri.'
        }
      },
      {
        id: 'score',
        gameId: 'score-visits',
        overrides: {
          title: 'Score (5 visite da 3 frecce)',
          visits: 5,
          marks: SCORE_MARKS,
          targets: [
            { id: 'bull', label: 'Bull', allowedMarks: [0, 1, 2] },
            { id: '20', label: '20', allowedMarks: [0, 1, 2, 3] },
            { id: '19', label: '19', allowedMarks: [0, 1, 2, 3] },
            { id: '18', label: '18', allowedMarks: [0, 1, 2, 3] },
            { id: '20-19-18', label: '20-19-18', allowedMarks: [0, 1, 2, 3] }
          ]
        }
      },
      {
        id: 'checkout',
        gameId: 'checkout',
        overrides: {
          title: 'Checkout (max 2 frecce)',
          maxDarts: 2,
          attempts: 5,
          targets: [50, 40, 36, 32]
        }
      },
      {
        id: 'checkout-121',
        gameId: 'checkout',
        overrides: {
          title: '121 in 6 frecce',
          maxDarts: 6,
          attempts: 5,
          targets: [121],
          note: 'Limite rigido: 121 chiuso in 6 frecce.'
        }
      },
      {
        id: 'legs-33',
        gameId: 'power-33',
        overrides: {
          title: '33 power training',
          turns: 5,
          dartsPerTurn: 3,
          startScore: 33,
          allowedSectors: [5, 20, 1, 18, 7, 19, 3, 17],
          note: 'Si parte da 33 e si arriva a 0. Punti validi su 5-20-1-18-7-19-3-17 e S/D-Bull.'
        }
      },
      {
        id: 'best-of-5',
        gameId: 'todo',
        overrides: {
          title: 'Partita al meglio dei 5 : av',
          note: 'Da implementare.'
        }
      }
    ]
  },
  {
    id: 'accademy-2',
    title: 'Accademy - Giorno 2',
    description: '100 frecce su 20, bull, 19 + giro orologio.',
    sections: [
      {
        id: '100-20',
        gameId: 'target-volume',
        overrides: {
          title: '100 al 20',
          darts: 100,
          target: 20,
          marks: SCORE_MARKS
        }
      },
      {
        id: '100-bull',
        gameId: 'target-volume',
        overrides: {
          title: '100 al bull',
          darts: 100,
          target: 'bull',
          marks: { 0: 'miss', 1: 'single', 2: 'double' }
        }
      },
      {
        id: '100-19',
        gameId: 'target-volume',
        overrides: {
          title: '100 al 19',
          darts: 100,
          target: 19,
          marks: SCORE_MARKS
        }
      },
      {
        id: 'clock',
        gameId: 'clock-hitmiss',
        overrides: {
          title: 'Giro orologio (Hit/Miss, 3 frecce)',
          targetType: 'single',
          dartsPerTarget: 3,
          targets: CLOCK_NUMBERS,
          note: 'Ogni freccia vale 1 se colpisci il singolo, 0 se miss. Si passa al numero successivo dopo 3 tiri.'
        }
      }
    ]
  },
  {
    id: 'giorno-3-tripli',
    title: 'Giorno 3 - Tripli',
    description: 'Routine base con tripli, score e checkout.',
    sections: [
      {
        id: 'clock-triple-3',
        gameId: 'clock-advance',
        overrides: {
          title: 'Giro orologio tripli (avanzamento S/D/T)',
          targetType: 'triple'
        }
      },
      {
        id: 'clock-triple-1',
        gameId: 'clock-hitmiss',
        overrides: {
          title: 'Giro orologio tripli (Hit/Miss, 3 frecce)',
          targetType: 'triple',
          dartsPerTarget: 3,
          targets: CLOCK_NUMBERS,
          note: 'Ogni freccia vale 1 se colpisci il triplo, 0 se miss. Si passa al numero successivo dopo 3 tiri.'
        }
      },
      {
        id: 'score',
        gameId: 'score-visits',
        overrides: {
          title: 'Score (5 visite da 3 frecce)',
          visits: 5,
          marks: SCORE_MARKS,
          targets: [
            { id: 'bull', label: 'Bull', allowedMarks: [0, 1, 2] },
            { id: '20', label: '20', allowedMarks: [0, 1, 2, 3] },
            { id: '19', label: '19', allowedMarks: [0, 1, 2, 3] },
            { id: '18', label: '18', allowedMarks: [0, 1, 2, 3] },
            { id: '20-19-18', label: '20-19-18', allowedMarks: [0, 1, 2, 3] }
          ]
        }
      },
      {
        id: 'checkout',
        gameId: 'checkout',
        overrides: {
          title: 'Checkout (max 2 frecce)',
          maxDarts: 2,
          attempts: 5,
          targets: [50, 40, 36, 32]
        }
      },
      {
        id: 'checkout-121',
        gameId: 'checkout',
        overrides: {
          title: '121 in 6 frecce',
          maxDarts: 6,
          attempts: 5,
          targets: [121],
          note: 'Limite rigido: 121 chiuso in 6 frecce.'
        }
      },
      {
        id: 'legs-33',
        gameId: 'power-33',
        overrides: {
          title: '33 power training',
          turns: 5,
          dartsPerTurn: 3,
          startScore: 33,
          allowedSectors: [5, 20, 1, 18, 7, 19, 3, 17],
          note: 'Si parte da 33 e si arriva a 0. Punti validi su 5-20-1-18-7-19-3-17 e S/D-Bull.'
        }
      },
      {
        id: 'best-of-5',
        gameId: 'todo',
        overrides: {
          title: 'Partita al meglio dei 5 : av',
          note: 'Da implementare.'
        }
      }
    ]
  },
  {
    id: 'accademy-3',
    title: 'Accademy - Giorno 3',
    description: '100 frecce su 19, 20, bull + giro orologio.',
    sections: [
      {
        id: '100-19',
        gameId: 'target-volume',
        overrides: {
          title: '100 al 19',
          darts: 100,
          target: 19,
          marks: SCORE_MARKS
        }
      },
      {
        id: '100-20',
        gameId: 'target-volume',
        overrides: {
          title: '100 al 20',
          darts: 100,
          target: 20,
          marks: SCORE_MARKS
        }
      },
      {
        id: '100-bull',
        gameId: 'target-volume',
        overrides: {
          title: '100 al bull',
          darts: 100,
          target: 'bull',
          marks: { 0: 'miss', 1: 'single', 2: 'double' }
        }
      },
      {
        id: 'clock',
        gameId: 'clock-hitmiss',
        overrides: {
          title: 'Giro orologio (Hit/Miss, 3 frecce)',
          targetType: 'single',
          dartsPerTarget: 3,
          targets: CLOCK_NUMBERS,
          note: 'Ogni freccia vale 1 se colpisci il singolo, 0 se miss. Si passa al numero successivo dopo 3 tiri.'
        }
      }
    ]
  },
  {
    id: 'accademy-4',
    title: 'Accademy - Giorno 4',
    description: 'Giro orologio + 100 frecce su bull, 19, 20.',
    sections: [
      {
        id: 'clock',
        gameId: 'clock-hitmiss',
        overrides: {
          title: 'Giro orologio (Hit/Miss, 3 frecce)',
          targetType: 'single',
          dartsPerTarget: 3,
          targets: CLOCK_NUMBERS,
          note: 'Ogni freccia vale 1 se colpisci il singolo, 0 se miss. Si passa al numero successivo dopo 3 tiri.'
        }
      },
      {
        id: '100-bull',
        gameId: 'target-volume',
        overrides: {
          title: '100 al bull',
          darts: 100,
          target: 'bull',
          marks: { 0: 'miss', 1: 'single', 2: 'double' }
        }
      },
      {
        id: '100-19',
        gameId: 'target-volume',
        overrides: {
          title: '100 al 19',
          darts: 100,
          target: 19,
          marks: SCORE_MARKS
        }
      },
      {
        id: '100-20',
        gameId: 'target-volume',
        overrides: {
          title: '100 al 20',
          darts: 100,
          target: 20,
          marks: SCORE_MARKS
        }
      }
    ]
  },
  {
    id: 'routine-1',
    title: 'Routine 1 - Precisione mista',
    description: 'Singoli 20, doppi, bull, cricket, singoli.',
    sections: [
      {
        id: 'r1-20-single-9',
        gameId: 'target-volume',
        overrides: {
          title: '9 frecce al 20 singolo',
          darts: 9,
          target: 20,
          marks: { 0: 'miss', 1: 'single' },
          note: 'Doppio/triplo valgono 0.'
        }
      },
      {
        id: 'r1-doubles-1dart',
        gameId: 'clock-hitmiss',
        overrides: {
          title: '1 freccia per ogni doppio (con D-Bull)',
          targetType: 'double',
          dartsPerTarget: 1,
          targets: CLOCK_DOUBLES_WITH_BULL
        }
      },
      {
        id: 'r1-bull-50',
        gameId: 'target-volume',
        overrides: {
          title: '50 frecce al bull',
          darts: 50,
          target: 'bull',
          marks: { 0: 'miss', 1: 'single', 2: 'double' }
        }
      },
      {
        id: 'r1-cricket-3darts',
        gameId: 'score-visits',
        overrides: {
          title: 'Cricket (3 frecce per numero)',
          visits: CRICKET_TARGETS.length,
          marks: SCORE_MARKS,
          targets: CRICKET_TARGETS.map((target) => ({
            id: String(target),
            label: String(target).toUpperCase() === 'BULL' ? 'Bull' : String(target),
            allowedMarks: String(target).toLowerCase().includes('bull') ? [0, 1, 2] : [0, 1, 2, 3]
          }))
        }
      },
      {
        id: 'r1-singles-1dart',
        gameId: 'clock-hitmiss',
        overrides: {
          title: '1 freccia per ogni numero singolo',
          targetType: 'single',
          dartsPerTarget: 1,
          targets: CLOCK_NUMBERS
        }
      }
    ]
  },
  {
    id: 'routine-2',
    title: 'Routine 2 - Chiusure da tabella',
    description: 'Esercizio chiusure partendo dal 40.',
    sections: [
      {
        id: 'r2-checkout-2d',
        gameId: 'checkout',
        overrides: {
          title: 'Chiusure (2 frecce) da tabella',
          maxDarts: 2,
          attempts: 1,
          targets: CHECKOUT_LADDER_TWO_DART,
          note: 'Parti da 40 e avanza con la tabella.'
        }
      },
      {
        id: 'r2-checkout-3d',
        gameId: 'checkout',
        overrides: {
          title: 'Chiusure (3 frecce) da tabella',
          maxDarts: 3,
          attempts: 1,
          targets: CHECKOUT_LADDER_THREE_DART,
          note: 'Parti da 40 e avanza con la tabella.'
        }
      }
    ]
  },
  {
    id: 'routine-3',
    title: 'Routine 3 - 50-out',
    description: 'Double-out in 3 frecce (10 tentativi).',
    sections: [
      {
        id: 'r3-50-out',
        gameId: 'checkout',
        overrides: {
          title: '50-out (double-out, 3 frecce)',
          maxDarts: 3,
          attempts: 10,
          targets: [50],
          note: 'Chiudi in double-out.'
        }
      }
    ]
  },
  {
    id: 'routine-4',
    title: 'Routine 4 - 101-out',
    description: 'Double-out in 3 frecce (10 tentativi).',
    sections: [
      {
        id: 'r4-101-out',
        gameId: 'checkout',
        overrides: {
          title: '101-out (double-out, 3 frecce)',
          maxDarts: 3,
          attempts: 10,
          targets: [101],
          note: 'Chiudi in double-out.'
        }
      }
    ]
  },
  {
    id: 'routine-5',
    title: 'Routine 5 - 6 numeri (50 round)',
    description: 'Allenamento a punti su numeri scelti.',
    sections: [
      {
        id: 'r5-custom',
        gameId: 'todo',
        overrides: {
          title: '6 numeri per 50 round',
          note: 'Da implementare: 3 frecce per numero, media punti/freccia.'
        }
      }
    ]
  },
  {
    id: 'routine-6',
    title: 'Routine 6 - 3 numeri per round',
    description: 'Allenamento con 3 numeri diversi per round.',
    sections: [
      {
        id: 'r6-custom',
        gameId: 'todo',
        overrides: {
          title: '3 numeri per round (50 round)',
          note: 'Da implementare: 1 freccia per numero, cambio numeri ogni round.'
        }
      }
    ]
  },
  {
    id: 'routine-7',
    title: 'Routine 7 - Cricket vs avversario',
    description: 'Simulazione cricket contro avversario finto.',
    sections: [
      {
        id: 'r7-cricket-ai',
        gameId: 'todo',
        overrides: {
          title: 'Cricket vs avversario finto',
          note: 'Da implementare.'
        }
      }
    ]
  }
];

const buildRoutineSections = (routine) => (
  (routine.sections || []).map((section) => buildSectionFromGame(section)).filter(Boolean)
);

const routineSummary = (routine) => ({
  id: routine.id,
  title: routine.title,
  description: routine.description,
  sectionCount: buildRoutineSections(routine).length
});

const parseSessionRow = (row) => {
  let data = null;
  if (row?.data) {
    try { data = JSON.parse(row.data); } catch { data = null; }
  }
  return {
    id: row.id,
    routineId: row.routine_id,
    routineTitle: row.routine_title,
    status: row.status,
    data,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
};


const AUTOSCORE_BOARD = {
  center: 0.5,
  rDoubleOuter: 132 / 320,
  rDoubleInner: 118 / 320,
  rTripleOuter: 92 / 320,
  rTripleInner: 78 / 320,
  rSBull: 20 / 320,
  rDBull: 9 / 320,
  order: [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5],
};

function autoscoreCodeFromPoint(xNorm, yNorm) {
  const x = Number(xNorm);
  const y = Number(yNorm);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return 'M';
  const dx = x - AUTOSCORE_BOARD.center;
  const dy = y - AUTOSCORE_BOARD.center;
  const r = Math.sqrt(dx * dx + dy * dy);

  if (r > AUTOSCORE_BOARD.rDoubleOuter) return 'M';
  if (r <= AUTOSCORE_BOARD.rDBull) return 'DB';
  if (r <= AUTOSCORE_BOARD.rSBull) return 'SB';

  const angleRad = Math.atan2(dy, dx);
  const angleDeg = (angleRad * 180) / Math.PI;
  const fromTop = (angleDeg + 90 + 360) % 360;
  const seg = 360 / AUTOSCORE_BOARD.order.length;
  const idx = Math.floor((fromTop + seg / 2) / seg) % AUTOSCORE_BOARD.order.length;
  const num = AUTOSCORE_BOARD.order[idx];

  if (r >= AUTOSCORE_BOARD.rDoubleInner) return `D${num}`;
  if (r >= AUTOSCORE_BOARD.rTripleOuter) return `S${num}O`;
  if (r >= AUTOSCORE_BOARD.rTripleInner) return `T${num}`;
  return `S${num}I`;
}


const parseSessionData = (raw) => {
  if (!raw) return { sections: [] };
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return { sections: [] };
  }
};

const normalizeCalibrationPoints = (points) => {
  if (!Array.isArray(points)) return [];
  return points
    .map((p) => ({ x: Number(p?.x), y: Number(p?.y) }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    .map((p) => ({
      x: Math.max(0, Math.min(1, p.x)),
      y: Math.max(0, Math.min(1, p.y))
    }));
};

const ensureSessionOwner = (req, res, session) => {
  if (!session) return false;
  if (req.user.role === 'admin') return true;
  if (session.user_id !== req.user.id) {
    res.status(403).json({ error: 'Non autorizzato.' });
    return false;
  }
  return true;
};

router.get('/training/routines', authenticateToken, (_req, res) => {
  res.json(ROUTINES.map(routineSummary));
});

router.get('/training/games', authenticateToken, (_req, res) => {
  res.json(listTrainingGames());
});

router.get('/training/routines/:id', authenticateToken, (req, res) => {
  const routine = ROUTINES.find(r => r.id === req.params.id);
  if (!routine) return res.status(404).json({ error: 'Routine non trovata.' });
  res.json({ ...routine, sections: buildRoutineSections(routine) });
});

router.get('/training/sessions', authenticateToken, (req, res) => {
  db.all(
    'SELECT id, user_id, routine_id, routine_title, status, data, created_at, updated_at FROM training_sessions WHERE user_id = ? ORDER BY datetime(created_at) DESC',
    [req.user.id],
    (err, rows) => {
      if (err) return res.status(500).json({ error: 'Errore recupero sessioni.' });
      res.json((rows || []).map(parseSessionRow));
    }
  );
});

router.post('/training/sessions', authenticateToken, (req, res) => {
  const { routineId } = req.body || {};
  const routine = ROUTINES.find(r => r.id === routineId);
  if (!routine) return res.status(400).json({ error: 'Routine non valida.' });
  const id = uuidv4();
  const now = new Date().toISOString();
  const sections = buildRoutineSections(routine);
  const data = JSON.stringify({ sections: sections.map(section => ({ id: section.id, entries: [] })) });

  db.run(
    'INSERT INTO training_sessions (id, user_id, routine_id, routine_title, status, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, req.user.id, routine.id, routine.title, 'in_progress', data, now, now],
    function (err) {
      if (err) return res.status(500).json({ error: 'Errore creazione sessione.' });
      res.status(201).json({
        id,
        routineId: routine.id,
        routineTitle: routine.title,
        status: 'in_progress',
        data: JSON.parse(data),
        createdAt: now,
        updatedAt: now
      });
    }
  );
});

router.get('/training/sessions/:id', authenticateToken, (req, res) => {
  db.get(
    'SELECT id, user_id, routine_id, routine_title, status, data, created_at, updated_at FROM training_sessions WHERE id = ?',
    [req.params.id],
    (err, row) => {
      if (err) return res.status(500).json({ error: 'Errore recupero sessione.' });
      if (!row) return res.status(404).json({ error: 'Sessione non trovata.' });
      if (!ensureSessionOwner(req, res, row)) return;
      res.json(parseSessionRow(row));
    }
  );
});

router.put('/training/sessions/:id', authenticateToken, (req, res) => {
  const { status, data } = req.body || {};
  const allowedStatus = ['in_progress', 'completed', 'abandoned'];
  if (status && !allowedStatus.includes(status)) {
    return res.status(400).json({ error: 'Stato non valido.' });
  }

  db.get(
    'SELECT id, user_id, routine_id, routine_title, status, data, created_at, updated_at FROM training_sessions WHERE id = ?',
    [req.params.id],
    (err, row) => {
      if (err) return res.status(500).json({ error: 'Errore recupero sessione.' });
      if (!row) return res.status(404).json({ error: 'Sessione non trovata.' });
      if (!ensureSessionOwner(req, res, row)) return;

      const nextStatus = status || row.status;
      let dataPayload = row.data;
      if (data !== undefined) {
        try {
          dataPayload = JSON.stringify(data);
        } catch {
          return res.status(400).json({ error: 'Dati sessione non validi.' });
        }
      }

      db.run(
        'UPDATE training_sessions SET status = ?, data = ?, updated_at = ? WHERE id = ?',
        [nextStatus, dataPayload, new Date().toISOString(), row.id],
        function (err2) {
          if (err2) return res.status(500).json({ error: 'Errore aggiornamento sessione.' });
          res.json(parseSessionRow({ ...row, status: nextStatus, data: dataPayload, updated_at: new Date().toISOString() }));
        }
      );
    }
  );
});



router.get('/training/autoscore/calibration/:sessionId', authenticateToken, (req, res) => {
  db.get(
    'SELECT id, user_id, data FROM training_sessions WHERE id = ?',
    [req.params.sessionId],
    (err, row) => {
      if (err) return res.status(500).json({ error: 'Errore recupero calibrazione.' });
      if (!row) return res.status(404).json({ error: 'Sessione non trovata.' });
      if (!ensureSessionOwner(req, res, row)) return;

      const data = parseSessionData(row.data);
      const calibration = data?.autoscoreCalibration || null;
      return res.json({ calibration });
    }
  );
});

router.post('/training/autoscore/calibration/:sessionId', authenticateToken, (req, res) => {
  const points = normalizeCalibrationPoints(req.body?.points);
  if (points.length < 4) {
    return res.status(400).json({ error: 'Servono almeno 4 punti di calibrazione.' });
  }

  db.get(
    'SELECT id, user_id, data FROM training_sessions WHERE id = ?',
    [req.params.sessionId],
    (err, row) => {
      if (err) return res.status(500).json({ error: 'Errore recupero sessione.' });
      if (!row) return res.status(404).json({ error: 'Sessione non trovata.' });
      if (!ensureSessionOwner(req, res, row)) return;

      const data = parseSessionData(row.data);
      data.autoscoreCalibration = {
        points,
        updatedAt: new Date().toISOString(),
        source: 'manual-video-click'
      };

      const payload = JSON.stringify(data);
      db.run(
        'UPDATE training_sessions SET data = ?, updated_at = ? WHERE id = ?',
        [payload, new Date().toISOString(), row.id],
        (err2) => {
          if (err2) return res.status(500).json({ error: 'Errore salvataggio calibrazione.' });
          return res.json({ ok: true, calibration: data.autoscoreCalibration });
        }
      );
    }
  );
});


router.post('/training/autoscore/aruco-preview', authenticateToken, async (req, res) => {
  const { imageBase64 } = req.body || {};
  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return res.status(400).json({ error: 'imageBase64 mancante.' });
  }

  const arucoUrl = process.env.ARUCO_INFERENCE_URL || 'http://100.122.195.67:8766/warp';
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    const resp = await fetch(arucoUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64 }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return res.status(502).json({ error: data?.error || 'Errore servizio ArUco.' });
    }
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err?.message || 'Errore ArUco preview.' });
  }
});

router.post('/training/autoscore/yolo-detect', authenticateToken, async (req, res) => {
  const { imageBase64 } = req.body || {};
  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return res.status(400).json({ error: 'imageBase64 mancante.' });
  }

  let detectImageBase64 = imageBase64;
  let arucoMeta = { used: false, markerCount: 0 };

  // 0) Warp ArUco opzionale (di default DISATTIVO: alcuni modelli performano peggio sul frame warppato)
  const arucoDetectEnabled = process.env.ARUCO_DETECT_ENABLED === '1';
  if (arucoDetectEnabled) {
    const arucoUrl = process.env.ARUCO_INFERENCE_URL || 'http://100.122.195.67:8766/warp';
    try {
      const arucoCtrl = new AbortController();
      const arucoTimeout = setTimeout(() => arucoCtrl.abort(), 2500);
      const arucoRes = await fetch(arucoUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64 }),
        signal: arucoCtrl.signal,
      });
      clearTimeout(arucoTimeout);
      const arucoJson = await arucoRes.json().catch(() => ({}));
      if (arucoRes.ok && arucoJson?.found && arucoJson?.previewBase64) {
        detectImageBase64 = arucoJson.previewBase64.startsWith('data:')
          ? arucoJson.previewBase64
          : `data:image/jpeg;base64,${arucoJson.previewBase64}`;
        arucoMeta = { used: true, markerCount: Number(arucoJson?.markerCount || 0) };
      } else if (arucoRes.ok) {
        arucoMeta = { used: false, markerCount: Number(arucoJson?.markerCount || 0) };
      }
    } catch {
      // fallback raw frame
    }
  }

  const minConf = Number(process.env.AUTOSCORE_MIN_CONF || 0.78);
  const requireConfirm = process.env.AUTOSCORE_REQUIRE_CONFIRM !== '0';
  const apiKey = process.env.ROBOFLOW_API_KEY;
  const model = process.env.ROBOFLOW_MODEL || 'my-first-project-dhujd';
  const version = process.env.ROBOFLOW_VERSION || '1';

  // 1) Prima prova modello locale pose (madmachine)
  const poseUrl = process.env.POSE_INFERENCE_URL || 'http://100.122.195.67:8765/infer';
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const poseRes = await fetch(poseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: detectImageBase64 }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    const poseJson = await poseRes.json().catch(() => ({}));
    if (poseRes.ok && poseJson?.found && Number.isFinite(Number(poseJson?.x)) && Number.isFinite(Number(poseJson?.y))) {
      const conf = Number(poseJson?.confidence || 0);
      if (conf < minConf) {
        return res.json({ found: false, confidence: conf, provider: poseJson?.provider || 'local-pose-onnx', reason: 'low-confidence', aruco: arucoMeta });
      }

      if (requireConfirm && apiKey) {
        try {
          const rawConfirm = detectImageBase64.includes(',') ? detectImageBase64.split(',', 2)[1] : detectImageBase64;
          const rfUrlConfirm = `https://detect.roboflow.com/${model}/${version}?api_key=${apiKey}&format=json`;
          const rfResConfirm = await fetch(rfUrlConfirm, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: rawConfirm,
          });
          const rfJsonConfirm = await rfResConfirm.json().catch(() => ({}));
          const predsConfirm = Array.isArray(rfJsonConfirm?.predictions) ? rfJsonConfirm.predictions : [];
          const tipConfirm = predsConfirm.find((p) => ['dart_tip', 'arrow_tip', 'dart'].includes(String(p?.class || '').toLowerCase()));
          if (!tipConfirm || Number(tipConfirm?.confidence || 0) < minConf) {
            return res.json({ found: false, confidence: conf, provider: poseJson?.provider || 'local-pose-onnx', reason: 'unconfirmed-by-roboflow', aruco: arucoMeta });
          }
        } catch {
          return res.json({ found: false, confidence: conf, provider: poseJson?.provider || 'local-pose-onnx', reason: 'confirm-check-failed', aruco: arucoMeta });
        }
      }

      return res.json({
        found: true,
        x: Math.max(0, Math.min(1, Number(poseJson.x))),
        y: Math.max(0, Math.min(1, Number(poseJson.y))),
        confidence: conf,
        cls: 'dart_pose',
        provider: poseJson?.provider || 'local-pose-onnx',
        aruco: arucoMeta
      });
    }
  } catch {
    // fallback sotto
  }

  // 2) Fallback Roboflow detect
  if (!apiKey) {
    return res.status(500).json({ error: 'ROBOFLOW_API_KEY non configurata e pose locale non disponibile.' });
  }

  const raw = detectImageBase64.includes(',') ? detectImageBase64.split(',', 2)[1] : detectImageBase64;

  try {
    const rfUrl = `https://detect.roboflow.com/${model}/${version}?api_key=${apiKey}&format=json`;
    const rfRes = await fetch(rfUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: raw,
    });
    const rfJson = await rfRes.json().catch(() => ({}));
    if (!rfRes.ok) {
      return res.status(502).json({ error: rfJson?.error || 'Errore Roboflow detect.' });
    }

    const preds = Array.isArray(rfJson?.predictions) ? rfJson.predictions : [];
    const tip = preds.find((p) => ['dart_tip', 'arrow_tip', 'dart'].includes(String(p?.class || '').toLowerCase()));
    if (!tip) {
      return res.json({ found: false, predictions: preds.slice(0, 10), aruco: arucoMeta });
    }

    const imgW = Number(rfJson?.image?.width || 0);
    const imgH = Number(rfJson?.image?.height || 0);
    if (!imgW || !imgH) {
      return res.json({ found: false, error: 'Dimensioni immagine non disponibili', predictions: preds.slice(0, 10), aruco: arucoMeta });
    }

    const x = Math.max(0, Math.min(1, Number(tip.x) / imgW));
    const y = Math.max(0, Math.min(1, Number(tip.y) / imgH));

    const rfConf = Number(tip.confidence || 0);
    if (rfConf < minConf) {
      return res.json({ found: false, confidence: rfConf, provider: 'roboflow', reason: 'low-confidence', predictions: preds.slice(0, 10), aruco: arucoMeta });
    }

    return res.json({
      found: true,
      x,
      y,
      confidence: rfConf,
      cls: tip.class,
      provider: 'roboflow',
      predictions: preds.slice(0, 10),
      aruco: arucoMeta,
    });
  } catch (err) {
    return res.status(500).json({ error: err?.message || 'Errore detector YOLO.' });
  }
});


router.post('/training/autoscore/capture-frame', authenticateToken, async (req, res) => {
  const { imageBase64, expectedCode, predictedCode, confidence, note, dartsInFrame } = req.body || {};
  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return res.status(400).json({ error: 'imageBase64 mancante.' });
  }

  try {
    const raw = imageBase64.includes(',') ? imageBase64.split(',', 2)[1] : imageBase64;
    const rootDir = process.env.AUTOSCORE_CAPTURE_DIR || path.resolve(process.cwd(), 'autoscore-captures');
    const dateDir = new Date().toISOString().slice(0, 10);
    const outDir = path.join(rootDir, dateDir);
    await fs.mkdir(outDir, { recursive: true });

    const ts = Date.now();
    const id = `${ts}-${Math.random().toString(36).slice(2, 8)}`;
    const imgPath = path.join(outDir, `${id}.jpg`);
    const metaPath = path.join(outDir, `${id}.json`);

    await fs.writeFile(imgPath, Buffer.from(raw, 'base64'));
    const meta = {
      id,
      userId: req.user?.id || null,
      createdAt: new Date().toISOString(),
      expectedCode: expectedCode || null,
      predictedCode: predictedCode || null,
      confidence: Number.isFinite(Number(confidence)) ? Number(confidence) : null,
      note: typeof note === 'string' ? note.slice(0, 500) : null,
      dartsInFrame: Number.isFinite(Number(dartsInFrame)) ? Math.max(1, Math.min(3, Number(dartsInFrame))) : null,
    };
    await fs.writeFile(metaPath, JSON.stringify(meta, null, 2));

    return res.json({ ok: true, id, image: imgPath, meta: metaPath });
  } catch (err) {
    return res.status(500).json({ error: err?.message || 'Errore salvataggio frame test.' });
  }
});

router.post('/training/autoscore/score-point', authenticateToken, (req, res) => {
  const { x, y } = req.body || {};
  const code = autoscoreCodeFromPoint(x, y);
  return res.json({ code, x: Number(x), y: Number(y), ts: new Date().toISOString() });
});

export default router;
