import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const CLOCK_NUMBERS = Array.from({ length: 20 }, (_, i) => i + 1);
export const CLOCK_ADVANCE_TARGETS = [...CLOCK_NUMBERS, 'S-Bull', 'D-Bull'];
export const CLOCK_DOUBLES_WITH_BULL = [...CLOCK_NUMBERS, 'D-Bull'];
export const CRICKET_TARGETS = [20, 19, 18, 17, 16, 15, 'bull'];
export const SCORE_MARKS = { 0: 'miss', 1: 'single', 2: 'double', 3: 'triple' };

const loadCheckoutTable = () => {
  const candidates = [
    path.resolve(__dirname, '../data/jason_files/tabella_chiusure.json'),
    path.resolve(__dirname, '../src/data/checkoutTable.json')
  ];
  for (const filePath of candidates) {
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      return JSON.parse(raw);
    } catch {
      // continue
    }
  }
  return null;
};

const checkoutTable = loadCheckoutTable();

const buildCheckoutTargets = (rows, startScore = 40) => {
  const scores = Array.isArray(rows)
    ? rows.map((row) => Number(row?.score)).filter((score) => Number.isFinite(score))
    : [];
  const sorted = scores.filter((score) => score >= startScore).sort((a, b) => a - b);
  const result = [];
  const seen = new Set();
  if (Number.isFinite(startScore)) {
    seen.add(startScore);
    result.push(startScore);
  }
  sorted.forEach((score) => {
    if (!seen.has(score)) {
      seen.add(score);
      result.push(score);
    }
  });
  return result;
};

export const CHECKOUT_LADDER_TWO_DART = buildCheckoutTargets(checkoutTable?.two_dart_finishes, 40);
export const CHECKOUT_LADDER_THREE_DART = buildCheckoutTargets(checkoutTable?.three_dart_finishes, 40);

const GAME_TEMPLATES = [
  {
    id: 'clock-advance',
    buildSection: (overrides) => ({
      type: 'clock',
      clockMode: 'advance',
      dartsPerTarget: 3,
      targets: CLOCK_ADVANCE_TARGETS,
      ...overrides
    })
  },
  {
    id: 'clock-hitmiss',
    buildSection: (overrides) => ({
      type: 'clock',
      clockMode: 'binary',
      dartsPerTarget: 3,
      targets: CLOCK_NUMBERS,
      ...overrides
    })
  },
  {
    id: 'score-visits',
    buildSection: (overrides) => ({
      type: 'score',
      visits: 5,
      marks: SCORE_MARKS,
      ...overrides
    })
  },
  {
    id: 'checkout',
    buildSection: (overrides) => ({
      type: 'checkout',
      maxDarts: 2,
      attempts: 5,
      ...overrides
    })
  },
  {
    id: 'target-volume',
    buildSection: (overrides) => ({
      type: 'target-volume',
      darts: 100,
      marks: SCORE_MARKS,
      ...overrides
    })
  },
  {
    id: 'power-33',
    buildSection: (overrides) => ({
      type: 'power-33',
      title: '33 power training',
      turns: 5,
      dartsPerTurn: 3,
      startScore: 33,
      allowedSectors: [5, 20, 1, 18, 7, 19, 3, 17],
      scoring: {
        single: 1,
        double: 2,
        triple: 3,
        sbull: 2,
        dbull: 5,
        miss: 0,
        other: 0
      },
      ...overrides
    })
  },
  {
    id: 'todo',
    buildSection: (overrides) => ({
      type: 'todo',
      ...overrides
    })
  }
];

const TEMPLATE_MAP = new Map(GAME_TEMPLATES.map((template) => [template.id, template]));

export const TRAINING_GAMES = [
  {
    id: 'clock-advance',
    gameId: 'clock-advance',
    title: 'Giro orologio (avanzamento S/D/T)',
    description: '1-20 + S-Bull + D-Bull. 3 frecce per numero: S +1, D +2, T +3. Chiudi con D-Bull.',
    status: 'available'
  },
  {
    id: 'clock-hitmiss',
    gameId: 'clock-hitmiss',
    title: 'Giro orologio (Hit/Miss)',
    description: 'Hit vale 1, Miss vale 0. Varianti: 1 o 3 frecce per numero, singoli/doppi/tripli.',
    status: 'available'
  },
  {
    id: 'score-visits',
    gameId: 'score-visits',
    title: 'Score (5 visite da 3 frecce)',
    description: 'Segna Miss/S/D/T su Bull, 20, 19, 18 e 20-19-18.',
    status: 'available'
  },
  {
    id: 'checkout-basic',
    gameId: 'checkout',
    title: 'Checkout (max 2 frecce)',
    description: '5 tentativi su 50, 40, 36, 32.',
    status: 'available'
  },
  {
    id: 'checkout-121',
    gameId: 'checkout',
    title: '121 in 6 frecce',
    description: '5 tentativi. Limite rigido: chiusura in max 6 frecce.',
    status: 'available'
  },
  {
    id: 'target-100-20',
    gameId: 'target-volume',
    title: '100 al 20',
    description: '100 frecce sul 20, segna Miss/S/D/T.',
    status: 'available'
  },
  {
    id: 'target-100-19',
    gameId: 'target-volume',
    title: '100 al 19',
    description: '100 frecce sul 19, segna Miss/S/D/T.',
    status: 'available'
  },
  {
    id: 'target-100-bull',
    gameId: 'target-volume',
    title: '100 al bull',
    description: '100 frecce sul bull, segna Miss/S/D.',
    status: 'available'
  },
  {
    id: 'target-9-20-single',
    gameId: 'target-volume',
    title: '9 frecce al 20 singolo',
    description: 'Solo singolo conta. Doppio/triplo valgono 0.',
    status: 'available'
  },
  {
    id: 'target-50-bull',
    gameId: 'target-volume',
    title: '50 frecce al bull',
    description: '50 frecce sul bull, segna Miss/S/D.',
    status: 'available'
  },
  {
    id: 'cricket-3darts',
    gameId: 'score-visits',
    title: 'Cricket: 3 frecce per numero',
    description: '20-19-18-17-16-15-Bull. Segna Miss/S/D/T per ogni numero.',
    status: 'available'
  },
  {
    id: 'clock-doubles-1dart',
    gameId: 'clock-hitmiss',
    title: '1 freccia per ogni doppio (con D-Bull)',
    description: '1 tiro per settore doppio, Hit/Miss. Include D-Bull.',
    status: 'available'
  },
  {
    id: 'clock-singles-1dart',
    gameId: 'clock-hitmiss',
    title: '1 freccia per ogni singolo',
    description: '1 tiro per numero singolo, Hit/Miss.',
    status: 'available'
  },
  {
    id: 'checkout-ladder-2d',
    gameId: 'checkout',
    title: 'Chiusure da tabella (2 frecce)',
    description: 'Esercizio da 40 in su usando la tabella chiusure.',
    status: 'available'
  },
  {
    id: 'checkout-ladder-3d',
    gameId: 'checkout',
    title: 'Chiusure da tabella (3 frecce)',
    description: 'Esercizio da 40 in su usando la tabella chiusure.',
    status: 'available'
  },
  {
    id: 'outshot-50',
    gameId: 'checkout',
    title: '50-out (double-out, 3 frecce)',
    description: '10 tentativi per chiudere 50 in double-out con 3 frecce.',
    status: 'available'
  },
  {
    id: 'outshot-101',
    gameId: 'checkout',
    title: '101-out (double-out, 3 frecce)',
    description: '10 tentativi per chiudere 101 in double-out con 3 frecce.',
    status: 'available'
  },
  {
    id: 'power-33',
    gameId: 'power-33',
    title: '33 power training',
    description: '5 turni da 3 frecce. Singolo=1, Doppio=2, Triplo=3 sui settori validi, resto=0.',
    status: 'available'
  },
  {
    id: 'custom-6numbers-50rounds',
    gameId: 'todo',
    title: '6 numeri per 50 round (media punti)',
    description: 'Da implementare: 3 frecce per numero, media punti/freccia.',
    status: 'todo'
  },
  {
    id: 'custom-3numbers-50rounds',
    gameId: 'todo',
    title: '3 numeri per round (50 round)',
    description: 'Da implementare: 1 freccia per numero, 50 round.',
    status: 'todo'
  },
  {
    id: 'cricket-vs-ai',
    gameId: 'todo',
    title: 'Cricket vs avversario finto',
    description: 'Da implementare.',
    status: 'todo'
  },
  {
    id: 'best-of-5',
    gameId: 'todo',
    title: 'Partita al meglio dei 5 : av',
    description: 'Da implementare.',
    status: 'todo'
  }
];

export const buildSectionFromGame = (entry) => {
  if (!entry) return null;
  const gameId = entry.gameId || entry.id;
  const template = TEMPLATE_MAP.get(gameId);
  if (!template) {
    const { gameId: _ignore, overrides, ...rest } = entry;
    return { ...rest, ...(overrides || {}) };
  }
  const overrides = { ...(entry.overrides || {}) };
  const section = template.buildSection(overrides);
  if (entry.id) section.id = entry.id;
  return section;
};

export const listTrainingGames = () => (
  TRAINING_GAMES.map((game) => ({
    id: game.id,
    title: game.title,
    description: game.description,
    status: game.status
  }))
);
