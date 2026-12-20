import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { fetchWithAuth } from '../utils/fetchWithAuth';
import { API_ENDPOINTS, getApiUrl } from '../config/apiConfig';

const STATUS_OPTIONS = [
  { value: 'in_progress', label: 'In corso' },
  { value: 'completed', label: 'Completata' },
  { value: 'abandoned', label: 'Abbandonata' }
];

const toNumber = (value) => {
  if (value === '' || value === null || value === undefined) return 0;
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

const findEntry = (entries, target) => {
  const key = String(target);
  return entries.find((entry) => {
    const entryKey = entry?.target ?? entry?.targetId ?? entry?.label ?? entry?.id;
    return String(entryKey) === key;
  });
};

const resolveActiveIndex = (existing, targets) => {
  if (!existing) return 0;
  if (existing.activeIndex !== undefined && existing.activeIndex !== null) {
    return existing.activeIndex;
  }
  const legacyTarget = existing.activeTarget;
  if (typeof legacyTarget === 'number') {
    if (legacyTarget >= 26) return targets.length;
    if (legacyTarget >= 25) return Math.max(targets.length - 1, 0);
    if (legacyTarget > 0) return Math.min(legacyTarget - 1, Math.max(targets.length - 1, 0));
  }
  if (typeof legacyTarget === 'string') {
    const idx = targets.indexOf(legacyTarget);
    if (idx >= 0) return idx;
  }
  return 0;
};

const POWER33_SHOT_MAP = {
  S: 1,
  D: 2,
  T: 3,
  SB: 2,
  DB: 5,
  M: 0
};
const POWER33_CODE_REGEX = /^(S|D|T)(\d{1,2})(I|O)?$/;
const POWER33_FORCE_MAP = {
  '5I': [19],
  '5O': [19],
  '20I': [19, 18],
  '20O': [19],
  '1I': [17],
  '1O': [19],
  '17I': [18],
  '17O': [20],
  '3I': [20],
  '3O': [18],
  '19I': [20],
  '19O': [18, 20],
  '7I': [20],
  '7O': [19, 20]
};

const isShotEmpty = (shot) => shot === '' || shot === null || shot === undefined;

const parsePower33Shot = (shot) => {
  if (isShotEmpty(shot)) return null;
  if (typeof shot === 'number') {
    return Number.isFinite(shot) ? { kind: null, sector: null, ring: null, value: shot } : null;
  }
  if (typeof shot === 'string') {
    const trimmed = shot.trim().toUpperCase();
    if (!trimmed) return null;
    if (POWER33_SHOT_MAP[trimmed] !== undefined) {
      return { kind: trimmed, sector: null, ring: null, value: POWER33_SHOT_MAP[trimmed] };
    }
    const match = trimmed.match(POWER33_CODE_REGEX);
    if (match) {
      const sector = Number(match[2]);
      if (Number.isFinite(sector)) {
        const ring = match[3] || null;
        return { kind: match[1], sector, ring, value: POWER33_SHOT_MAP[match[1]] || 0 };
      }
    }
    const num = Number(trimmed);
    return Number.isFinite(num) ? { kind: null, sector: null, ring: null, value: num } : null;
  }
  return null;
};

const resolvePower33ShotValue = (shot, allowedSectors, forcedTargets, bullAllowed) => {
  const parsed = parsePower33Shot(shot);
  if (!parsed) return null;
  if (parsed.kind === 'M') return 0;
  if (parsed.kind === 'SB' || parsed.kind === 'DB') {
    if (!bullAllowed) return 0;
    return parsed.value;
  }
  if (parsed.kind === 'S' || parsed.kind === 'D' || parsed.kind === 'T') {
    if (parsed.sector !== null && forcedTargets && forcedTargets.size && !forcedTargets.has(parsed.sector)) {
      return 0;
    }
    if (parsed.sector !== null && allowedSectors && !allowedSectors.has(parsed.sector)) {
      return 0;
    }
    return parsed.value ?? 0;
  }
  return parsed.value ?? null;
};

const formatPower33ShotLabel = (shot) => {
  const parsed = parsePower33Shot(shot);
  if (!parsed) return '';
  if (parsed.kind === 'SB') return 'S-Bull';
  if (parsed.kind === 'DB') return 'D-Bull';
  if (parsed.kind === 'M') return 'Miss';
  if ((parsed.kind === 'S' || parsed.kind === 'D' || parsed.kind === 'T') && parsed.sector != null) {
    if (parsed.kind === 'S' && parsed.ring) {
      return `${parsed.kind}${parsed.sector}${parsed.ring}`;
    }
    return `${parsed.kind}${parsed.sector}`;
  }
  if (parsed.kind) return parsed.kind;
  return String(parsed.value ?? '');
};

const resolvePower33ForcedTargets = (shot, allowedSet) => {
  const parsed = parsePower33Shot(shot);
  if (!parsed || parsed.kind !== 'S' || parsed.sector == null || !parsed.ring) return null;
  if (allowedSet && !allowedSet.has(parsed.sector)) return null;
  const key = `${parsed.sector}${parsed.ring}`;
  const targets = POWER33_FORCE_MAP[key];
  if (!targets || targets.length === 0) return null;
  return new Set(targets);
};

const DARTBOARD_ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
const DARTBOARD_SEGMENT_ANGLE = 360 / DARTBOARD_ORDER.length;
const DARTBOARD_HALF_ANGLE = DARTBOARD_SEGMENT_ANGLE / 2;
const DARTBOARD_SIZE = 320;
const DARTBOARD_CENTER = DARTBOARD_SIZE / 2;
const R_DOUBLE_OUTER = 132;
const R_DOUBLE_INNER = 118;
const R_TRIPLE_OUTER = 92;
const R_TRIPLE_INNER = 78;
const R_SBULL = 20;
const R_DBULL = 9;

const polarToCartesian = (cx, cy, radius, angleInDegrees) => {
  const angleInRadians = (angleInDegrees * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(angleInRadians),
    y: cy + radius * Math.sin(angleInRadians)
  };
};

const describeArcSegment = (cx, cy, innerRadius, outerRadius, startAngle, endAngle) => {
  const outerStart = polarToCartesian(cx, cy, outerRadius, endAngle);
  const outerEnd = polarToCartesian(cx, cy, outerRadius, startAngle);
  const innerStart = polarToCartesian(cx, cy, innerRadius, startAngle);
  const innerEnd = polarToCartesian(cx, cy, innerRadius, endAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? 0 : 1;
  return [
    `M ${outerStart.x} ${outerStart.y}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArcFlag} 0 ${outerEnd.x} ${outerEnd.y}`,
    `L ${innerStart.x} ${innerStart.y}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArcFlag} 1 ${innerEnd.x} ${innerEnd.y}`,
    'Z'
  ].join(' ');
};

const buildDartboardSegments = () => (
  DARTBOARD_ORDER.flatMap((number, index) => {
    const baseAngle = -90 + index * DARTBOARD_SEGMENT_ANGLE;
    const startAngle = baseAngle - DARTBOARD_HALF_ANGLE;
    const endAngle = baseAngle + DARTBOARD_HALF_ANGLE;
    const isEven = index % 2 === 0;
    const singleFill = isEven ? '#f5f5f5' : '#111827';
    const accentFill = isEven ? '#dc2626' : '#16a34a';
    return [
      {
        key: `${number}-double`,
        code: `D${number}`,
        fill: accentFill,
        path: describeArcSegment(DARTBOARD_CENTER, DARTBOARD_CENTER, R_DOUBLE_INNER, R_DOUBLE_OUTER, startAngle, endAngle)
      },
      {
        key: `${number}-outer-single`,
        code: `S${number}O`,
        fill: singleFill,
        path: describeArcSegment(DARTBOARD_CENTER, DARTBOARD_CENTER, R_TRIPLE_OUTER, R_DOUBLE_INNER, startAngle, endAngle)
      },
      {
        key: `${number}-triple`,
        code: `T${number}`,
        fill: accentFill,
        path: describeArcSegment(DARTBOARD_CENTER, DARTBOARD_CENTER, R_TRIPLE_INNER, R_TRIPLE_OUTER, startAngle, endAngle)
      },
      {
        key: `${number}-inner-single`,
        code: `S${number}I`,
        fill: singleFill,
        path: describeArcSegment(DARTBOARD_CENTER, DARTBOARD_CENTER, R_SBULL, R_TRIPLE_INNER, startAngle, endAngle)
      }
    ];
  })
);

const buildDartboardLabels = () => (
  DARTBOARD_ORDER.map((number, index) => {
    const angle = (-90 + index * DARTBOARD_SEGMENT_ANGLE) * (Math.PI / 180);
    const radius = R_DOUBLE_OUTER + 12;
    return {
      number,
      x: DARTBOARD_CENTER + Math.cos(angle) * radius,
      y: DARTBOARD_CENTER + Math.sin(angle) * radius
    };
  })
);

const computePower33State = (entries, turns, dartsPerTurn, startScore, allowedSectorsList) => {
  let allowedSectors = Array.isArray(allowedSectorsList)
    ? new Set(allowedSectorsList.map((sector) => Number(sector)).filter((sector) => Number.isFinite(sector)))
    : null;
  if (allowedSectors && allowedSectors.size === 0) {
    allowedSectors = null;
  }
  let runningScore = startScore;
  let finished = false;
  let previousShot = null;
  let bullGate = null;
  let bullUnlockedForTurn = false;
  let stopProcessing = false;
  let activeTurnAssigned = false;
  const turnStates = [];
  const sourceEntries = Array.isArray(entries) ? entries : [];
  for (let idx = 0; idx < sourceEntries.length; idx += 1) {
    const entry = sourceEntries[idx];
    const normalizedShots = Array.isArray(entry?.shots) ? entry.shots.slice(0, dartsPerTurn) : [];
    while (normalizedShots.length < dartsPerTurn) normalizedShots.push('');
    let turnTotal = 0;
    let thrown = 0;
    let bust = false;
    let bullBust = false;
    const shotValues = normalizedShots.map(() => null);
    if (!stopProcessing) {
      bullUnlockedForTurn = false;
      let turnHasEmpty = false;
      for (const shot of normalizedShots) {
        const forcedTargets = resolvePower33ForcedTargets(previousShot, allowedSectors);
        const remainingBeforeShot = runningScore - turnTotal;
        const bullAllowed = !bullGate
          && (remainingBeforeShot === 5 || bullUnlockedForTurn)
          && (!forcedTargets || remainingBeforeShot === 5);
        const parsed = parsePower33Shot(shot);
        if (!parsed) {
          turnHasEmpty = true;
          break;
        }
        const isBullShot = parsed.kind === 'SB' || parsed.kind === 'DB';
        if (isBullShot && !bullAllowed) {
          shotValues[thrown] = 0;
          thrown += 1;
          bullBust = true;
          bust = true;
          break;
        }
        const value = resolvePower33ShotValue(shot, allowedSectors, forcedTargets, bullAllowed);
        if (value === null) {
          turnHasEmpty = true;
          break;
        }
        shotValues[thrown] = value;
        if (parsed && (parsed.kind === 'D' || parsed.kind === 'T')) {
          if (parsed.sector != null && (!allowedSectors || allowedSectors.has(parsed.sector))) {
            bullUnlockedForTurn = true;
          }
        }
        if (parsed.kind === 'D' && bullGate) {
          if (bullGate.type === 'sector' && parsed.sector === bullGate.sector) {
            bullGate = null;
          } else if (bullGate.type === 'allowed') {
            if (parsed.sector != null && (!allowedSectors || allowedSectors.has(parsed.sector))) {
              bullGate = null;
            }
          }
        }
        if (parsed.kind === 'S' && parsed.sector != null) {
          bullGate = { type: 'sector', sector: parsed.sector };
        }
        if (remainingBeforeShot === 5 && parsed.kind === 'SB' && bullAllowed) {
          bullGate = { type: 'allowed' };
        }
        turnTotal += value;
        thrown += 1;
        if (!finished && runningScore - turnTotal < 0) {
          bust = true;
          break;
        }
        previousShot = shot;
      }
      if (!finished && !bust) {
        runningScore -= turnTotal;
        if (runningScore === 0) {
          finished = true;
        }
      } else if (bullBust) {
        runningScore = 5;
      }
      if (turnHasEmpty) {
        stopProcessing = true;
      }
    }
    const remainingSlots = Math.max(dartsPerTurn - thrown, 0);
    let disableInputs = finished || bust || remainingSlots === 0;
    if (!disableInputs) {
      if (activeTurnAssigned) {
        disableInputs = true;
      } else {
        activeTurnAssigned = true;
      }
    }
    turnStates.push({
      entry,
      turn: entry?.turn ?? idx + 1,
      normalizedShots,
      turnTotal,
      applied: (!finished && !bust) ? turnTotal : 0,
      thrown,
      bust,
      bullBust,
      remainingSlots,
      disableInputs,
      shotValues
    });
  }
  const totalScore = startScore - runningScore;
  const shotsUsed = turnStates.reduce((sum, state) => sum + state.thrown, 0);
  const nextForcedTargets = resolvePower33ForcedTargets(previousShot, allowedSectors);
  const activeTurnIndex = turnStates.findIndex((state) => !state.disableInputs);
  const bullAvailable = activeTurnIndex === -1
    ? false
    : !bullGate
      && (runningScore === 5 || bullUnlockedForTurn)
      && (!nextForcedTargets || runningScore === 5);
  return {
    turnStates,
    totalScore,
    remaining: runningScore,
    shotsUsed,
    isComplete: runningScore === 0,
    bullUnlocked: bullUnlockedForTurn,
    bullGate,
    bullAvailable,
    nextForcedTargets
  };
};

const buildPower33Entries = (existingEntries, turns, dartsPerTurn) => (
  Array.from({ length: turns }, (_, idx) => {
    const found = Array.isArray(existingEntries) ? existingEntries[idx] : {};
    const shots = Array.isArray(found?.shots) ? [...found.shots] : [];
    while (shots.length < dartsPerTurn) shots.push('');
    return {
      turn: idx + 1,
      shots: shots.slice(0, dartsPerTurn)
    };
  })
);

const buildSectionData = (section, existing) => {
  const entries = Array.isArray(existing?.entries) ? existing.entries : [];
  if (section.type === 'power-33') {
    const turns = Number(section.turns) || 5;
    const dartsPerTurn = Number(section.dartsPerTurn) || 3;
    const allowedSectors = Array.isArray(section.allowedSectors) ? section.allowedSectors : [5, 20, 1, 18, 7, 19, 3, 17];
    return {
      id: section.id,
      entries: buildPower33Entries(entries, turns, dartsPerTurn),
      turns,
      dartsPerTurn,
      startScore: Number(section.startScore) || 33,
      allowedSectors,
      runs: Array.isArray(existing?.runs) ? existing.runs : []
    };
  }
  if (section.type === 'clock') {
    const dartsPerTarget = Number(section.dartsPerTarget) || 1;
    const targets = Array.isArray(section.targets) ? section.targets : [];
    return {
      id: section.id,
      entries: (section.targets || []).map((target) => {
        const found = findEntry(entries, target) || {};
        if (section.clockMode === 'advance') {
          return {
            target,
            targetType: section.targetType || null
          };
        }
        if (section.clockMode === 'binary') {
          const marks = Array.isArray(found.marks) ? found.marks.map((mark) => {
            if (mark === '' || mark === null || mark === undefined) return '';
            return Number(mark) ? 1 : 0;
          }) : [];
          while (marks.length < dartsPerTarget) marks.push('');
          return {
            target,
            marks: marks.slice(0, dartsPerTarget),
            targetType: section.targetType || null
          };
        }
        if (dartsPerTarget === 1) {
          return {
            target,
            dartsUsed: found.dartsUsed ?? '',
            targetType: section.targetType || null
          };
        }
        return {
          target,
          hits: found.hits ?? found.hitCount ?? found.count ?? '',
          dartsPerTarget,
          targetType: section.targetType || null
        };
      }),
      activeIndex: section.clockMode === 'advance' ? resolveActiveIndex(existing, targets) : undefined,
      dartIndex: section.clockMode === 'advance' ? (existing?.dartIndex ?? 1) : undefined,
      log: section.clockMode === 'advance' ? (Array.isArray(existing?.log) ? existing.log : []) : undefined
    };
  }

  if (section.type === 'score') {
    return {
      id: section.id,
      entries: (section.targets || []).map((target) => {
        const key = target?.id ?? target?.label ?? target;
        const found = findEntry(entries, key) || {};
        const allowedMarks = Array.isArray(target?.allowedMarks)
          ? target.allowedMarks
          : Array.isArray(section.allowedMarks)
            ? section.allowedMarks
            : null;
        return {
          target: key,
          label: target?.label ?? String(key),
          misses: found.misses ?? '',
          singles: found.singles ?? '',
          doubles: found.doubles ?? '',
          triples: found.triples ?? '',
          allowedMarks
        };
      })
    };
  }

  if (section.type === 'target-volume') {
    const key = section.target ?? section.id;
    const found = findEntry(entries, key) || {};
    const allowedMarks = Array.isArray(section.allowedMarks)
      ? section.allowedMarks
      : section.marks
        ? Object.keys(section.marks).map((mark) => Number(mark)).filter((mark) => Number.isFinite(mark))
        : null;
    return {
      id: section.id,
      entries: [{
        target: key,
        label: section.title,
        misses: found.misses ?? '',
        singles: found.singles ?? '',
        doubles: found.doubles ?? '',
        triples: found.triples ?? '',
        allowedMarks
      }]
    };
  }

  if (section.type === 'checkout') {
    return {
      id: section.id,
      entries: (section.targets || []).map((target) => {
        const found = findEntry(entries, target) || {};
        return {
          target,
          attempts: found.attempts ?? '',
          successCount: found.successCount ?? ''
        };
      })
    };
  }

  return {
    id: section.id,
    entries: Array.isArray(existing?.entries) ? existing.entries : []
  };
};

const sanitizeShotsEntry = (entry) => {
  const clean = { ...entry };
  if (Array.isArray(clean.shots)) {
    clean.shots = clean.shots.map((shot) => {
      if (shot === '' || shot === null || shot === undefined) return null;
      if (typeof shot === 'string') return shot;
      const num = Number(shot);
      return Number.isFinite(num) ? num : null;
    });
  }
  return clean;
};

const sanitizeFormData = (formData) => {
  const sections = (formData?.sections || []).map((section) => {
    const entries = (section.entries || []).map((entry) => {
      const clean = sanitizeShotsEntry(entry);
      if (clean.allowedMarks) {
        delete clean.allowedMarks;
      }
      if (Array.isArray(clean.marks)) {
        clean.marks = clean.marks.map((mark) => {
          if (mark === '' || mark === null || mark === undefined) return null;
          const num = Number(mark);
          return Number.isFinite(num) ? num : null;
        });
      }
      ['misses', 'singles', 'doubles', 'triples', 'attempts', 'successCount', 'dartsUsed', 'hits', 'dartsPerTarget'].forEach((field) => {
        if (clean[field] !== undefined) {
          clean[field] = toNumber(clean[field]);
        }
      });
      return clean;
    });
    const cleanSection = { ...section, entries };
    if (Array.isArray(section.runs)) {
      cleanSection.runs = section.runs.map((run) => {
        const runEntries = Array.isArray(run?.entries)
          ? run.entries.map((entry) => sanitizeShotsEntry(entry))
          : [];
        return { ...run, entries: runEntries };
      });
    }
    if (Array.isArray(section.log)) {
      cleanSection.log = section.log.map((entry) => ({
        targetIndex: toNumber(entry.targetIndex),
        targetLabel: entry.targetLabel || entry.target,
        value: toNumber(entry.value),
        label: entry.label
      }));
    }
    if (section.activeIndex !== undefined) {
      cleanSection.activeIndex = toNumber(section.activeIndex);
    }
    if (section.dartIndex !== undefined) {
      cleanSection.dartIndex = toNumber(section.dartIndex);
    }
    return cleanSection;
  });
  return { sections };
};

function TrainingSessionDetail() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const [session, setSession] = useState(null);
  const [routine, setRoutine] = useState(null);
  const [formData, setFormData] = useState(null);
  const [status, setStatus] = useState('in_progress');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [message, setMessage] = useState('');
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [videoError, setVideoError] = useState('');
  const [videoReady, setVideoReady] = useState(false);
  const [videoRetryKey, setVideoRetryKey] = useState(0);
  const [autoscoreEnabled, setAutoscoreEnabled] = useState(false);
  const [autoscoreBusy, setAutoscoreBusy] = useState(false);
  const [autoscoreLast, setAutoscoreLast] = useState('');
  const [autoscoreTestMode, setAutoscoreTestMode] = useState(false);
  const [autoscoreExpectedCode, setAutoscoreExpectedCode] = useState('');
  const [autoscoreTestNote, setAutoscoreTestNote] = useState('');
  const [calibrationSavedAt, setCalibrationSavedAt] = useState('');
  const [calibrationPointsCount, setCalibrationPointsCount] = useState(0);
  const [calibrationPoints, setCalibrationPoints] = useState([]);
  const [detectorStatus, setDetectorStatus] = useState('idle');
  const [detectorSensitivity, setDetectorSensitivity] = useState('medium');
  const [detectorDebug, setDetectorDebug] = useState({ ratio: 0, quiet: 0, threshold: 0 });
  const previewRef = useRef(null);
  const previewStreamRef = useRef(null);

  useEffect(() => {
    const loadSession = async () => {
      setLoading(true);
      setError('');
      try {
        const res = await fetchWithAuth(getApiUrl(`${API_ENDPOINTS.TRAINING_SESSIONS}/${sessionId}`));
        if (!res?.ok) {
          const data = await res?.json?.().catch(() => ({}));
          throw new Error(data?.error || 'Sessione non trovata.');
        }
        const sessionData = await res.json();
        setSession(sessionData);
        setStatus(sessionData.status || 'in_progress');

        const routineRes = await fetchWithAuth(getApiUrl(`${API_ENDPOINTS.TRAINING_ROUTINES}/${sessionData.routineId}`));
        if (!routineRes?.ok) {
          const data = await routineRes?.json?.().catch(() => ({}));
          throw new Error(data?.error || 'Routine non trovata.');
        }
        const routineData = await routineRes.json();
        setRoutine(routineData);

        const existingSections = (sessionData?.data?.sections || []).reduce((acc, section) => {
          if (section?.id) acc[section.id] = section;
          return acc;
        }, {});
        const merged = {
          sections: (routineData.sections || []).map((section) => (
            buildSectionData(section, existingSections[section.id])
          ))
        };
        setFormData(merged);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };
    loadSession();
  }, [sessionId]);

  useEffect(() => {
    let cancelled = false;

    const stopPreview = () => {
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach((track) => track.stop());
        previewStreamRef.current = null;
      }
      if (previewRef.current) {
        previewRef.current.srcObject = null;
      }
    };

    const startPreview = async () => {
      setVideoError('');
      setVideoReady(false);

      let constraints = { video: true, audio: false };
      try {
        const prefRes = await fetchWithAuth(getApiUrl(API_ENDPOINTS.ME_DEVICES));
        if (prefRes?.ok) {
          const prefs = await prefRes.json();
          const enabled = prefs?.videoEnabled ?? true;
          setVideoEnabled(enabled);
          if (!enabled) return;

          const video = {};
          if (prefs?.videoDeviceId) video.deviceId = { exact: prefs.videoDeviceId };

          if (prefs?.videoResolution && String(prefs.videoResolution).includes('x')) {
            const [w, h] = String(prefs.videoResolution).split('x').map((v) => Number(v));
            if (Number.isFinite(w) && Number.isFinite(h)) {
              video.width = { ideal: w };
              video.height = { ideal: h };
            }
          }

          if (prefs?.videoFps) {
            const fps = Number(prefs.videoFps);
            if (Number.isFinite(fps) && fps > 0) {
              video.frameRate = { ideal: fps };
            }
          }

          constraints = { video: Object.keys(video).length ? video : true, audio: false };
        }
      } catch {
        // fallback default constraints
      }

      try {
        let stream;
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
        } catch (firstErr) {
          const hasExactDevice = typeof constraints?.video === 'object' && constraints?.video?.deviceId?.exact;
          if (!hasExactDevice) throw firstErr;
          // fallback: device preferito non più valido
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        previewStreamRef.current = stream;
        if (previewRef.current) previewRef.current.srcObject = stream;
        setVideoReady(true);
      } catch (err) {
        setVideoError(err?.message || 'Impossibile avviare la webcam. Controlla permessi browser e dispositivo video.');
      }
    };

    startPreview();

    return () => {
      cancelled = true;
      stopPreview();
    };
  }, [videoRetryKey]);


  useEffect(() => {
    const loadCalibrationFromProfile = async () => {
      try {
        const res = await fetchWithAuth(getApiUrl(API_ENDPOINTS.ME_DEVICES));
        if (!res?.ok) return;
        const data = await res.json();
        const points = Array.isArray(data?.autoscoreCalibration?.points) ? data.autoscoreCalibration.points : [];
        setCalibrationPoints(points);
        setCalibrationPointsCount(points.length);
        setCalibrationSavedAt(data?.autoscoreCalibration?.updatedAt || '');
      } catch {
        // ignore
      }
    };
    loadCalibrationFromProfile();
  }, []);




  const sectionViews = useMemo(() => {
    if (!routine || !formData) return [];
    return (routine.sections || []).map((section) => {
      const dataSection = formData.sections.find((sec) => sec.id === section.id);
      if (section.type === 'clock' && section.clockMode === 'advance') {
        const seeded = dataSection || { id: section.id };
        const targets = Array.isArray(section.targets) ? section.targets : [];
        const activeIndex = resolveActiveIndex(seeded, targets);
        return {
          ...section,
          data: {
            ...seeded,
            activeIndex,
            dartIndex: seeded.dartIndex ?? 1,
            log: Array.isArray(seeded.log) ? seeded.log : []
          }
        };
      }
      return { ...section, data: dataSection };
    });
  }, [routine, formData]);

  const power33Context = useMemo(() => {
    if (!routine || !formData) return null;
    const routineSection = (routine.sections || []).find((sec) => sec.type === 'power-33');
    if (!routineSection) return null;
    const dataSection = (formData.sections || []).find((sec) => sec.id === routineSection.id);
    if (!dataSection) return null;

    const entries = dataSection.entries || [];
    const turns = Number(routineSection.turns) || 5;
    const dartsPerTurn = Number(routineSection.dartsPerTurn) || 3;
    const startScore = Number(routineSection.startScore) || 33;
    const allowedSectors = Array.isArray(routineSection.allowedSectors) ? routineSection.allowedSectors : [];
    const state = computePower33State(entries, turns, dartsPerTurn, startScore, allowedSectors);

    const activeTurnIndex = state.turnStates.findIndex((t) => !t.disableInputs);
    const activeTurn = activeTurnIndex >= 0 ? state.turnStates[activeTurnIndex] : null;
    const activeShotIndex = activeTurn ? activeTurn.normalizedShots.findIndex((shot) => isShotEmpty(shot)) : -1;
    const boardDisabled = activeTurnIndex === -1 || state.isComplete || activeShotIndex < 0;

    return {
      sectionId: routineSection.id,
      dartsPerTurn,
      activeTurnIndex,
      boardDisabled,
    };
  }, [routine, formData]);


  useEffect(() => {
    if (!autoscoreEnabled) return;
    if (!videoReady || !previewRef.current) return;
    if (!power33Context || power33Context.boardDisabled) return;
    if (!Array.isArray(calibrationPoints) || calibrationPoints.length < 4) {
      setDetectorStatus('calibrazione mancante');
      return;
    }

    const roi = (() => {
      const base = calibrationPoints.slice(0, 4);
      const xs = base.map((p) => Number(p?.x)).filter(Number.isFinite);
      const ys = base.map((p) => Number(p?.y)).filter(Number.isFinite);
      if (xs.length < 4 || ys.length < 4) return null;
      const minX = Math.max(0, Math.min(...xs));
      const maxX = Math.min(1, Math.max(...xs));
      const minY = Math.max(0, Math.min(...ys));
      const maxY = Math.min(1, Math.max(...ys));
      return { minX, maxX, minY, maxY };
    })();
    if (!roi) {
      setDetectorStatus('ROI non valida');
      return;
    }

    const video = previewRef.current;
    const canvas = document.createElement('canvas');
    const W = 160;
    const H = 160;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    let last = null;
    let quietFrames = 0;
    let hadQuietWindow = false;
    let lastTrigger = 0;
    let running = true;

    const cfg = detectorSensitivity === 'high' ? { quiet: 0.015, spike: 0.03 } : detectorSensitivity === 'low' ? { quiet: 0.01, spike: 0.06 } : { quiet: 0.012, spike: 0.045 };

    const tick = async () => {
      if (!running) return;
      if (!video.videoWidth || !video.videoHeight) {
        requestAnimationFrame(tick);
        return;
      }
      try {
        const sx = roi.minX * video.videoWidth;
        const sy = roi.minY * video.videoHeight;
        const sw = Math.max(10, (roi.maxX - roi.minX) * video.videoWidth);
        const sh = Math.max(10, (roi.maxY - roi.minY) * video.videoHeight);
        ctx.drawImage(video, sx, sy, sw, sh, 0, 0, W, H);
        const frame = ctx.getImageData(0, 0, W, H).data;

        if (last) {
          let changed = 0;
          let sumX = 0;
          let sumY = 0;
          for (let y = 0; y < H; y += 2) {
            for (let x = 0; x < W; x += 2) {
              const i = (y * W + x) * 4;
              const g = (frame[i] + frame[i + 1] + frame[i + 2]) / 3;
              const lg = last[i];
              const d = Math.abs(g - lg);
              if (d > 28) {
                changed += 1;
                sumX += x;
                sumY += y;
              }
            }
          }
          const total = (W / 2) * (H / 2);
          const ratio = changed / total;
          if (ratio < cfg.quiet) {
            quietFrames += 1;
            if (quietFrames >= 3) hadQuietWindow = true;
          } else {
            quietFrames = 0;
          }

          const now = Date.now();
          setDetectorDebug({ ratio, quiet: quietFrames, threshold: cfg.spike });
          if (hadQuietWindow && ratio > cfg.spike && (now - lastTrigger) > 1200 && changed > 14 && !autoscoreBusy) {
            lastTrigger = now;
            quietFrames = 0;
            hadQuietWindow = false;
            const cx = sumX / changed;
            const cy = sumY / changed;
            const nx = roi.minX + (cx / W) * (roi.maxX - roi.minX);
            const ny = roi.minY + (cy / H) * (roi.maxY - roi.minY);

            setAutoscoreBusy(true);
            setDetectorStatus('hit rilevato');
            try {
              const res = await fetchWithAuth(getApiUrl('/api/training/autoscore/score-point'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ x: nx, y: ny })
              });
              if (res?.ok) {
                const data = await res.json();
                const code = data?.code;
                if (code) {
                  applyPower33Shot(power33Context.sectionId, power33Context.activeTurnIndex, power33Context.dartsPerTurn, code);
                  setAutoscoreLast(code);
                }
              }
            } catch {
              setDetectorStatus('errore detector');
            } finally {
              setAutoscoreBusy(false);
            }
          } else {
            setDetectorStatus(ratio > 0.02 ? 'movimento...' : 'in attesa');
          }
        } else {
          setDetectorStatus('inizializzazione');
        }

        // store grayscale sampled
        const next = new Uint8Array(frame.length / 4);
        for (let i = 0, j = 0; i < frame.length; i += 4, j += 1) {
          next[j * 4] = ((frame[i] + frame[i + 1] + frame[i + 2]) / 3) | 0;
        }
        // compat indexing above (i values) keep sparse array style
        const sparse = new Uint8Array(frame.length);
        for (let i = 0, j = 0; i < frame.length; i += 4, j += 1) sparse[i] = next[j * 4];
        last = sparse;
      } catch {
        // ignore frame errors
      }
      setTimeout(() => requestAnimationFrame(tick), 180);
    };

    tick();
    return () => {
      running = false;
      setDetectorStatus('idle');
    };
  }, [autoscoreEnabled, videoReady, calibrationPoints, power33Context, autoscoreBusy, detectorSensitivity]);


  const runAssistedDetection = async () => {
    if (!previewRef.current || !power33Context || power33Context.boardDisabled || autoscoreBusy) return;
    if (!Array.isArray(calibrationPoints) || calibrationPoints.length < 4) {
      setDetectorStatus('calibrazione mancante');
      return;
    }
    const base = calibrationPoints.slice(0, 4);
    const xs = base.map((p) => Number(p?.x)).filter(Number.isFinite);
    const ys = base.map((p) => Number(p?.y)).filter(Number.isFinite);
    if (xs.length < 4 || ys.length < 4) return;
    const roi = { minX: Math.max(0, Math.min(...xs)), maxX: Math.min(1, Math.max(...xs)), minY: Math.max(0, Math.min(...ys)), maxY: Math.min(1, Math.max(...ys)) };

    const video = previewRef.current;
    const canvas = document.createElement('canvas');
    const W = 180, H = 180;
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    setAutoscoreBusy(true);
    setDetectorStatus('assistita: acquisizione...');

    const frames = [];
    for (let k = 0; k < 8; k += 1) {
      const sx = roi.minX * video.videoWidth;
      const sy = roi.minY * video.videoHeight;
      const sw = Math.max(10, (roi.maxX - roi.minX) * video.videoWidth);
      const sh = Math.max(10, (roi.maxY - roi.minY) * video.videoHeight);
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, W, H);
      frames.push(ctx.getImageData(0, 0, W, H).data);
      await new Promise((r) => setTimeout(r, 120));
    }

    let best = null;
    for (let i = 1; i < frames.length; i += 1) {
      const prev = frames[i - 1];
      const cur = frames[i];
      let changed = 0, sumX = 0, sumY = 0;
      for (let y = 0; y < H; y += 2) {
        for (let x = 0; x < W; x += 2) {
          const idx = (y * W + x) * 4;
          const g = (cur[idx] + cur[idx + 1] + cur[idx + 2]) / 3;
          const pg = (prev[idx] + prev[idx + 1] + prev[idx + 2]) / 3;
          const d = Math.abs(g - pg);
          if (d > 24) { changed += 1; sumX += x; sumY += y; }
        }
      }
      if (!best || changed > best.changed) {
        best = { changed, cx: changed ? sumX / changed : W / 2, cy: changed ? sumY / changed : H / 2 };
      }
    }

    if (!best || best.changed < 10) {
      setDetectorStatus('assistita: nessun impatto');
      setAutoscoreBusy(false);
      return;
    }

    const nx = roi.minX + (best.cx / W) * (roi.maxX - roi.minX);
    const ny = roi.minY + (best.cy / H) * (roi.maxY - roi.minY);
    try {
      const res = await fetchWithAuth(getApiUrl('/api/training/autoscore/score-point'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ x: nx, y: ny })
      });
      if (res?.ok) {
        const data = await res.json();
        if (data?.code) {
          applyPower33Shot(power33Context.sectionId, power33Context.activeTurnIndex, power33Context.dartsPerTurn, data.code);
          setAutoscoreLast(data.code);
          setDetectorStatus('assistita: ok');
        }
      }
    } finally {
      setAutoscoreBusy(false);
    }
  };


  const captureAutoscoreFrame = async ({ imageBase64, predictedCode = null, confidence = null } = {}) => {
    const video = previewRef.current;
    if (!video) throw new Error('Preview non pronta');
    let payloadImage = imageBase64;
    if (!payloadImage) {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 1280;
      canvas.height = video.videoHeight || 720;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas non disponibile');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      payloadImage = canvas.toDataURL('image/jpeg', 0.9);
    }

    const capRes = await fetchWithAuth(getApiUrl('/api/training/autoscore/capture-frame'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: payloadImage,
        expectedCode: autoscoreExpectedCode.trim() || null,
        predictedCode,
        confidence,
        note: autoscoreTestNote.trim() || null,
      })
    });
    const capJson = await capRes.json().catch(() => ({}));
    if (!capRes?.ok) throw new Error(capJson?.error || 'Errore salvataggio frame test');
    return capJson;
  };

  const captureAutoscoreFrameOnly = async () => {
    if (!previewRef.current || autoscoreBusy) return;
    setAutoscoreBusy(true);
    try {
      await captureAutoscoreFrame({});
      setDetectorStatus('Frame test salvato');
      setAutoscoreLast('frame salvato');
    } catch (err) {
      setDetectorStatus(`Capture errore: ${err?.message || 'sconosciuto'}`);
    } finally {
      setAutoscoreBusy(false);
    }
  };

  const runYoloDetection = async () => {
    if (!previewRef.current || !power33Context || power33Context.boardDisabled || autoscoreBusy) return;
    setAutoscoreBusy(true);
    setDetectorStatus('YOLO: acquisizione frame');
    try {
      const video = previewRef.current;
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 1280;
      canvas.height = video.videoHeight || 720;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas non disponibile');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imageBase64 = canvas.toDataURL('image/jpeg', 0.9);

      const yoloRes = await fetchWithAuth(getApiUrl('/api/training/autoscore/yolo-detect'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64 })
      });
      const yoloJson = await yoloRes.json().catch(() => ({}));
      if (!yoloRes?.ok) throw new Error(yoloJson?.error || 'Errore YOLO');
      if (!yoloJson?.found) {
        setDetectorStatus('YOLO: nessuna freccia rilevata');
        return;
      }

      const scoreRes = await fetchWithAuth(getApiUrl('/api/training/autoscore/score-point'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ x: yoloJson.x, y: yoloJson.y })
      });
      const scoreJson = await scoreRes.json().catch(() => ({}));
      if (!scoreRes?.ok) throw new Error(scoreJson?.error || 'Errore scoring');
      if (scoreJson?.code) {
        applyPower33Shot(power33Context.sectionId, power33Context.activeTurnIndex, power33Context.dartsPerTurn, scoreJson.code);
        setAutoscoreLast(`${scoreJson.code} (YOLO ${(Number(yoloJson.confidence || 0) * 100).toFixed(0)}%)`);
        if (autoscoreTestMode) {
          await captureAutoscoreFrame({ imageBase64, predictedCode: scoreJson.code, confidence: yoloJson.confidence });
        }
        setDetectorStatus('YOLO: colpo applicato');
      }
    } catch (err) {
      setDetectorStatus(`YOLO errore: ${err?.message || 'sconosciuto'}`);
    } finally {
      setAutoscoreBusy(false);
    }
  };

  const updateEntryField = (sectionId, entryIndex, field, value) => {
    setFormData((prev) => {
      if (!prev) return prev;
      const sections = prev.sections.map((section) => {
        if (section.id !== sectionId) return section;
        const entries = section.entries.map((entry, idx) => (
          idx === entryIndex ? { ...entry, [field]: value } : entry
        ));
        return { ...section, entries };
      });
      return { ...prev, sections };
    });
  };

  const applyPower33Shot = (sectionId, entryIndex, dartsPerTurn, code) => {
    setFormData((prev) => {
      if (!prev) return prev;
      const sections = prev.sections.map((section) => {
        if (section.id !== sectionId) return section;
        const entries = section.entries.map((entry, idx) => {
          if (idx !== entryIndex) return entry;
          const shots = Array.isArray(entry.shots) ? [...entry.shots] : [];
          while (shots.length < dartsPerTurn) shots.push('');
          const nextIndex = shots.findIndex((shot) => shot === '' || shot === null || shot === undefined);
          if (nextIndex === -1) return { ...entry, shots };
          shots[nextIndex] = code;
          return { ...entry, shots };
        });
        return { ...section, entries };
      });
      return { ...prev, sections };
    });
  };

  const handlePower33Restart = (sectionId, turns, dartsPerTurn, startScore) => {
    if (!formData) return;
    const updatedSections = formData.sections.map((section) => {
      if (section.id !== sectionId) return section;
      const state = computePower33State(section.entries, turns, dartsPerTurn, startScore, section.allowedSectors);
      const run = {
        completedAt: new Date().toISOString(),
        totalScore: state.totalScore,
        dartsUsed: state.shotsUsed,
        entries: section.entries
      };
      const runs = Array.isArray(section.runs) ? [...section.runs, run] : [run];
      const entries = buildPower33Entries([], turns, dartsPerTurn);
      return { ...section, entries, runs };
    });
    const updated = { ...formData, sections: updatedSections };
    setFormData(updated);
    handleSave(undefined, updated);
  };

  const applyBinaryMark = (sectionId, entryIndex, dartsPerTarget, value) => {
    setFormData((prev) => {
      if (!prev) return prev;
      const sections = prev.sections.map((section) => {
        if (section.id !== sectionId) return section;
        const entries = section.entries.map((entry, idx) => {
          if (idx !== entryIndex) return entry;
          const marks = Array.isArray(entry.marks) ? [...entry.marks] : [];
          while (marks.length < dartsPerTarget) marks.push('');
          const nextIndex = marks.findIndex((mark) => mark === '' || mark === null || mark === undefined);
          if (nextIndex === -1) {
            return { ...entry, marks };
          }
          marks[nextIndex] = value;
          return { ...entry, marks };
        });
        return { ...section, entries };
      });
      return { ...prev, sections };
    });
  };

  const handleSave = async (nextStatus, overrideData) => {
    if (!formData || !session) return;
    setSaving(true);
    setSaveError('');
    setMessage('');
    const payloadStatus = nextStatus || status;
    const payloadData = sanitizeFormData(overrideData || formData);
    try {
      const res = await fetchWithAuth(getApiUrl(`${API_ENDPOINTS.TRAINING_SESSIONS}/${session.id}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: payloadStatus, data: payloadData })
      });
      if (!res?.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || 'Errore salvataggio sessione.');
      }
      const updated = await res.json();
      setSession(updated);
      setStatus(updated.status || payloadStatus);
      // keep local formData: sanitizeFormData strips allowedMarks needed by the UI
      setMessage('Sessione salvata.');
    } catch (err) {
      setSaveError(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="text-center text-gray-600 py-10">Caricamento sessione...</div>;
  }

  if (error) {
    return (
      <div className="max-w-4xl mx-auto bg-white rounded shadow p-6">
        <div className="text-red-600 mb-3">{error}</div>
        <button
          type="button"
          className="bg-gray-200 hover:bg-gray-300 text-gray-800 px-4 py-2 rounded"
          onClick={() => navigate('/training')}
        >
          Torna alle sessioni
        </button>
      </div>
    );
  }

  if (!session || !routine || !formData) return null;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="bg-white rounded shadow p-6 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{routine.title}</h1>
            <div className="text-sm text-gray-500">Sessione: {session.id}</div>
          </div>
          <Link to="/training" className="text-sm text-blue-600 underline">
            Torna alle sessioni
          </Link>
        </div>
        <div className="grid md:grid-cols-3 gap-3 text-sm">
          <div className="bg-gray-50 border rounded p-3">
            <div className="text-xs text-gray-500 uppercase mb-1">Stato</div>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="w-full border rounded px-2 py-1 text-sm"
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          <div className="bg-gray-50 border rounded p-3">
            <div className="text-xs text-gray-500 uppercase mb-1">Creata</div>
            <div>{new Date(session.createdAt).toLocaleString('it-IT')}</div>
          </div>
          <div className="bg-gray-50 border rounded p-3">
            <div className="text-xs text-gray-500 uppercase mb-1">Ultimo aggiornamento</div>
            <div>{new Date(session.updatedAt).toLocaleString('it-IT')}</div>
          </div>
        </div>
        <div className="bg-gray-50 border rounded p-3">
          <div className="text-xs text-gray-500 uppercase mb-2">Video allenamento</div>
          {!videoEnabled && <div className="text-sm text-gray-600">Video disattivato dal profilo dispositivo.</div>}
          {videoEnabled && (
            <>
              <div
                className="w-full max-w-md overflow-hidden rounded border bg-black relative"
                style={{ aspectRatio: '16 / 9' }}
              >
                <video
                  ref={previewRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full h-full object-cover"
                />
              </div>
              {!videoReady && !videoError && <div className="text-xs text-gray-500 mt-2">Avvio webcam...</div>}
              {videoError && <div className="text-xs text-red-600 mt-2">{videoError}</div>}
              <div className="mt-2 flex flex-wrap gap-2 items-center">
                <button
                  type="button"
                  className="px-3 py-1 text-xs rounded bg-gray-200 hover:bg-gray-300 text-gray-800"
                  onClick={() => setVideoRetryKey((v) => v + 1)}
                >
                  Riavvia anteprima
                </button>

              </div>
              <div className="text-xs text-gray-500 mt-1">
                Calibrazione da profilo: <strong>{calibrationPointsCount}</strong> punti{calibrationSavedAt ? ` • salvata: ${new Date(calibrationSavedAt).toLocaleString('it-IT')}` : ''}
              </div>
            </>
          )}
        </div>

        {message && <div className="text-green-600 text-sm">{message}</div>}
        {saveError && <div className="text-red-600 text-sm">{saveError}</div>}
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded shadow disabled:opacity-60"
            disabled={saving}
            onClick={() => handleSave()}
          >
            {saving ? 'Salvo...' : 'Salva'}
          </button>
          <button
            type="button"
            className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded shadow disabled:opacity-60"
            disabled={saving}
            onClick={() => handleSave('completed')}
          >
            Completa
          </button>
          <button
            type="button"
            className="bg-gray-200 hover:bg-gray-300 text-gray-800 px-4 py-2 rounded shadow disabled:opacity-60"
            disabled={saving}
            onClick={() => handleSave('abandoned')}
          >
            Abbandona
          </button>
        </div>
      </div>

      {sectionViews.map((section) => {
        const dataEntries = section.data?.entries || [];
      if (section.type === 'clock') {
        const dartsPerTarget = Number(section.dartsPerTarget) || 1;
          const isSingleDart = dartsPerTarget === 1;
          const isAdvanceClock = section.clockMode === 'advance';
          const isBinaryClock = section.clockMode === 'binary';
          const log = Array.isArray(section.data?.log) ? section.data.log : [];
          const totalDarts = isAdvanceClock
            ? log.length
            : isSingleDart
              ? dataEntries.reduce((sum, entry) => sum + toNumber(entry.dartsUsed), 0)
              : dataEntries.length * dartsPerTarget;
          const totalHits = isAdvanceClock
            ? log.reduce((sum, entry) => sum + (entry.value > 0 ? 1 : 0), 0)
            : isBinaryClock
              ? dataEntries.reduce((sum, entry) => sum + (Array.isArray(entry.marks)
                ? entry.marks.reduce((inner, mark) => inner + (Number(mark) === 1 ? 1 : 0), 0)
                : 0), 0)
              : isSingleDart
                ? 0
                : dataEntries.reduce((sum, entry) => sum + toNumber(entry.hits), 0);
          const totalMisses = isAdvanceClock
            ? log.reduce((sum, entry) => sum + (entry.value === 0 ? 1 : 0), 0)
            : isBinaryClock
              ? Math.max(totalDarts - totalHits, 0)
              : !isSingleDart ? Math.max(totalDarts - totalHits, 0) : 0;
          const targets = Array.isArray(section.targets) ? section.targets : [];
          const activeIndex = section.data?.activeIndex ?? 0;
          const activeLabel = targets[activeIndex];
          const isCompleted = activeIndex >= targets.length;
          const dartIndex = section.data?.dartIndex ?? 1;
          return (
            <div key={section.id} className="bg-white rounded shadow p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-lg font-semibold">{section.title}</h2>
                  <p className="text-sm text-gray-500">
                    {isAdvanceClock
                      ? 'Premi S/D/T/Miss per ogni tiro sul numero attivo.'
                      : isBinaryClock
                        ? `Segna Hit/Miss per ognuno dei ${dartsPerTarget} tiri su ogni numero.`
                        : isSingleDart
                      ? 'Inserisci quante frecce hai usato per chiudere ogni numero.'
                      : `Segna quante frecce sono andate sul settore (0-${dartsPerTarget}).`}
                  </p>
                </div>
                <div className="text-sm text-gray-600">
                  {isAdvanceClock
                    ? <>Frecce totali: <strong>{totalDarts}</strong> • Hit: <strong>{totalHits}</strong> • Miss: <strong>{totalMisses}</strong></>
                    : isBinaryClock
                      ? <>Punteggio: <strong>{totalHits}</strong> • Frecce totali: <strong>{totalDarts}</strong></>
                    : isSingleDart
                    ? <>Frecce totali: <strong>{totalDarts}</strong></>
                    : <>Colpite: <strong>{totalHits}</strong> • Miss: <strong>{totalMisses}</strong></>}
                </div>
              </div>
              {isAdvanceClock && (
                <div className="mb-4 p-3 border rounded bg-gray-50 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-sm font-semibold text-gray-800">
                    Target attivo: <span className="text-green-700">{isCompleted ? 'Completato' : (activeLabel ?? '—')}</span>
                  </div>
                  <div className="text-sm text-gray-600">
                    Tiro {dartIndex}/3
                  </div>
                  {isCompleted && (
                    <div className="text-sm font-semibold text-green-700">
                      Chiuso con D-Bull
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {[
                      { label: 'S', value: 1 },
                      { label: 'D', value: 2 },
                      { label: 'T', value: 3 },
                      { label: 'Miss', value: 0 }
                    ].map((button) => {
                      const isBull = typeof activeLabel === 'string' && activeLabel.toLowerCase().includes('bull');
                      if (isBull && button.label === 'T') return null;
                      return (
                        <button
                          key={button.label}
                          type="button"
                          disabled={isCompleted}
                          className={`px-3 py-2 rounded text-sm font-semibold ${
                            isCompleted
                              ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                              : button.label === 'Miss'
                                ? 'bg-gray-200 text-gray-700 hover:bg-gray-300'
                                : 'bg-green-600 text-white hover:bg-green-700'
                          }`}
                          onClick={() => {
                            setFormData((prev) => {
                              if (!prev) return prev;
                              const sections = prev.sections.map((s) => {
                                if (s.id !== section.id) return s;
                                const nextLog = Array.isArray(s.log) ? [...s.log] : [];
                                const nextEntry = {
                                  targetIndex: activeIndex,
                                  targetLabel: activeLabel,
                                  value: button.value,
                                  label: button.label
                                };
                                nextLog.push(nextEntry);
                                if (nextLog.length > 600) nextLog.shift();
                                let nextIndex = activeIndex;
                                if (button.value > 0) {
                                  nextIndex = Math.min(activeIndex + button.value, Math.max(targets.length - 1, 0));
                                }
                                if (activeLabel === 'D-Bull' && button.label === 'D') {
                                  nextIndex = targets.length;
                                }
                                let nextDartIndex = dartIndex + 1;
                                if (nextDartIndex > 3) nextDartIndex = 1;
                                return {
                                  ...s,
                                  log: nextLog,
                                  activeIndex: nextIndex,
                                  dartIndex: nextDartIndex
                                };
                              });
                              return { ...prev, sections };
                            });
                          }}
                        >
                          {button.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="text-xs text-gray-500 uppercase border-b">
                    <tr>
                      <th className="py-2 pr-4 text-left">Numero</th>
                      {isSingleDart ? (
                        <th className="py-2 pr-4 text-left">Frecce usate</th>
                      ) : isAdvanceClock ? (
                        <th className="py-2 pr-4 text-left">Stato</th>
                      ) : isBinaryClock ? (
                        <>
                          <th className="py-2 pr-4 text-left">Tiri</th>
                          <th className="py-2 pr-4 text-left">Segna</th>
                        </>
                      ) : (
                        <th className="py-2 pr-4 text-left">Frecce a segno</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {dataEntries.map((entry, entryIndex) => {
                      const normalizedMarks = (() => {
                        if (!isBinaryClock) return [];
                        const marks = Array.isArray(entry.marks) ? [...entry.marks] : [];
                        while (marks.length < dartsPerTarget) marks.push('');
                        return marks.slice(0, dartsPerTarget);
                      })();
                      return (
                        <tr key={entry.target} className="border-b last:border-b-0">
                          <td className="py-2 pr-4 font-semibold text-gray-800">
                            {entry.target}
                          </td>
                          {isSingleDart ? (
                            <td className="py-2 pr-4">
                              <input
                                type="number"
                                min={0}
                                value={entry.dartsUsed}
                                onChange={(e) => updateEntryField(section.id, entryIndex, 'dartsUsed', e.target.value)}
                                className="w-24 border rounded px-2 py-1"
                                placeholder="0"
                              />
                            </td>
                          ) : isAdvanceClock ? (
                            <td className="py-2 pr-4">
                              <span className={`text-xs px-2 py-1 rounded ${entryIndex === activeIndex ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}`}>
                                {entryIndex === activeIndex ? 'Attivo' : '—'}
                              </span>
                            </td>
                          ) : isBinaryClock ? (
                            <>
                              <td className="py-2 pr-4">
                                <div className="flex items-center gap-2">
                                  {normalizedMarks.map((mark, dartIndex) => {
                                    const markValue = mark === '' || mark === null || mark === undefined ? null : Number(mark);
                                    const colorClass = markValue === 1
                                      ? 'bg-green-600'
                                      : markValue === 0
                                        ? 'bg-red-500'
                                        : 'bg-gray-300';
                                    return (
                                      <span
                                        key={dartIndex}
                                        className={`w-3 h-3 rounded-full ${colorClass}`}
                                        aria-label={`Tiro ${dartIndex + 1}`}
                                      />
                                    );
                                  })}
                                </div>
                              </td>
                              <td className="py-2 pr-4">
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    className="px-3 py-1 rounded text-xs font-semibold bg-green-600 text-white hover:bg-green-700"
                                    onClick={() => applyBinaryMark(section.id, entryIndex, dartsPerTarget, 1)}
                                  >
                                    Hit
                                  </button>
                                  <button
                                    type="button"
                                    className="px-3 py-1 rounded text-xs font-semibold bg-red-500 text-white hover:bg-red-600"
                                    onClick={() => applyBinaryMark(section.id, entryIndex, dartsPerTarget, 0)}
                                  >
                                    Miss
                                  </button>
                                </div>
                              </td>
                            </>
                          ) : (
                            <td className="py-2 pr-4">
                              <input
                                type="number"
                                min={0}
                                max={dartsPerTarget}
                                value={entry.hits}
                                onChange={(e) => updateEntryField(section.id, entryIndex, 'hits', e.target.value)}
                                className="w-24 border rounded px-2 py-1"
                                placeholder="0"
                              />
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {isAdvanceClock && (
                <div className="mt-4">
                  <h3 className="text-sm font-semibold text-gray-800 mb-2">Log tiri</h3>
                  {log.length === 0 ? (
                    <div className="text-xs text-gray-500">Nessun tiro registrato.</div>
                  ) : (
                    <div className="flex flex-wrap gap-2 text-xs">
                      {log.map((entry, idx) => {
                        const targetLabel = entry.targetLabel ?? entry.target ?? entry.targetIndex;
                        return (
                          <span key={`${targetLabel}-${idx}`} className="px-2 py-1 rounded bg-gray-100 text-gray-700">
                            {targetLabel} {entry.label}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        }

        if (section.type === 'power-33') {
          const turns = Number(section.turns) || 5;
          const dartsPerTurn = Number(section.dartsPerTurn) || 3;
          const startScore = Number(section.startScore) || 33;
          const allowedSectors = Array.isArray(section.allowedSectors) ? section.allowedSectors : [];
          const power33State = computePower33State(dataEntries, turns, dartsPerTurn, startScore, allowedSectors);
          const totalScore = power33State.totalScore;
          const shotsUsed = power33State.shotsUsed;
          const remaining = power33State.remaining;
          const isComplete = power33State.isComplete;
          const savedRuns = Array.isArray(section.runs) ? section.runs.length : 0;
          const bullUnlocked = power33State.bullUnlocked;
          const bullGate = power33State.bullGate;
          const bullAvailable = power33State.bullAvailable;
          const allowedSet = allowedSectors.length
            ? new Set(allowedSectors.map((sector) => Number(sector)).filter((sector) => Number.isFinite(sector)))
            : null;
          const baseAllowedSet = allowedSet && allowedSet.size ? allowedSet : null;
          const dartboardSegments = buildDartboardSegments();
          const dartboardLabels = buildDartboardLabels();
          const activeTurnIndex = power33State.turnStates.findIndex((state) => !state.disableInputs);
          const activeTurn = activeTurnIndex >= 0 ? power33State.turnStates[activeTurnIndex] : null;
          const activeShotIndex = activeTurn ? activeTurn.normalizedShots.findIndex((shot) => isShotEmpty(shot)) : -1;
          const activeDartNumber = activeTurn ? activeTurn.thrown + 1 : null;
          const forcedTargets = power33State.nextForcedTargets;
          const boardDisabled = activeTurnIndex === -1 || isComplete || activeShotIndex < 0;
          const isFailed = !isComplete && activeTurnIndex === -1;
          const handlePower33BoardShot = (code) => {
            if (boardDisabled) return;
            applyPower33Shot(section.id, activeTurnIndex, dartsPerTurn, code);
          };

          const handlePower33AutoScoreClick = async (event) => {
            if (!autoscoreEnabled || boardDisabled || autoscoreBusy) return;
            const rect = event.currentTarget.getBoundingClientRect();
            if (!rect?.width || !rect?.height) return;
            const rawX = ((event.clientX - rect.left) / rect.width) * DARTBOARD_SIZE;
            const rawY = ((event.clientY - rect.top) / rect.height) * DARTBOARD_SIZE;
            const x = Math.max(0, Math.min(1, rawX / DARTBOARD_SIZE));
            const y = Math.max(0, Math.min(1, rawY / DARTBOARD_SIZE));

            setAutoscoreBusy(true);
            setAutoscoreLast('');
            try {
              const res = await fetchWithAuth(getApiUrl('/api/training/autoscore/score-point'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ x, y })
              });
              if (!res?.ok) {
                const data = await res?.json?.().catch(() => ({}));
                throw new Error(data?.error || 'Autoscore non disponibile');
              }
              const data = await res.json();
              const code = data?.code;
              if (code) {
                handlePower33BoardShot(code);
                setAutoscoreLast(code);
              }
            } catch (err) {
              setAutoscoreLast(`errore: ${err.message}`);
            } finally {
              setAutoscoreBusy(false);
            }
          };
          return (
            <div key={section.id} className="bg-white rounded shadow p-6">
              <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
                <div>
                  <h2 className="text-lg font-semibold">{section.title}</h2>
                  <p className="text-sm text-gray-500">
                    Obiettivo: 33 punti in 3 turni (11 per turno). 5 turni totali da 3 frecce. Singolo=1, Doppio=2, Triplo=3 sui settori validi, S-Bull=2, D-Bull=5, resto=0.
                  </p>
                  {allowedSectors.length > 0 && (
                    <div className="text-xs text-gray-500 mt-2">
                      Settori validi: <strong>{allowedSectors.join('-')}</strong>
                    </div>
                  )}
                </div>
                <div className="text-sm text-gray-700 space-y-1">
                  <div>Frecce: <strong>{shotsUsed}</strong> / {turns * dartsPerTurn}</div>
                  <div>Totale: <strong>{totalScore}</strong></div>
                  <div className={isComplete ? 'text-green-600' : ''}>
                    Rimangono: <strong>{remaining}</strong>
                  </div>
                  <div className="text-xs text-gray-500">Run salvati: {savedRuns}</div>
                </div>
              </div>
              {isComplete && (
                <div className="mb-4 p-3 border rounded bg-green-50 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-sm font-semibold text-green-700">
                    Hai chiuso il 33. Vuoi ricominciare o completare la sessione?
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="px-3 py-2 rounded text-sm font-semibold bg-green-600 text-white hover:bg-green-700"
                      onClick={() => handlePower33Restart(section.id, turns, dartsPerTurn, startScore)}
                    >
                      Ricomincia
                    </button>
                    <button
                      type="button"
                      className="px-3 py-2 rounded text-sm font-semibold bg-blue-600 text-white hover:bg-blue-700"
                      onClick={() => handleSave('completed')}
                    >
                      Completa sessione
                    </button>
                  </div>
                </div>
              )}
              {isFailed && (
                <div className="mb-4 p-3 border rounded bg-amber-50 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-sm font-semibold text-amber-700">
                    Allenamento fallito dopo 5 turni. Vuoi ricominciare o continuare con il prossimo allenamento?
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="px-3 py-2 rounded text-sm font-semibold bg-amber-600 text-white hover:bg-amber-700"
                      onClick={() => handlePower33Restart(section.id, turns, dartsPerTurn, startScore)}
                    >
                      Ricomincia
                    </button>
                    <button
                      type="button"
                      className="px-3 py-2 rounded text-sm font-semibold bg-blue-600 text-white hover:bg-blue-700"
                      onClick={() => handleSave()}
                    >
                      Continua
                    </button>
                  </div>
                </div>
              )}
              <div className="grid md:grid-cols-[360px_1fr] gap-6 items-start">
                <div className="flex flex-col items-center gap-3">
                  <div className="text-xs font-semibold text-gray-500 uppercase">Bersaglio interattivo</div>
                  <div className="relative">
                    <svg
                      viewBox={`0 0 ${DARTBOARD_SIZE} ${DARTBOARD_SIZE}`}
                      className={`w-72 h-72 ${boardDisabled ? 'opacity-60' : ''}`}
                      style={{ pointerEvents: boardDisabled ? 'none' : 'auto' }}
                      onClick={handlePower33AutoScoreClick}
                    >
                      <circle cx={DARTBOARD_CENTER} cy={DARTBOARD_CENTER} r={R_DOUBLE_OUTER + 6} fill="#0f172a" />
                      {dartboardSegments.map((segment) => {
                        const parsed = parsePower33Shot(segment.code);
                        const number = parsed?.sector ?? null;
                        const isAllowedNumber = baseAllowedSet ? number != null && baseAllowedSet.has(number) : true;
                        const isForcedNumber = forcedTargets ? number != null && forcedTargets.has(number) : false;
                        const opacity = forcedTargets
                          ? (isForcedNumber ? 1 : 0.25)
                          : (isAllowedNumber ? 1 : 0.25);
                        const strokeColor = isForcedNumber ? '#facc15' : '#0f172a';
                        return (
                          <path
                            key={segment.key}
                            d={segment.path}
                            fill={segment.fill}
                            stroke={strokeColor}
                            strokeWidth={isForcedNumber ? 1.6 : 0.6}
                            opacity={opacity}
                            className={boardDisabled ? '' : 'cursor-pointer hover:opacity-90'}
                            onClick={() => {
                              if (!boardDisabled && !autoscoreEnabled) handlePower33BoardShot(segment.code);
                            }}
                          >
                            <title>{segment.code}</title>
                          </path>
                        );
                      })}
                      <circle
                        cx={DARTBOARD_CENTER}
                        cy={DARTBOARD_CENTER}
                        r={R_SBULL}
                        fill="#16a34a"
                        stroke={bullAvailable ? '#0f172a' : '#6b7280'}
                        strokeWidth={bullAvailable ? 0.6 : 0.4}
                        opacity={bullAvailable ? 1 : (bullUnlocked ? 0.45 : 0.25)}
                        className={!boardDisabled ? 'cursor-pointer hover:opacity-90' : ''}
                        onClick={() => {
                          if (!boardDisabled && !autoscoreEnabled) handlePower33BoardShot('SB');
                        }}
                      >
                        <title>S-Bull</title>
                      </circle>
                      <circle
                        cx={DARTBOARD_CENTER}
                        cy={DARTBOARD_CENTER}
                        r={R_DBULL}
                        fill="#dc2626"
                        stroke={bullAvailable ? '#0f172a' : '#6b7280'}
                        strokeWidth={bullAvailable ? 0.6 : 0.4}
                        opacity={bullAvailable ? 1 : (bullUnlocked ? 0.45 : 0.25)}
                        className={!boardDisabled ? 'cursor-pointer hover:opacity-90' : ''}
                        onClick={() => {
                          if (!boardDisabled && !autoscoreEnabled) handlePower33BoardShot('DB');
                        }}
                      >
                        <title>D-Bull</title>
                      </circle>
                      {dartboardLabels.map((label) => (
                        <text
                          key={label.number}
                          x={label.x}
                          y={label.y}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fontSize="10"
                          fill="#e5e7eb"
                        >
                          {label.number}
                        </text>
                      ))}
                    </svg>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-gray-600">
                    <span>Singolo: +1</span>
                    <span>Doppio: +2</span>
                    <span>Triplo: +3</span>
                    <span>S-Bull: +2</span>
                    <span>D-Bull: +5</span>
                    <span>Altro: 0</span>
                  </div>
                  <div className="text-xs text-gray-500">
                    SxI = singolo interno • SxO = singolo esterno
                  </div>
                  <div className="text-xs text-gray-500">
                    Bull disponibile: <strong>{bullAvailable ? 'si' : 'no'}</strong>
                  </div>
                  {bullGate && (
                    <div className="text-xs font-semibold text-amber-600">
                      Bull bloccato: {bullGate.type === 'sector'
                        ? `serve D${bullGate.sector}.`
                        : 'serve un doppio sui settori validi.'}
                    </div>
                  )}
                  {forcedTargets && (
                    <div className="text-xs font-semibold text-amber-600">
                      Target forzato: {Array.from(forcedTargets).join(' / ')}
                    </div>
                  )}
                  <div className="text-xs text-gray-500">
                    {activeTurn ? (
                      <>Turno attivo: <strong>{activeTurn.entry.turn}</strong> • Freccia <strong>{activeDartNumber}</strong></>
                    ) : (
                      <>Nessun turno attivo.</>
                    )}
                  </div>
                  <div className="flex gap-2 items-center flex-wrap">
                    <button
                      type="button"
                      className={`px-3 py-1 rounded text-xs font-semibold ${autoscoreEnabled ? 'bg-blue-600 text-white' : 'bg-gray-200 text-gray-700 hover:bg-gray-300'}`}
                      onClick={() => setAutoscoreEnabled((v) => !v)}
                    >
                      Autoscore {autoscoreEnabled ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      className="px-3 py-1 rounded text-xs font-semibold bg-gray-200 text-gray-700 hover:bg-gray-300 disabled:opacity-50"
                      disabled={boardDisabled}
                      onClick={() => handlePower33BoardShot('M')}
                    >
                      Miss
                    </button>
                    <button type="button" className="px-2 py-1 text-xs rounded bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50" disabled={autoscoreBusy || boardDisabled} onClick={runAssistedDetection}>Rileva ultimo tiro</button>
                    <button type="button" className="px-2 py-1 text-xs rounded bg-fuchsia-600 text-white hover:bg-fuchsia-700 disabled:opacity-50" disabled={autoscoreBusy || boardDisabled} onClick={runYoloDetection}>Rileva YOLO</button>
                    <button type="button" className="px-2 py-1 text-xs rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50" disabled={autoscoreBusy} onClick={captureAutoscoreFrameOnly}>Salva frame test</button>
                    <label className="text-xs inline-flex items-center gap-1"><input type="checkbox" checked={autoscoreTestMode} onChange={(e) => setAutoscoreTestMode(e.target.checked)} /> Test mode</label>
                    <input type="text" value={autoscoreExpectedCode} onChange={(e) => setAutoscoreExpectedCode(e.target.value.toUpperCase())} placeholder="atteso es. T20" className="text-xs border rounded px-2 py-1 w-28" />
                    <input type="text" value={autoscoreTestNote} onChange={(e) => setAutoscoreTestNote(e.target.value)} placeholder="nota" className="text-xs border rounded px-2 py-1 w-32" />
                    <select className="text-xs border rounded px-1 py-1" value={detectorSensitivity} onChange={(e) => setDetectorSensitivity(e.target.value)}>
                      <option value="low">Sensibilità bassa</option>
                      <option value="medium">Sensibilità media</option>
                      <option value="high">Sensibilità alta</option>
                    </select>
                    {autoscoreBusy && <span className="text-xs text-gray-500">rilevamento...</span>}
                    {autoscoreEnabled && <span className="text-xs text-purple-700">detector: {detectorStatus}</span>}
                    {autoscoreEnabled && <span className="text-xs text-gray-600">ratio:{detectorDebug.ratio.toFixed(3)} q:{detectorDebug.quiet} th:{detectorDebug.threshold.toFixed(3)}</span>}
                    {autoscoreLast && <span className="text-xs text-blue-700">ultimo: {autoscoreLast}</span>}
                  </div>
                  {autoscoreEnabled && (
                    <div className="text-xs text-blue-700">
                      Modalità autoscore: detector MVP attivo su video+calibrazione (fallback click sempre disponibile).
                    </div>
                  )}
                </div>
                <div className="space-y-3">
                  {power33State.turnStates.map((state, entryIndex) => {
                    const rowScore = state.applied;
                    return (
                      <div key={state.entry.turn} className={`border rounded-lg p-3 ${state.bust ? 'border-red-400 bg-red-50' : ''}`}>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="font-semibold text-gray-800">Turno {state.entry.turn}</div>
                          <div className="text-xs text-gray-500">
                            Punti turno: <strong>{rowScore}</strong>
                            {state.bust && <span className="ml-2 text-red-600 font-semibold">BUST</span>}
                          </div>
                        </div>
                        <div className="flex items-center gap-3 mt-2">
                          <div className="flex items-center gap-2">
                            {state.normalizedShots.map((shot, shotIndex) => {
                              const value = state.shotValues ? state.shotValues[shotIndex] : null;
                              const label = formatPower33ShotLabel(shot);
                              const colorClass = value === null
                                ? 'bg-gray-200 text-gray-500'
                                : value > 0
                                  ? 'bg-green-600 text-white'
                                  : 'bg-red-500 text-white';
                              return (
                                <span key={shotIndex} className={`px-2 py-1 rounded text-xs font-semibold ${colorClass}`}>
                                  {label || '-'}
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        }

        if (section.type === 'score') {
          const expectedDarts = (Number(section.visits) || 1) * 3;
          const canUseMark = (allowedMarks, markValue) => (
            !Array.isArray(allowedMarks) || allowedMarks.length === 0 || allowedMarks.includes(markValue)
          );
          return (
            <div key={section.id} className="bg-white rounded shadow p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-lg font-semibold">{section.title}</h2>
                  <p className="text-sm text-gray-500">Inserisci i conteggi su {expectedDarts} frecce.</p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="text-xs text-gray-500 uppercase border-b">
                    <tr>
                      <th className="py-2 pr-4 text-left">Target</th>
                      <th className="py-2 pr-4 text-left">Miss</th>
                      <th className="py-2 pr-4 text-left">Singoli</th>
                      <th className="py-2 pr-4 text-left">Doppi</th>
                      <th className="py-2 pr-4 text-left">Tripli</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dataEntries.map((entry, entryIndex) => (
                      <tr key={entry.target} className="border-b last:border-b-0">
                        <td className="py-2 pr-4 font-semibold text-gray-800">{entry.label || entry.target}</td>
                        {[
                          { field: 'misses', mark: 0 },
                          { field: 'singles', mark: 1 },
                          { field: 'doubles', mark: 2 },
                          { field: 'triples', mark: 3 }
                        ].map((item) => {
                          const disabled = !canUseMark(entry.allowedMarks, item.mark);
                          return (
                            <td key={item.field} className="py-2 pr-4">
                              <input
                                type="number"
                                min={0}
                                value={entry[item.field]}
                                onChange={(e) => updateEntryField(section.id, entryIndex, item.field, e.target.value)}
                                className={`w-24 border rounded px-2 py-1 ${disabled ? 'bg-gray-100 text-gray-400' : ''}`}
                                placeholder="0"
                                disabled={disabled}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        }

        if (section.type === 'target-volume') {
          const entry = dataEntries[0] || {};
          const canUseMark = (allowedMarks, markValue) => (
            !Array.isArray(allowedMarks) || allowedMarks.length === 0 || allowedMarks.includes(markValue)
          );
          return (
            <div key={section.id} className="bg-white rounded shadow p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-lg font-semibold">{section.title}</h2>
                  <p className="text-sm text-gray-500">Inserisci i conteggi su {section.darts} frecce.</p>
                </div>
              </div>
              <div className="grid md:grid-cols-4 gap-3 text-sm">
                <div>
                  <label htmlFor="trainingsessiondetail-f1" className="block text-xs text-gray-500 uppercase mb-1">Miss</label>
                  <input id="trainingsessiondetail-f1"
                    type="number"
                    min={0}
                    value={entry.misses}
                    onChange={(e) => updateEntryField(section.id, 0, 'misses', e.target.value)}
                    className={`w-full border rounded px-2 py-1 ${
                      canUseMark(entry.allowedMarks, 0) ? '' : 'bg-gray-100 text-gray-400'
                    }`}
                    placeholder="0"
                    disabled={!canUseMark(entry.allowedMarks, 0)}
                  />
                </div>
                <div>
                  <label htmlFor="trainingsessiondetail-f2" className="block text-xs text-gray-500 uppercase mb-1">Singoli</label>
                  <input id="trainingsessiondetail-f2"
                    type="number"
                    min={0}
                    value={entry.singles}
                    onChange={(e) => updateEntryField(section.id, 0, 'singles', e.target.value)}
                    className={`w-full border rounded px-2 py-1 ${
                      canUseMark(entry.allowedMarks, 1) ? '' : 'bg-gray-100 text-gray-400'
                    }`}
                    placeholder="0"
                    disabled={!canUseMark(entry.allowedMarks, 1)}
                  />
                </div>
                <div>
                  <label htmlFor="trainingsessiondetail-f3" className="block text-xs text-gray-500 uppercase mb-1">Doppi</label>
                  <input id="trainingsessiondetail-f3"
                    type="number"
                    min={0}
                    value={entry.doubles}
                    onChange={(e) => updateEntryField(section.id, 0, 'doubles', e.target.value)}
                    className={`w-full border rounded px-2 py-1 ${
                      canUseMark(entry.allowedMarks, 2) ? '' : 'bg-gray-100 text-gray-400'
                    }`}
                    placeholder="0"
                    disabled={!canUseMark(entry.allowedMarks, 2)}
                  />
                </div>
                <div>
                  <label htmlFor="trainingsessiondetail-f4" className="block text-xs text-gray-500 uppercase mb-1">Tripli</label>
                  <input id="trainingsessiondetail-f4"
                    type="number"
                    min={0}
                    value={entry.triples}
                    onChange={(e) => updateEntryField(section.id, 0, 'triples', e.target.value)}
                    className={`w-full border rounded px-2 py-1 ${
                      canUseMark(entry.allowedMarks, 3) ? '' : 'bg-gray-100 text-gray-400'
                    }`}
                    placeholder="0"
                    disabled={!canUseMark(entry.allowedMarks, 3)}
                  />
                </div>
              </div>
            </div>
          );
        }

        if (section.type === 'checkout') {
          return (
            <div key={section.id} className="bg-white rounded shadow p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-lg font-semibold">{section.title}</h2>
                  <p className="text-sm text-gray-500">
                    Max frecce: {section.maxDarts} • Tentativi previsti: {section.attempts}
                  </p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="text-xs text-gray-500 uppercase border-b">
                    <tr>
                      <th className="py-2 pr-4 text-left">Target</th>
                      <th className="py-2 pr-4 text-left">Tentativi</th>
                      <th className="py-2 pr-4 text-left">Riuscite</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dataEntries.map((entry, entryIndex) => (
                      <tr key={entry.target} className="border-b last:border-b-0">
                        <td className="py-2 pr-4 font-semibold text-gray-800">{entry.target}</td>
                        <td className="py-2 pr-4">
                          <input
                            type="number"
                            min={0}
                            value={entry.attempts}
                            onChange={(e) => updateEntryField(section.id, entryIndex, 'attempts', e.target.value)}
                            className="w-24 border rounded px-2 py-1"
                            placeholder="0"
                          />
                        </td>
                        <td className="py-2 pr-4">
                          <input
                            type="number"
                            min={0}
                            value={entry.successCount}
                            onChange={(e) => updateEntryField(section.id, entryIndex, 'successCount', e.target.value)}
                            className="w-24 border rounded px-2 py-1"
                            placeholder="0"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        }

        return (
          <div key={section.id} className="bg-white rounded shadow p-6">
            <h2 className="text-lg font-semibold mb-2">{section.title}</h2>
            <p className="text-sm text-gray-500">Sezione in arrivo: da implementare.</p>
          </div>
        );
      })}
    </div>
  );
}

export default TrainingSessionDetail;
