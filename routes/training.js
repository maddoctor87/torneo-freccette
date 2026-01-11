import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import authenticateToken from '../middlewares/authenticateToken.js';
import db from '../database.js';

const router = express.Router();

const CLOCK_NUMBERS = Array.from({ length: 20 }, (_, i) => i + 1);
const CLOCK_ADVANCE_TARGETS = [...CLOCK_NUMBERS, 'S-Bull', 'D-Bull'];
const SCORE_MARKS = { 0: 'miss', 1: 'single', 2: 'double', 3: 'triple' };

const ROUTINES = [
  {
    id: 'giorno-1-singoli',
    title: 'Giorno 1 - Singoli',
    description: 'Routine base con singoli, score e checkout.',
    sections: [
      {
        id: 'clock-single-3',
        type: 'clock',
        title: 'Giro orologio singoli (avanzamento S/D/T)',
        targetType: 'single',
        dartsPerTarget: 3,
        clockMode: 'advance',
        targets: CLOCK_ADVANCE_TARGETS
      },
      {
        id: 'clock-single-1',
        type: 'clock',
        title: 'Giro orologio singoli (Hit/Miss, 3 frecce)',
        targetType: 'single',
        dartsPerTarget: 3,
        clockMode: 'binary',
        targets: CLOCK_NUMBERS,
        note: 'Ogni freccia vale 1 se colpisci il singolo, 0 se miss. Si passa al numero successivo dopo 3 tiri.'
      },
      {
        id: 'score',
        type: 'score',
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
      },
      {
        id: 'checkout',
        type: 'checkout',
        title: 'Checkout (max 2 frecce)',
        maxDarts: 2,
        attempts: 5,
        targets: [50, 40, 36, 32]
      },
      {
        id: 'checkout-121',
        type: 'checkout',
        title: '121 in 6 frecce',
        maxDarts: 6,
        attempts: 5,
        targets: [121],
        note: 'Limite rigido: 121 chiuso in 6 frecce.'
      },
      {
        id: 'legs-33',
        type: 'todo',
        title: '5 leg 33 pt',
        note: 'Da implementare.'
      },
      {
        id: 'best-of-5',
        type: 'todo',
        title: 'Partita al meglio dei 5 : av',
        note: 'Da implementare.'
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
        type: 'clock',
        title: 'Giro orologio doppi (avanzamento S/D/T)',
        targetType: 'double',
        dartsPerTarget: 3,
        clockMode: 'advance',
        targets: CLOCK_ADVANCE_TARGETS
      },
      {
        id: 'clock-double-1',
        type: 'clock',
        title: 'Giro orologio doppi (Hit/Miss, 3 frecce)',
        targetType: 'double',
        dartsPerTarget: 3,
        clockMode: 'binary',
        targets: CLOCK_NUMBERS,
        note: 'Ogni freccia vale 1 se colpisci il doppio, 0 se miss. Si passa al numero successivo dopo 3 tiri.'
      },
      {
        id: 'score',
        type: 'score',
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
      },
      {
        id: 'checkout',
        type: 'checkout',
        title: 'Checkout (max 2 frecce)',
        maxDarts: 2,
        attempts: 5,
        targets: [50, 40, 36, 32]
      },
      {
        id: 'checkout-121',
        type: 'checkout',
        title: '121 in 6 frecce',
        maxDarts: 6,
        attempts: 5,
        targets: [121],
        note: 'Limite rigido: 121 chiuso in 6 frecce.'
      },
      {
        id: 'legs-33',
        type: 'todo',
        title: '5 leg 33 pt',
        note: 'Da implementare.'
      },
      {
        id: 'best-of-5',
        type: 'todo',
        title: 'Partita al meglio dei 5 : av',
        note: 'Da implementare.'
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
        type: 'target-volume',
        title: '100 al 20',
        darts: 100,
        target: 20,
        marks: SCORE_MARKS
      },
      {
        id: '100-bull',
        type: 'target-volume',
        title: '100 al bull',
        darts: 100,
        target: 'bull',
        marks: { 0: 'miss', 1: 'single', 2: 'double' }
      },
      {
        id: '100-19',
        type: 'target-volume',
        title: '100 al 19',
        darts: 100,
        target: 19,
        marks: SCORE_MARKS
      },
      {
        id: 'clock',
        type: 'clock',
        title: 'Giro orologio (1 freccia per numero)',
        dartsPerTarget: 1,
        targets: CLOCK_NUMBERS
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
        type: 'clock',
        title: 'Giro orologio tripli (avanzamento S/D/T)',
        targetType: 'triple',
        dartsPerTarget: 3,
        clockMode: 'advance',
        targets: CLOCK_ADVANCE_TARGETS
      },
      {
        id: 'clock-triple-1',
        type: 'clock',
        title: 'Giro orologio tripli (Hit/Miss, 3 frecce)',
        targetType: 'triple',
        dartsPerTarget: 3,
        clockMode: 'binary',
        targets: CLOCK_NUMBERS,
        note: 'Ogni freccia vale 1 se colpisci il triplo, 0 se miss. Si passa al numero successivo dopo 3 tiri.'
      },
      {
        id: 'score',
        type: 'score',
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
      },
      {
        id: 'checkout',
        type: 'checkout',
        title: 'Checkout (max 2 frecce)',
        maxDarts: 2,
        attempts: 5,
        targets: [50, 40, 36, 32]
      },
      {
        id: 'checkout-121',
        type: 'checkout',
        title: '121 in 6 frecce',
        maxDarts: 6,
        attempts: 5,
        targets: [121],
        note: 'Limite rigido: 121 chiuso in 6 frecce.'
      },
      {
        id: 'legs-33',
        type: 'todo',
        title: '5 leg 33 pt',
        note: 'Da implementare.'
      },
      {
        id: 'best-of-5',
        type: 'todo',
        title: 'Partita al meglio dei 5 : av',
        note: 'Da implementare.'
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
        type: 'target-volume',
        title: '100 al 19',
        darts: 100,
        target: 19,
        marks: SCORE_MARKS
      },
      {
        id: '100-20',
        type: 'target-volume',
        title: '100 al 20',
        darts: 100,
        target: 20,
        marks: SCORE_MARKS
      },
      {
        id: '100-bull',
        type: 'target-volume',
        title: '100 al bull',
        darts: 100,
        target: 'bull',
        marks: { 0: 'miss', 1: 'single', 2: 'double' }
      },
      {
        id: 'clock',
        type: 'clock',
        title: 'Giro orologio (1 freccia per numero)',
        dartsPerTarget: 1,
        targets: CLOCK_NUMBERS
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
        type: 'clock',
        title: 'Giro orologio (1 freccia per numero)',
        dartsPerTarget: 1,
        targets: CLOCK_NUMBERS
      },
      {
        id: '100-bull',
        type: 'target-volume',
        title: '100 al bull',
        darts: 100,
        target: 'bull',
        marks: { 0: 'miss', 1: 'single', 2: 'double' }
      },
      {
        id: '100-19',
        type: 'target-volume',
        title: '100 al 19',
        darts: 100,
        target: 19,
        marks: SCORE_MARKS
      },
      {
        id: '100-20',
        type: 'target-volume',
        title: '100 al 20',
        darts: 100,
        target: 20,
        marks: SCORE_MARKS
      }
    ]
  }
];

const routineSummary = (routine) => ({
  id: routine.id,
  title: routine.title,
  description: routine.description,
  sectionCount: routine.sections.length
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

router.get('/training/routines/:id', authenticateToken, (req, res) => {
  const routine = ROUTINES.find(r => r.id === req.params.id);
  if (!routine) return res.status(404).json({ error: 'Routine non trovata.' });
  res.json(routine);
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
  const data = JSON.stringify({ sections: routine.sections.map(section => ({ id: section.id, entries: [] })) });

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

export default router;
