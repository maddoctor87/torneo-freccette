import { fetchWithAuth } from '../utils/fetchWithAuth';
import { API_BASE_URL } from '../config/apiConfig';
import React, { useEffect, useRef, useState } from 'react';

const API_BASE = API_BASE_URL.endsWith('/api') ? API_BASE_URL : `${API_BASE_URL}/api`;
const BOARD_ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
const BOARD_IMAGE_URL = `${import.meta.env.BASE_URL}dartboard-virtual.jpg`;
const ARUCO_BASE_URL = `${import.meta.env.BASE_URL}aruco`;
const AUTO_GEOM_FROM_N13 = {
  centerX: 0.4938,
  centerY: 0.5220,
  angleOffsetDeg: 101.46,
  angleScale: 1,
};
const CORRECTION_DETAILS = [
  'borderline',
  'vicino filo',
  'occluso da altro dardo',
  'luce bassa',
  'riflesso',
  'motion blur',
  'angolo camera'
];

const SEG_CLASS_OPTIONS = [
  // IDs storici già presenti nel dataset
  { id: 0, name: 'N13' },
  { id: 1, name: 'N15' },
  { id: 2, name: 'N16' },
  { id: 3, name: 'N18' },
  { id: 4, name: 'N4' },
  { id: 5, name: 'BOARD' },
  { id: 6, name: 'BULL_RING' },
  { id: 7, name: 'DBULL' },
  { id: 8, name: 'N8' },
  { id: 9, name: 'N14' },
  { id: 10, name: 'SINGLE_INNER' },
  { id: 11, name: 'SINGLE_OUTER' },
  { id: 12, name: 'N7' },
  { id: 13, name: 'N10' },
  { id: 14, name: 'TD_RING' },
  { id: 15, name: 'N2' },
  // Nuovi numeri mancanti (review completa N1..N20)
  { id: 16, name: 'N1' },
  { id: 17, name: 'N3' },
  { id: 18, name: 'N5' },
  { id: 19, name: 'N6' },
  { id: 20, name: 'N9' },
  { id: 21, name: 'N11' },
  { id: 22, name: 'N12' },
  { id: 23, name: 'N17' },
  { id: 24, name: 'N19' },
  { id: 25, name: 'N20' },
];
const SEG_CLASS_MAP = Object.fromEntries(SEG_CLASS_OPTIONS.map((c) => [c.id, c.name]));

const parseSegPolygons = (labelText = '') => {
  const lines = String(labelText).split('\n').map((l) => l.trim()).filter(Boolean);
  const polys = [];
  for (const ln of lines) {
    const p = ln.split(/\s+/);
    if (p.length < 7) continue;
    const cls = Number(p[0]);
    const pts = [];
    for (let i = 1; i + 1 < p.length; i += 2) {
      const x = Number(p[i]);
      const y = Number(p[i + 1]);
      if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y]);
    }
    if (pts.length >= 3) polys.push({ cls, pts });
  }
  return polys;
};

const segPolygonsToText = (polys = []) => polys.map((poly) => {
  const coords = poly.pts.flatMap(([x, y]) => [x, y]).map((v) => Number(v).toFixed(6));
  return `${Number(poly.cls)} ${coords.join(' ')}`;
}).join('\n');

const isValidCorrectionNote = (note, predictedCode, expectedCode) => {
  const clean = (note || '').trim().toUpperCase();
  const pred = (predictedCode || '').trim().toUpperCase();
  const exp = (expectedCode || '').trim().toUpperCase();
  const m = clean.match(/^PRED\s+([A-Z0-9]+)\s+ATTESO\s+([A-Z0-9]+)(\s*-\s*.*)?$/);
  if (!m) return false;
  return m[1] === pred && m[2] === exp;
};

const withAutoGeomFromN13 = (rings = {}) => ({
  ...rings,
  centerX: AUTO_GEOM_FROM_N13.centerX,
  centerY: AUTO_GEOM_FROM_N13.centerY,
  angleOffsetDeg: AUTO_GEOM_FROM_N13.angleOffsetDeg,
  angleScale: AUTO_GEOM_FROM_N13.angleScale,
});

const normalizeRings = (rings = {}, clickAssist = false) => {
  const center = Number(rings.center ?? 0.5);
  const centerX = Number(rings.centerX ?? center);
  const centerY = Number(rings.centerY ?? center);
  let rDoubleOuter = Number(rings.rDoubleOuter ?? 0.377);
  let rDoubleInner = Number(rings.rDoubleInner ?? 0.337);
  let rTripleOuter = Number(rings.rTripleOuter ?? 0.263);
  let rTripleInner = Number(rings.rTripleInner ?? 0.223);
  let baseSBull = Number(rings.rSBull ?? 0.057);
  let baseDBull = Number(rings.rDBull ?? 0.026);

  if (rDoubleInner > rDoubleOuter) [rDoubleInner, rDoubleOuter] = [rDoubleOuter, rDoubleInner];
  if (rTripleInner > rTripleOuter) [rTripleInner, rTripleOuter] = [rTripleOuter, rTripleInner];
  rTripleOuter = Math.min(rTripleOuter, rDoubleInner - 0.005);
  rTripleInner = Math.min(rTripleInner, rTripleOuter - 0.005);
  baseSBull = Math.min(baseSBull, rTripleInner - 0.005);
  baseDBull = Math.min(baseDBull, baseSBull - 0.003);
  const rSBull = clickAssist ? Math.min(baseSBull + 0.008, rTripleInner - 0.01) : baseSBull;
  const rDBull = clickAssist ? Math.min(baseDBull + 0.004, rSBull - 0.006) : baseDBull;
  const angleOffsetDeg = Number(rings.angleOffsetDeg ?? 0);
  const angleScale = Number(rings.angleScale ?? 1);

  return { centerX, centerY, rDoubleOuter, rDoubleInner, rTripleOuter, rTripleInner, rSBull, rDBull, angleOffsetDeg, angleScale };
};

const boardCodeFromPoint = (x, y, options = {}) => {
  const n = normalizeRings(options.rings || {}, !!options.clickAssist);
  const { centerX, centerY, rDoubleOuter, rDoubleInner, rTripleOuter, rTripleInner, rSBull, rDBull, angleOffsetDeg, angleScale } = n;
  const dx = x - centerX;
  const dy = y - centerY;
  const r = Math.sqrt(dx * dx + dy * dy);
  if (r > rDoubleOuter) return 'M';
  if (r <= rDBull) return 'DB';
  if (r <= rSBull) return 'SB';
  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const fromTop = ((((angleDeg + 90) * angleScale) + angleOffsetDeg) % 360 + 360) % 360;
  const seg = 360 / BOARD_ORDER.length;
  const idx = Math.floor((fromTop + seg / 2) / seg) % BOARD_ORDER.length;
  const num = BOARD_ORDER[idx];
  if (r >= rDoubleInner) return `D${num}`;
  if (r >= rTripleOuter) return `S${num}O`;
  if (r >= rTripleInner) return `T${num}`;
  return `S${num}I`;
};

function AdminDashboard({ user }) {
  const [users, setUsers] = useState([]);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState('');
  const [seasons, setSeasons] = useState([]);
  const [seasonError, setSeasonError] = useState('');
  const [seasonModalOpen, setSeasonModalOpen] = useState(false);
  const [seasonNameInput, setSeasonNameInput] = useState('');
  const [seasonStartDateInput, setSeasonStartDateInput] = useState('');
  const [seasonDurationInput, setSeasonDurationInput] = useState('');
  const [labError, setLabError] = useState('');
  const [labInfo, setLabInfo] = useState('');
  const [labExpected, setLabExpected] = useState('');
  const [labNote, setLabNote] = useState('');
  const [labDetail, setLabDetail] = useState('borderline');
  const [labBorderline, setLabBorderline] = useState(false);
  const [labBusy, setLabBusy] = useState(false);
  const [labDetection, setLabDetection] = useState(null);
  const [labArucoPreview, setLabArucoPreview] = useState('');
  const [labArucoInfo, setLabArucoInfo] = useState('');
  const [labYoloDebugPreview, setLabYoloDebugPreview] = useState('');
  const [labLiveDebug, setLabLiveDebug] = useState(false);
  const [labLiveMeta, setLabLiveMeta] = useState('');
  const [labVideoReady, setLabVideoReady] = useState(false);
  // autosave removed: manual labeling only
  const [labCorrectionMode, setLabCorrectionMode] = useState(false);
  const [labLastFrame, setLabLastFrame] = useState('');
  const [labTurnShots, setLabTurnShots] = useState([]);
  const [labPendingTurnReset, setLabPendingTurnReset] = useState(false);
  const [labHover, setLabHover] = useState(null);
  const [labStats, setLabStats] = useState({ validFrames: 0, totalFrames: 0 });
  const [labShowCalibration, setLabShowCalibration] = useState(false);
  const [labGeomProbe, setLabGeomProbe] = useState(null);
  const [reviewDate, setReviewDate] = useState(new Date().toISOString().slice(0, 10));
  const [reviewItems, setReviewItems] = useState([]);
  const [reviewIndex, setReviewIndex] = useState(0);
  const [reviewEditExpected, setReviewEditExpected] = useState('');
  const [reviewEditNote, setReviewEditNote] = useState('');

  const [segSplit, setSegSplit] = useState('train');
  const [segItems, setSegItems] = useState([]);
  const [segIndex, setSegIndex] = useState(0);
  const [segLabelText, setSegLabelText] = useState('');
  const [segHasImage, setSegHasImage] = useState(false);
  const [segImageUrl, setSegImageUrl] = useState('');
  const [segPolys, setSegPolys] = useState([]);
  const [segSelectedPoly, setSegSelectedPoly] = useState(0);
  const [segShowRaw, setSegShowRaw] = useState(false);
  const [segSaving, setSegSaving] = useState(false);
  const [segClassFilter, setSegClassFilter] = useState('ALL');
  const [segOriginalLabelText, setSegOriginalLabelText] = useState('');
  const [segEditedItems, setSegEditedItems] = useState({});
  const [segEditedTodayIds, setSegEditedTodayIds] = useState({});
  const segListRef = useRef(null);
  const [labRings, setLabRings] = useState(() => {
    try {
      const raw = localStorage.getItem('yoloLabRingsV1');
      return raw ? JSON.parse(raw) : { centerX: 0.5, centerY: 0.5, angleOffsetDeg: 0, angleScale: 1, rDoubleOuter: 0.377, rDoubleInner: 0.337, rTripleOuter: 0.263, rTripleInner: 0.223, rSBull: 0.057, rDBull: 0.026 };
    } catch {
      return { centerX: 0.5, centerY: 0.5, angleOffsetDeg: 0, angleScale: 1, rDoubleOuter: 0.377, rDoubleInner: 0.337, rTripleOuter: 0.263, rTripleInner: 0.223, rSBull: 0.057, rDBull: 0.026 };
    }
  });
  const labVideoRef = useRef(null);
  const labLiveIntervalRef = useRef(null);
  const labLiveInFlightRef = useRef(false);

  const fetchLabStats = async () => {
    try {
      const res = await fetchWithAuth(`${API_BASE}/admin/autoscore/stats`);
      const data = await res.json();
      if (res.ok) {
        setLabStats({ validFrames: data.validFrames || 0, totalFrames: data.totalFrames || 0 });
      }
    } catch {
      // silent
    }
  };

  useEffect(() => {
    // Recupera la lista degli utenti
    const fetchUsers = async () => {
      try {
        const response = await fetchWithAuth(`${API_BASE}/admin/users`, {
          headers: {
            Authorization: `Bearer ${localStorage.getItem('token')}`,
          },
        });
        if (!response.ok) {
          throw new Error('Errore durante il recupero degli utenti.');
        }
        const contentType = response.headers.get('content-type');
        if (!contentType || !contentType.includes('application/json')) {
          throw new Error('Risposta non valida dal server (non JSON).');
        }
        const data = await response.json();
        setUsers(data);
      } catch (err) {
        setError(err.message);
      }
    };

    fetchUsers();
    // Recupera le seasons del rating
    const fetchSeasons = async () => {
      try {
        const res = await fetchWithAuth(`${API_BASE}/admin/rating-seasons`);
        if (!res.ok) {
          throw new Error('Errore durante il recupero delle seasons rating.');
        }
        const data = await res.json();
        setSeasons(Array.isArray(data) ? data : []);
      } catch (err) {
        setSeasonError(err.message);
      }
    };

    fetchSeasons();
    fetchLabStats();
  }, []);

  useEffect(() => {
    localStorage.setItem('yoloLabRingsV1', JSON.stringify(labRings));
  }, [labRings]);

  useEffect(() => () => {
    if (labLiveIntervalRef.current) clearInterval(labLiveIntervalRef.current);
  }, []);

  const handleRoleChange = async (id, newRole) => {
    try {
      const response = await fetchWithAuth(`${API_BASE}/admin/users/${id}/role`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('token')}`,
        },
        body: JSON.stringify({ role: newRole }),
      });

      if (!response.ok) {
        throw new Error('Errore durante l\'aggiornamento del ruolo.');
      }

      setSuccessMessage('Ruolo aggiornato con successo.');
      setError('');
      setUsers((prevUsers) =>
        prevUsers.map((user) =>
          user.id === id ? { ...user, role: newRole } : user
        )
      );
    } catch (err) {
      setError(err.message);
      setSuccessMessage('');
    }
  };

  const handleCleanDatabase = async () => {
    setInfoMsg('');
    setErrorMsg('');
    if (!window.confirm('Sei sicuro di voler cancellare tutti i dati (eccetto utenti)?')) return;
    try {
      const res = await fetchWithAuth(`${API_BASE}/admin/clean-database`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore');
      setInfoMsg(data.message);
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleDeleteUser = async (id) => {
    if (!window.confirm('Eliminare questo utente?')) return;
    try {
      const res = await fetchWithAuth(`${API_BASE}/admin/users/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore eliminazione utente.');
      setUsers(prev => prev.filter(u => u.id !== id));
      setSuccessMessage(data.message || 'Utente eliminato.');
    } catch (err) {
      setError(err.message);
    }
  };

  const handleCheckHealth = async () => {
    setHealthError('');
    setHealth(null);
    try {
      const res = await fetchWithAuth(`${API_BASE}/admin/health`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Errore health check');
      }
      setHealth(data);
    } catch (err) {
      setHealthError(err.message);
    }
  };

  const currentSeason = seasons.find((s) => s.status === 'active');

  const handleStartSeasonConfirm = async () => {
    setSeasonError('');
    const trimmedName = seasonNameInput.trim();
    const trimmedStartDate = seasonStartDateInput.trim();
    const trimmedDuration = seasonDurationInput.trim();
    try {
      const res = await fetchWithAuth(`${API_BASE}/admin/rating-seasons/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          name: trimmedName || undefined,
          startDate: trimmedStartDate || undefined,
          durationMonths: trimmedDuration || undefined
        })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Errore avvio season rating.');
      }
      setSeasons((prev) => [data, ...prev]);
      setInfoMsg(`Season "${data.name}" avviata.`);
      setSeasonModalOpen(false);
      setSeasonNameInput('');
      setSeasonStartDateInput('');
      setSeasonDurationInput('');
    } catch (err) {
      setSeasonError(err.message);
    }
  };

  const handleStopSeason = async () => {
    setSeasonError('');
    if (!currentSeason) {
      setSeasonError('Nessuna season attiva da chiudere.');
      return;
    }
    if (!window.confirm('Chiudere la season rating attiva?')) return;
    try {
      const res = await fetchWithAuth(`${API_BASE}/admin/rating-seasons/stop`, {
        method: 'POST'
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Errore chiusura season rating.');
      }
      setSeasons((prev) =>
        prev.map((s) => (s.id === data.id ? { ...s, status: data.status, ended_at: data.ended_at } : s))
      );
      setInfoMsg(`Season "${data.name}" chiusa.`);
    } catch (err) {
      setSeasonError(err.message);
    }
  };

  const handleResetRatings = async () => {
    setSeasonError('');
    if (!window.confirm('ATTENZIONE: azzera il rating per tutti i giocatori. Continuare?')) return;
    try {
      const res = await fetchWithAuth(`${API_BASE}/admin/rating-seasons/reset-ratings`, {
        method: 'POST'
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Errore reset rating.');
      }
      setInfoMsg(data.message || 'Rating resettato.');
    } catch (err) {
      setSeasonError(err.message);
    }
  };

  const handleLabStartCamera = async () => {
    setLabError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if (labVideoRef.current) {
        labVideoRef.current.srcObject = stream;
      }
    } catch (err) {
      setLabError(`Camera non disponibile: ${err.message}`);
    }
  };

  const captureLabFrame = () => {
    const video = labVideoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.9);
  };

  const buildYoloDebugPreview = (imageBase64, detectData) => {
    if (!imageBase64) return;
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      if (detectData?.found) {
        const px = Number(detectData.x) * canvas.width;
        const py = Number(detectData.y) * canvas.height;
        ctx.strokeStyle = '#ff00aa';
        ctx.lineWidth = Math.max(2, Math.round(canvas.width / 400));
        ctx.beginPath();
        ctx.arc(px, py, Math.max(8, canvas.width / 40), 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#ff00aa';
        ctx.fillRect(px - 2, py - 2, 4, 4);
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillRect(8, 8, 270, 30);
        ctx.fillStyle = '#fff';
        ctx.font = '16px sans-serif';
        ctx.fillText(`YOLO x:${Number(detectData.x).toFixed(3)} y:${Number(detectData.y).toFixed(3)}`, 14, 29);
      }
      setLabYoloDebugPreview(canvas.toDataURL('image/jpeg', 0.9));
    };
    img.src = imageBase64;
  };

  const handleLabSaveFrame = async (imageBase64, predictedCode = null, confidence = null, noteOverride = null, expectedOverride = null, dartsInFrameOverride = null) => {
    const note = [noteOverride ?? labNote?.trim(), labBorderline ? '[borderline]' : ''].filter(Boolean).join(' ');
    const res = await fetchWithAuth(`${API_BASE}/training/autoscore/capture-frame`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64,
        expectedCode: expectedOverride ?? (labExpected.trim() || null),
        predictedCode,
        confidence,
        note: note || null,
        dartsInFrame: Number.isFinite(Number(dartsInFrameOverride)) ? Number(dartsInFrameOverride) : Math.max(1, Math.min(3, labTurnShots.length || 1))
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Errore salvataggio frame');
    fetchLabStats();
    return data;
  };

  const resetLabTurn = () => {
    setLabTurnShots([]);
    setLabPendingTurnReset(false);
    setLabDetection(null);
    setLabExpected('');
    setLabNote('');
    setLabDetail('borderline');
    setLabBorderline(false);
    setLabCorrectionMode(false);
  };

  const handleLabArucoPreview = async () => {
    setLabError('');
    setLabArucoInfo('');
    try {
      const imageBase64 = captureLabFrame();
      if (!imageBase64) throw new Error('Frame non disponibile. Avvia camera.');
      const res = await fetchWithAuth(`${API_BASE}/training/autoscore/aruco-preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64 })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Errore preview ArUco');
      if (data?.previewBase64) {
        setLabArucoPreview(data.previewBase64.startsWith('data:') ? data.previewBase64 : `data:image/jpeg;base64,${data.previewBase64}`);
        setLabArucoInfo(`marker: ${data.markerCount ?? 0}`);
      } else {
        setLabArucoPreview('');
        setLabArucoInfo('Marker non trovati');
      }
    } catch (err) {
      setLabError(err.message || 'Errore ArUco');
    }
  };

  const handleLiveTick = async () => {
    if (labLiveInFlightRef.current) return;
    const imageBase64 = captureLabFrame();
    if (!imageBase64) return;
    labLiveInFlightRef.current = true;
    try {
      const res = await fetchWithAuth(`${API_BASE}/training/autoscore/yolo-detect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64 })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return;
      buildYoloDebugPreview(imageBase64, data);
      if (data?.found) {
        const x = Number(data.x);
        const y = Number(data.y);
        const code = boardCodeFromPoint(x, y, { rings: labRings });
        const codeAuto = boardCodeFromPoint(x, y, { rings: withAutoGeomFromN13(labRings) });
        setLabGeomProbe({ x, y, current: code, auto: codeAuto });
        setLabLiveMeta(`${code} • auto ${codeAuto} • conf ${Number(data.confidence || 0).toFixed(3)} • ${data.provider || '-'}`);
      } else {
        setLabLiveMeta('no-detect');
      }
    } finally {
      labLiveInFlightRef.current = false;
    }
  };

  const toggleLiveDebug = () => {
    const next = !labLiveDebug;
    setLabLiveDebug(next);
    if (!next) {
      if (labLiveIntervalRef.current) clearInterval(labLiveIntervalRef.current);
      labLiveIntervalRef.current = null;
      return;
    }
    handleLiveTick();
    labLiveIntervalRef.current = setInterval(handleLiveTick, 700);
  };

  const handleLabDetect = async () => {
    setLabBusy(true);
    setLabError('');
    setLabInfo('');
    try {
      const imageBase64 = captureLabFrame();
      if (!imageBase64) throw new Error('Frame non disponibile. Avvia camera.');
      setLabLastFrame(imageBase64);
      setLabCorrectionMode(false);
      const detectRes = await fetchWithAuth(`${API_BASE}/training/autoscore/yolo-detect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64 })
      });
      const detectData = await detectRes.json().catch(() => ({}));
      if (!detectRes.ok) throw new Error(detectData?.error || 'Errore detect');
      buildYoloDebugPreview(imageBase64, detectData);
      if (!detectData?.found) {
        setLabDetection(null);
        setLabInfo('Nessuna detection.');
        return;
      }
      const x = Number(detectData.x);
      const y = Number(detectData.y);
      const predictedCode = boardCodeFromPoint(x, y, { rings: labRings });
      const predictedCodeAuto = boardCodeFromPoint(x, y, { rings: withAutoGeomFromN13(labRings) });
      setLabGeomProbe({ x, y, current: predictedCode, auto: predictedCodeAuto });
      setLabDetection({
        ...detectData,
        predictedCode,
        predictedCodeAuto,
      });

      let nextCount = 0;
      setLabTurnShots((prev) => {
        const next = [...prev, predictedCode].slice(0, 3);
        nextCount = next.length;
        return next;
      });

      const arucoTag = detectData?.aruco?.used ? ` • ArUco ${detectData?.aruco?.markerCount || 0}` : '';
      if (nextCount >= 3) {
        setLabPendingTurnReset(true);
        setLabInfo(`3° dardo: ${predictedCode}${arucoTag}. Conferma o correggi, poi reset turno.`);
      } else {
        setLabInfo(`Dardo ${nextCount}/3: ${predictedCode}${arucoTag}`);
      }
    } catch (err) {
      setLabError(err.message || 'Errore laboratorio YOLO');
    } finally {
      setLabBusy(false);
    }
  };

  const handleBoardPointer = (evt) => {
    const rect = evt.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (evt.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (evt.clientY - rect.top) / rect.height));
    const code = boardCodeFromPoint(x, y, { clickAssist: true, rings: labRings });
    return { x, y, code };
  };

  const handleBoardClick = (evt) => {
    const p = handleBoardPointer(evt);
    setLabExpected(p.code);
  };

  const handleBoardMouseMove = (evt) => {
    setLabHover(handleBoardPointer(evt));
  };

  const handleBoardMouseLeave = () => setLabHover(null);

  const applyAutoGeometryFromN13 = () => {
    setLabRings((r) => ({
      ...r,
      centerX: AUTO_GEOM_FROM_N13.centerX,
      centerY: AUTO_GEOM_FROM_N13.centerY,
      angleOffsetDeg: AUTO_GEOM_FROM_N13.angleOffsetDeg,
      angleScale: AUTO_GEOM_FROM_N13.angleScale,
    }));
    setLabInfo('Geometria adattata da N13 (frame 24/02): center+angolo aggiornati');
  };

  const handleLabSaveCorrection = async () => {
    if (!labLastFrame) return setLabError('Nessun frame da correggere. Fai prima Rileva YOLO.');
    if (!labExpected.trim()) return setLabError('Inserisci Atteso prima di salvare la correzione.');

    const expected = labExpected.trim().toUpperCase();
    const predicted = (labDetection?.predictedCode || '').toUpperCase();
    const detail = (labDetail || 'borderline').trim();
    const generatedNote = `pred ${predicted} atteso ${expected} - ${detail}`;
    const shouldReset = labPendingTurnReset || labTurnShots.length >= 3;

    if (!isValidCorrectionNote(generatedNote, predicted, expected)) {
      return setLabError('Errore interno composizione nota.');
    }

    setLabNote(generatedNote);
    setLabBusy(true);
    setLabError('');
    try {
      await handleLabSaveFrame(labLastFrame, labDetection?.predictedCode || null, Number(labDetection?.confidence || 0), generatedNote, expected);
      setLabInfo(shouldReset ? 'Correzione salvata. Turno resettato.' : 'Correzione salvata.');
      setLabCorrectionMode(false);
      if (shouldReset) resetLabTurn();
    } catch (err) {
      setLabError(err.message || 'Errore salvataggio correzione');
    } finally {
      setLabBusy(false);
    }
  };

  const handleLabSaveCorrect = async () => {
    if (!labLastFrame || !labDetection?.predictedCode) return setLabError('Fai prima Rileva YOLO.');
    const predicted = (labDetection.predictedCode || '').toUpperCase();
    const note = `pred ${predicted} atteso ${predicted} - rilevamento corretto`;
    const shouldReset = labPendingTurnReset || labTurnShots.length >= 3;
    setLabBusy(true);
    setLabError('');
    try {
      await handleLabSaveFrame(labLastFrame, labDetection.predictedCode, Number(labDetection?.confidence || 0), note, predicted);
      setLabExpected(predicted);
      setLabInfo(shouldReset ? 'Rilevamento corretto salvato. Turno resettato.' : 'Rilevamento corretto salvato.');
      if (shouldReset) resetLabTurn();
    } catch (err) {
      setLabError(err.message || 'Errore salvataggio rilevamento corretto');
    } finally {
      setLabBusy(false);
    }
  };

  const loadReviewItems = async () => {
    try {
      const res = await fetchWithAuth(`${API_BASE}/admin/autoscore/review-list?date=${encodeURIComponent(reviewDate)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore caricamento review');
      const items = Array.isArray(data.items) ? data.items : [];
      setReviewItems(items);
      setReviewIndex(0);
      if (items[0]) {
        setReviewEditExpected((items[0].expectedCode || '').toUpperCase());
        setReviewEditNote(items[0].note || '');
      }
    } catch (e) {
      setLabError(e.message || 'Errore review');
    }
  };

  const currentReview = reviewItems[reviewIndex] || null;

  const selectReview = (idx) => {
    const n = Math.max(0, Math.min(reviewItems.length - 1, idx));
    setReviewIndex(n);
    const item = reviewItems[n];
    if (item) {
      setReviewEditExpected((item.expectedCode || '').toUpperCase());
      setReviewEditNote(item.note || '');
    }
  };

  const saveReviewItem = async () => {
    if (!currentReview) return;
    try {
      const res = await fetchWithAuth(`${API_BASE}/admin/autoscore/review-item/${reviewDate}/${currentReview.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedCode: reviewEditExpected.trim().toUpperCase(), note: reviewEditNote })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore salvataggio review');
      setLabInfo('Review salvata');
      await loadReviewItems();
    } catch (e) {
      setLabError(e.message || 'Errore salvataggio review');
    }
  };

  const loadSegImageUrl = async (split, id) => {
    try {
      const res = await fetchWithAuth(`${API_BASE}/admin/seg-review/image/${split}/${encodeURIComponent(id)}`);
      if (!res.ok) throw new Error('Immagine non disponibile');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      setSegImageUrl((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return url;
      });
    } catch {
      setSegImageUrl('');
    }
  };

  const loadSegList = async () => {
    try {
      const res = await fetchWithAuth(`${API_BASE}/admin/seg-review/list?split=${encodeURIComponent(segSplit)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore caricamento segmentation list');
      const items = Array.isArray(data.items) ? data.items : [];
      setSegItems(items);
      setSegIndex(0);
      setSegEditedItems({});
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const meta = Array.isArray(data.itemMeta) ? data.itemMeta : [];
      const editedMap = {};
      for (const m of meta) {
        if (Number(m?.modifiedAt || 0) >= todayStart.getTime() && m?.id) editedMap[m.id] = true;
      }
      setSegEditedTodayIds(editedMap);
      if (items[0]) {
        const itemRes = await fetchWithAuth(`${API_BASE}/admin/seg-review/item/${segSplit}/${encodeURIComponent(items[0])}`);
        const itemData = await itemRes.json();
        if (itemRes.ok) {
          const loadedLabelText = itemData.labelText || '';
          setSegLabelText(loadedLabelText);
          setSegOriginalLabelText(loadedLabelText);
          const parsed = parseSegPolygons(loadedLabelText);
          setSegPolys(parsed);
          setSegSelectedPoly(0);
          setSegHasImage(!!itemData.hasImage);
          await loadSegImageUrl(segSplit, items[0]);
        }
      }
    } catch (e) {
      setLabError(e.message || 'Errore segmentation review');
    }
  };

  const loadSegItemAt = async (idx) => {
    const n = Math.max(0, Math.min(segItems.length - 1, idx));
    setSegIndex(n);
    const id = segItems[n];
    if (!id) return;
    try {
      const res = await fetchWithAuth(`${API_BASE}/admin/seg-review/item/${segSplit}/${encodeURIComponent(id)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore caricamento item');
      const loadedLabelText = data.labelText || '';
      setSegLabelText(loadedLabelText);
      setSegOriginalLabelText(loadedLabelText);
      const parsed = parseSegPolygons(loadedLabelText);
      setSegPolys(parsed);
      setSegSelectedPoly(0);
      setSegHasImage(!!data.hasImage);
      await loadSegImageUrl(segSplit, id);
    } catch (e) {
      setLabError(e.message || 'Errore segmentation item');
    }
  };

  const saveSegItem = async () => {
    const id = segItems[segIndex];
    if (!id) return;
    try {
      setSegSaving(true);
      const labelTextOut = segPolygonsToText(segPolys);
      const res = await fetchWithAuth(`${API_BASE}/admin/seg-review/item/${segSplit}/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ labelText: labelTextOut })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore salvataggio label');
      setSegLabelText(labelTextOut);
      setSegOriginalLabelText(labelTextOut);
      setSegEditedItems((prev) => ({ ...prev, [id]: true }));
      setSegEditedTodayIds((prev) => ({ ...prev, [id]: true }));
      const ts = new Date().toLocaleTimeString();

      const hasNext = segIndex < (segItems.length - 1);
      setLabInfo(hasNext
        ? `Salvato: ${id}.txt (${segSplit}) alle ${ts} • passo al prossimo`
        : `Salvato: ${id}.txt (${segSplit}) alle ${ts} • ultimo item`);

      if (hasNext) {
        await loadSegItemAt(segIndex + 1);
      }
    } catch (e) {
      setLabError(e.message || 'Errore salvataggio segmentation');
    } finally {
      setSegSaving(false);
    }
  };

  const updateSegSelectedClass = (cls) => {
    setSegPolys((prev) => prev.map((p, i) => i === segSelectedPoly ? { ...p, cls: Number(cls) } : p));
  };

  const filteredSegIndices = segPolys
    .map((poly, idx) => ({ poly, idx }))
    .filter(({ poly }) => {
      if (segClassFilter === 'ALL') return true;
      if (segClassFilter === 'NUMERIC') return /^N\d+$/.test(SEG_CLASS_MAP[Number(poly.cls)] || '');
      return Number(poly.cls) === Number(segClassFilter);
    })
    .map(({ idx }) => idx);

  const segEditedCount = Object.keys(segEditedTodayIds).length;
  const segOriginalCount = Math.max(0, segItems.length - segEditedCount);

  useEffect(() => {
    if (!filteredSegIndices.length) return;
    if (!filteredSegIndices.includes(segSelectedPoly)) {
      setSegSelectedPoly(filteredSegIndices[0]);
    }
  }, [segClassFilter, segPolys.length]);

  useEffect(() => {
    const el = segListRef.current?.querySelector?.(`[data-seg-poly-idx="${segSelectedPoly}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [segSelectedPoly, segClassFilter]);

  useEffect(() => {
    const onKey = (e) => {
      const t = e.target;
      const tag = t?.tagName?.toLowerCase?.();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || t?.isContentEditable) return;
      if (!segItems.length || !filteredSegIndices.length) return;

      const curPos = filteredSegIndices.indexOf(segSelectedPoly);
      const pos = curPos >= 0 ? curPos : 0;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const nextPos = Math.min(filteredSegIndices.length - 1, pos + 1);
        setSegSelectedPoly(filteredSegIndices[nextPos]);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prevPos = Math.max(0, pos - 1);
        setSegSelectedPoly(filteredSegIndices[prevPos]);
      }
    };
    window.addEventListener('keydown', onKey, { passive: false });
    return () => window.removeEventListener('keydown', onKey);
  }, [segItems.length, filteredSegIndices, segSelectedPoly]);

  useEffect(() => {
    return () => {
      if (segImageUrl && segImageUrl.startsWith('blob:')) URL.revokeObjectURL(segImageUrl);
    };
  }, [segImageUrl]);

  return (
    <div className="container mx-auto px-4 py-6">
      <h1 className="text-3xl font-bold mb-4">Dashboard Admin</h1>
      <p className="text-lg mb-6">Benvenuto nella dashboard amministrativa.</p>

      {error && <p className="text-red-500">{error}</p>}
      {successMessage && <p className="text-green-500">{successMessage}</p>}
      {infoMsg && <div className="mt-2 text-green-700">{infoMsg}</div>}
      {errorMsg && <div className="mt-2 text-red-700">{errorMsg}</div>}

      {/* Sezione seasons rating */}
      <div className="mt-6 mb-8 border border-gray-300 rounded p-4 bg-gray-50">
        <h2 className="text-xl font-semibold mb-2">Seasons Rating</h2>
        {seasonError && <p className="text-red-600 mb-2">{seasonError}</p>}
        <div className="flex flex-wrap gap-2 mb-3">
          <button
            onClick={() => setSeasonModalOpen(true)}
            className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded shadow"
          >
            Avvia nuova season
          </button>
          <button
            onClick={handleStopSeason}
            disabled={!currentSeason}
            className={`px-4 py-2 rounded shadow text-white ${
              currentSeason
                ? 'bg-yellow-600 hover:bg-yellow-700'
                : 'bg-gray-400 cursor-not-allowed'
            }`}
          >
            Chiudi season attiva
          </button>
          <button
            onClick={handleResetRatings}
            className="bg-orange-600 hover:bg-orange-700 text-white px-4 py-2 rounded shadow"
          >
            Reset rating
          </button>
        </div>
        {currentSeason ? (
          <div className="text-sm text-gray-800 space-y-1">
            <p>
              <b>Season attiva:</b> {currentSeason.name || `Season #${currentSeason.id}`}
            </p>
            <p>
              Iniziata il:{' '}
              {currentSeason.started_at
                ? new Date(currentSeason.started_at).toLocaleString()
                : '-'}
            </p>
          </div>
        ) : (
          <p className="text-sm text-gray-600">Nessuna season attiva al momento.</p>
        )}
        {seasons.length > 0 && (
          <div className="mt-3 text-xs text-gray-700">
            <p className="font-semibold mb-1">Storico seasons (ultime):</p>
            <ul className="space-y-1">
              {seasons.slice(0, 5).map((s) => (
                <li key={s.id}>
                  {s.name || `Season #${s.id}`} — {s.status}{' '}
                  ({s.started_at ? new Date(s.started_at).toLocaleDateString() : '?'}
                  {s.ended_at
                    ? ` → ${new Date(s.ended_at).toLocaleDateString()}`
                    : ''}
                  )
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Overlay creazione season */}
      {seasonModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50">
          <div className="bg-white rounded-lg shadow-lg w-full max-w-md p-6">
            <h3 className="text-xl font-semibold mb-4">Nuova Season Rating</h3>
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Nome season (es. "Qualificazioni 2026")
                </label>
                <input
                  type="text"
                  className="w-full border rounded px-3 py-2 text-sm"
                  value={seasonNameInput}
                  onChange={(e) => setSeasonNameInput(e.target.value)}
                  placeholder="Lascia vuoto per nome automatico"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Data inizio (YYYY-MM-DD)
                </label>
                <input
                  type="date"
                  className="w-full border rounded px-3 py-2 text-sm"
                  value={seasonStartDateInput}
                  onChange={(e) => setSeasonStartDateInput(e.target.value)}
                />
                <p className="mt-1 text-xs text-gray-500">
                  Se vuoto, parte subito dalla data di creazione.
                </p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Durata (mesi)
                </label>
                <input
                  type="number"
                  min="1"
                  max="60"
                  className="w-full border rounded px-3 py-2 text-sm"
                  value={seasonDurationInput}
                  onChange={(e) => setSeasonDurationInput(e.target.value)}
                  placeholder="Es. 3"
                />
                <p className="mt-1 text-xs text-gray-500">
                  Usata solo per decidere fino a quando conteggiare la season.
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="px-4 py-2 rounded border border-gray-300 text-gray-700 text-sm"
                onClick={() => {
                  setSeasonModalOpen(false);
                  setSeasonError('');
                }}
              >
                Annulla
              </button>
              <button
                type="button"
                className="px-4 py-2 rounded bg-blue-600 hover:bg-blue-700 text-white text-sm"
                onClick={handleStartSeasonConfirm}
              >
                Conferma avvio
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sezione health check */}
      <div className="mt-6 mb-8 border border-gray-300 rounded p-4 bg-gray-50">
        <h2 className="text-xl font-semibold mb-2">Stato servizi</h2>
        <button
          onClick={handleCheckHealth}
          className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded shadow"
        >
          Verifica stato
        </button>
        {healthError && <p className="mt-2 text-red-600">{healthError}</p>}
        {health && (
          <div className="mt-3 text-sm text-gray-800 space-y-1">
            <p>OK: <b>{health.ok ? 'sì' : 'no'}</b></p>
            <p>DB: <b>{health.db?.ok ? 'ok' : 'errore'}</b></p>
            <p>Uptime: {health.uptimeSeconds}s</p>
            <p>Avviato il: {new Date(health.startedAt).toLocaleString()}</p>
            <p>Ambiente: {health.nodeEnv}</p>
          </div>
        )}
      </div>

      <div className="mt-6 mb-8 border border-gray-300 rounded p-4 bg-blue-50">
        <h2 className="text-2xl font-bold mb-3">YOLO Lab (Admin)</h2>
        <div className="flex flex-wrap gap-2 mb-3">
          <button onClick={handleLabStartCamera} className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 rounded">Avvia camera</button>
          <button onClick={handleLabDetect} disabled={labBusy || labPendingTurnReset} className="bg-fuchsia-600 hover:bg-fuchsia-700 text-white px-3 py-2 rounded disabled:opacity-50">{labBusy ? 'Rilevamento...' : 'Rileva YOLO'}</button>
          <button onClick={toggleLiveDebug} className={`px-3 py-2 rounded text-white ${labLiveDebug ? 'bg-red-600 hover:bg-red-700' : 'bg-purple-600 hover:bg-purple-700'}`}>{labLiveDebug ? 'Stop Stream YOLO' : 'Stream YOLO'}</button>
          <button onClick={handleLabArucoPreview} className="bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-2 rounded">Preview ArUco</button>
          <button onClick={handleLabSaveCorrect} disabled={!labDetection?.found || labBusy} className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 rounded disabled:opacity-50">Rilevamento corretto</button>
          <button onClick={() => setLabCorrectionMode(true)} disabled={!labDetection?.found} className="bg-amber-600 hover:bg-amber-700 text-white px-3 py-2 rounded disabled:opacity-50">Rilevamento sbagliato</button>
          <button onClick={() => setLabShowCalibration(v => !v)} className="bg-slate-700 hover:bg-slate-800 text-white px-3 py-2 rounded">{labShowCalibration ? 'Nascondi calibrazione' : 'Calibrazione'}</button>
          <button onClick={applyAutoGeometryFromN13} className="bg-teal-700 hover:bg-teal-800 text-white px-3 py-2 rounded">Auto-geom da N13</button>
          {labPendingTurnReset && (
            <button onClick={resetLabTurn} className="bg-emerald-700 hover:bg-emerald-800 text-white px-3 py-2 rounded">Conferma e reset turno</button>
          )}
          {!labPendingTurnReset && <button onClick={resetLabTurn} className="bg-gray-700 hover:bg-gray-800 text-white px-3 py-2 rounded">Reset turno</button>}
          <label className="text-sm inline-flex items-center gap-2 px-2"><input type="checkbox" checked={labBorderline} onChange={(e) => setLabBorderline(e.target.checked)} /> Borderline</label>
        </div>
        <div className="mb-1 text-sm text-gray-700">Turno: <b>{labTurnShots.length}/3</b> {labTurnShots.length > 0 && <>• Colpi: {labTurnShots.join(' · ')}</>} {labPendingTurnReset && <span className="text-amber-700 font-semibold">• In attesa di conferma/correzione</span>}</div>
        <div className="mb-1 text-sm text-blue-900">Frame validi dataset: <b>{labStats.validFrames}</b> / {labStats.totalFrames}</div>
        <div className="mb-1 text-sm text-slate-800">Settore puntatore: <b>{labHover?.code || '-'}</b> • Selezionato: <b>{labExpected || '-'}</b></div>
        <div className="mb-3 flex flex-wrap gap-2 text-xs">
          <a href={`${ARUCO_BASE_URL}/aruco_sheet_ids_0_1_2_3.png`} download className="bg-indigo-700 hover:bg-indigo-800 text-white px-2 py-1 rounded">Scarica foglio ArUco (A4)</a>
          <a href={`${ARUCO_BASE_URL}/aruco_a4_big.html`} target="_blank" rel="noreferrer" className="bg-violet-700 hover:bg-violet-800 text-white px-2 py-1 rounded">Stampa A4 BIG</a>
          <a href={`${ARUCO_BASE_URL}/aruco_4x4_50_id0.png`} download className="bg-indigo-600 hover:bg-indigo-700 text-white px-2 py-1 rounded">ID0</a>
          <a href={`${ARUCO_BASE_URL}/aruco_4x4_50_id1.png`} download className="bg-indigo-600 hover:bg-indigo-700 text-white px-2 py-1 rounded">ID1</a>
          <a href={`${ARUCO_BASE_URL}/aruco_4x4_50_id2.png`} download className="bg-indigo-600 hover:bg-indigo-700 text-white px-2 py-1 rounded">ID2</a>
          <a href={`${ARUCO_BASE_URL}/aruco_4x4_50_id3.png`} download className="bg-indigo-600 hover:bg-indigo-700 text-white px-2 py-1 rounded">ID3</a>
        </div>
        {labError && <p className="text-red-600 text-sm mb-2">{labError}</p>}
        {labInfo && <p className="text-green-700 text-sm mb-2">{labInfo}</p>}
        <div className="grid md:grid-cols-2 gap-4">
          <div>
            <video
              ref={labVideoRef}
              autoPlay
              playsInline
              muted
              onLoadedMetadata={() => setLabVideoReady(true)}
              className="w-full rounded border bg-black"
            />
            <p className="text-xs text-gray-600 mt-1">Camera: {labVideoReady ? 'ok' : 'non pronta'}</p>
            {labArucoInfo && <p className="text-xs text-indigo-700 mt-1">ArUco: {labArucoInfo}</p>}
            {labArucoPreview && <img src={labArucoPreview} alt="Aruco preview" className="w-full mt-2 rounded border" />}
            {labYoloDebugPreview && (
              <div className="mt-2">
                <p className="text-xs text-fuchsia-700 mb-1">Preview YOLO/OpenCV-like {labLiveDebug ? '(live)' : ''} {labLiveMeta ? `• ${labLiveMeta}` : ''}</p>
                <img src={labYoloDebugPreview} alt="YOLO debug preview" className="w-full rounded border" />
              </div>
            )}
          </div>
          <div>
            <div
              className="relative w-full max-w-[560px] aspect-square rounded-full border-2 border-gray-900 mx-auto cursor-crosshair overflow-hidden bg-gray-200"
              onClick={handleBoardClick}
              onMouseMove={handleBoardMouseMove}
              onMouseLeave={handleBoardMouseLeave}
              title="Click per impostare atteso"
            >
              <img src={BOARD_IMAGE_URL} alt="Dartboard virtuale" className="absolute inset-0 w-full h-full object-cover" draggable={false} />
              {labShowCalibration && (() => {
                const g = normalizeRings(labRings, false);
                const cx = g.centerX * 100;
                const cy = g.centerY * 100;
                return (
                  <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 100" aria-hidden="true">
                    {Array.from({ length: 20 }).map((_, i) => {
                      const base = -99 + i * (360 / 20);
                      const aDeg = ((base * g.angleScale) + g.angleOffsetDeg);
                      const a = (aDeg * Math.PI) / 180;
                      const x2 = cx + Math.cos(a) * (g.rDoubleOuter * 50);
                      const y2 = cy + Math.sin(a) * (g.rDoubleOuter * 50);
                      return <line key={`ring-spoke-${i}`} x1={cx} y1={cy} x2={x2} y2={y2} stroke="#fbbf24" strokeWidth="0.35" />;
                    })}
                    <circle cx={cx} cy={cy} r={g.rDoubleOuter * 50} fill="none" stroke="#22c55e" strokeWidth="0.6" />
                    <circle cx={cx} cy={cy} r={g.rDoubleInner * 50} fill="none" stroke="#22c55e" strokeWidth="0.6" />
                    <circle cx={cx} cy={cy} r={g.rTripleOuter * 50} fill="none" stroke="#e879f9" strokeWidth="0.6" />
                    <circle cx={cx} cy={cy} r={g.rTripleInner * 50} fill="none" stroke="#e879f9" strokeWidth="0.6" />
                    <circle cx={cx} cy={cy} r={g.rSBull * 50} fill="none" stroke="#38bdf8" strokeWidth="0.9" />
                    <circle cx={cx} cy={cy} r={g.rDBull * 50} fill="none" stroke="#0ea5e9" strokeWidth="1.1" />
                  </svg>
                );
              })()}
              {labHover && (
                <>
                  <div
                    className="absolute w-4 h-4 border-2 border-cyan-300 rounded-full -translate-x-1/2 -translate-y-1/2 bg-cyan-300/20"
                    style={{ left: `${labHover.x * 100}%`, top: `${labHover.y * 100}%` }}
                  />
                  <div
                    className="absolute -translate-x-1/2 -translate-y-full px-1.5 py-0.5 rounded bg-cyan-700 text-white text-[10px] font-semibold"
                    style={{ left: `${labHover.x * 100}%`, top: `${labHover.y * 100}%` }}
                  >
                    {labHover.code} · x {labHover.x.toFixed(3)} y {labHover.y.toFixed(3)}
                  </div>
                </>
              )}
              {labDetection?.found && (
                <div
                  className="absolute w-3 h-3 bg-fuchsia-600 rounded-full border border-white -translate-x-1/2 -translate-y-1/2"
                  style={{ left: `${labDetection.x * 100}%`, top: `${labDetection.y * 100}%` }}
                />
              )}
            </div>
            {labCorrectionMode && (
              <div className="mt-3 space-y-2 text-sm">
                <div className="grid grid-cols-2 gap-2">
                  <input value={labExpected} onChange={(e) => setLabExpected(e.target.value.toUpperCase())} placeholder="Atteso es. S20O" className="border rounded px-2 py-1" />
                  <select value={labDetail} onChange={(e) => setLabDetail(e.target.value)} className="border rounded px-2 py-1 bg-white">
                    {CORRECTION_DETAILS.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                </div>
                <p className="text-xs text-gray-600">Nota generata: <b>{`pred ${(labDetection?.predictedCode || '-').toUpperCase()} atteso ${(labExpected || '-').toUpperCase()} - ${labDetail}`}</b></p>
                <button onClick={handleLabSaveCorrection} disabled={labBusy} className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 rounded disabled:opacity-50">
                  Salva correzione
                </button>
              </div>
            )}
            <div className="mt-2 text-sm text-gray-700">
              <div>Predetto (corrente): <b>{labDetection?.predictedCode || '-'}</b></div>
              <div>Predetto (auto N13): <b>{labDetection?.predictedCodeAuto || '-'}</b></div>
              <div>Confidence: <b>{labDetection?.confidence ? Number(labDetection.confidence).toFixed(3) : '-'}</b></div>
              <div>Provider: <b>{labDetection?.provider || '-'}</b></div>
              {labGeomProbe && (
                <div className="text-[11px] text-teal-700">x {labGeomProbe.x.toFixed(3)} · y {labGeomProbe.y.toFixed(3)} · curr {labGeomProbe.current} · auto {labGeomProbe.auto}</div>
              )}
            </div>

            {labShowCalibration && (
              <div className="mt-3 p-3 rounded border bg-white text-xs space-y-2">
                <div className="font-semibold">Calibrazione anelli (manuale)</div>
                <div className="grid grid-cols-3 gap-2 items-center">
                  <label htmlFor="admindashboard-f1">Center X</label>
                  <input id="admindashboard-f1" type="range" min="0.300" max="0.700" step="0.002" value={labRings.centerX ?? 0.5} onChange={(e)=>setLabRings((r)=>({...r,centerX:Number(e.target.value)}))} className="col-span-2" />
                  <label htmlFor="admindashboard-f2">Center Y</label>
                  <input id="admindashboard-f2" type="range" min="0.300" max="0.700" step="0.002" value={labRings.centerY ?? 0.5} onChange={(e)=>setLabRings((r)=>({...r,centerY:Number(e.target.value)}))} className="col-span-2" />
                  <label htmlFor="admindashboard-f3">Angle offset</label>
                  <input id="admindashboard-f3" type="range" min="-180" max="180" step="0.5" value={labRings.angleOffsetDeg ?? 0} onChange={(e)=>setLabRings((r)=>({...r,angleOffsetDeg:Number(e.target.value)}))} className="col-span-2" />
                  <label htmlFor="admindashboard-f4">Angle scale</label>
                  <input id="admindashboard-f4" type="range" min="0.85" max="1.15" step="0.001" value={labRings.angleScale ?? 1} onChange={(e)=>setLabRings((r)=>({...r,angleScale:Number(e.target.value)}))} className="col-span-2" />
                  <label htmlFor="admindashboard-f5">D outer</label>
                  <input id="admindashboard-f5" type="range" min="0.050" max="0.900" step="0.010" value={labRings.rDoubleOuter} onChange={(e)=>setLabRings((r)=>({...r,rDoubleOuter:Number(e.target.value)}))} className="col-span-2" />
                  <label htmlFor="admindashboard-f6">D inner</label>
                  <input id="admindashboard-f6" type="range" min="0.040" max="0.850" step="0.010" value={labRings.rDoubleInner} onChange={(e)=>setLabRings((r)=>({...r,rDoubleInner:Number(e.target.value)}))} className="col-span-2" />
                  <label htmlFor="admindashboard-f7">T outer</label>
                  <input id="admindashboard-f7" type="range" min="0.020" max="0.750" step="0.010" value={labRings.rTripleOuter} onChange={(e)=>setLabRings((r)=>({...r,rTripleOuter:Number(e.target.value)}))} className="col-span-2" />
                  <label htmlFor="admindashboard-f8">T inner</label>
                  <input id="admindashboard-f8" type="range" min="0.010" max="0.700" step="0.010" value={labRings.rTripleInner} onChange={(e)=>setLabRings((r)=>({...r,rTripleInner:Number(e.target.value)}))} className="col-span-2" />
                  <label htmlFor="admindashboard-f9">SB</label>
                  <input id="admindashboard-f9" type="range" min="0.001" max="0.400" step="0.010" value={labRings.rSBull} onChange={(e)=>setLabRings((r)=>({...r,rSBull:Number(e.target.value)}))} className="col-span-2" />
                  <label htmlFor="admindashboard-f10">DB</label>
                  <input id="admindashboard-f10" type="range" min="0.001" max="0.300" step="0.010" value={labRings.rDBull} onChange={(e)=>setLabRings((r)=>({...r,rDBull:Number(e.target.value)}))} className="col-span-2" />
                </div>
                <div className="text-[11px] text-gray-600">Cx {(labRings.centerX ?? 0.5).toFixed(3)} · Cy {(labRings.centerY ?? 0.5).toFixed(3)} · Aoff {(labRings.angleOffsetDeg ?? 0).toFixed(1)}° · As {(labRings.angleScale ?? 1).toFixed(3)} · Dout {labRings.rDoubleOuter.toFixed(3)} · Din {labRings.rDoubleInner.toFixed(3)} · Tout {labRings.rTripleOuter.toFixed(3)} · Tin {labRings.rTripleInner.toFixed(3)} · SB {labRings.rSBull.toFixed(3)} · DB {labRings.rDBull.toFixed(3)}</div>
                <button onClick={() => setLabRings({ centerX: 0.5, centerY: 0.5, angleOffsetDeg: 0, angleScale: 1, rDoubleOuter: 0.377, rDoubleInner: 0.337, rTripleOuter: 0.263, rTripleInner: 0.223, rSBull: 0.057, rDBull: 0.026 })} className="px-2 py-1 rounded bg-gray-700 text-white">Reset anelli</button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="mt-6 mb-8 border border-gray-300 rounded p-4 bg-amber-50">
        <h2 className="text-xl font-semibold mb-2">Review Dataset (Admin)</h2>
        <div className="flex gap-2 items-center mb-3">
          <input type="date" value={reviewDate} onChange={(e) => setReviewDate(e.target.value)} className="border rounded px-2 py-1 text-sm" />
          <button onClick={loadReviewItems} className="bg-amber-600 hover:bg-amber-700 text-white px-3 py-2 rounded text-sm">Carica</button>
          <span className="text-sm text-gray-700">Item: <b>{reviewItems.length}</b></span>
        </div>
        {currentReview && (
          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <img src={`${API_BASE}/admin/autoscore/review-image/${reviewDate}/${currentReview.id}`} alt="review" className="w-full rounded border" />
            </div>
            <div className="space-y-2 text-sm">
              <div>ID: <b>{currentReview.id}</b></div>
              <div>Predetto: <b>{currentReview.predictedCode || '-'}</b> • Conf: <b>{currentReview.confidence ? Number(currentReview.confidence).toFixed(3) : '-'}</b></div>
              <input value={reviewEditExpected} onChange={(e) => setReviewEditExpected(e.target.value.toUpperCase())} placeholder="Expected es. S20I" className="border rounded px-2 py-1 w-full" />
              <input value={reviewEditNote} onChange={(e) => setReviewEditNote(e.target.value)} placeholder="Nota" className="border rounded px-2 py-1 w-full" />
              <div className="flex gap-2">
                <button onClick={() => selectReview(reviewIndex - 1)} className="px-3 py-2 rounded bg-gray-700 text-white">Prev</button>
                <button onClick={() => selectReview(reviewIndex + 1)} className="px-3 py-2 rounded bg-gray-700 text-white">Next</button>
                <button onClick={saveReviewItem} className="px-3 py-2 rounded bg-emerald-600 text-white">Salva</button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="mt-6 mb-8 border border-gray-300 rounded p-4 bg-lime-50">
        <h2 className="text-xl font-semibold mb-2">Segmentation Review (in app)</h2>
        <div className="flex items-center gap-2 mb-3 text-sm">
          <select value={segSplit} onChange={(e) => setSegSplit(e.target.value)} className="border rounded px-2 py-1">
            <option value="train">train</option>
            <option value="valid">valid</option>
            <option value="test">test</option>
          </select>
          <button onClick={loadSegList} className="bg-lime-700 hover:bg-lime-800 text-white px-3 py-2 rounded">Carica split</button>
          <span>Item: <b>{segItems.length}</b></span>
          <span className="text-red-700">Originali: <b>{segOriginalCount}</b></span>
          <span className="text-emerald-700">Editate oggi: <b>{segEditedCount}</b></span>
        </div>
        {segItems.length > 0 && (
          <div className="grid md:grid-cols-2 gap-4">
            <div>
              {segImageUrl ? (
                <div className="relative w-full">
                  <img src={segImageUrl} alt="seg item" className="w-full rounded border" />
                  <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 1000 1000" preserveAspectRatio="none">
                    {segPolys.map((poly, idx) => {
                      const points = poly.pts.map(([x, y]) => `${x * 1000},${y * 1000}`).join(' ');
                      const hue = ((Number(poly.cls || 0) * 47) % 360);
                      const selected = idx === segSelectedPoly;
                      return (
                        <g key={`seg-poly-${idx}`}>
                          <polygon
                            points={points}
                            fill={`hsla(${hue}, 90%, 55%, ${selected ? 0.33 : 0.18})`}
                            stroke={selected ? '#111827' : `hsl(${hue}, 95%, 45%)`}
                            strokeWidth={selected ? '3.2' : '1.8'}
                          />
                        </g>
                      );
                    })}
                  </svg>
                </div>
              ) : (
                <div className="p-4 text-sm text-gray-600 border rounded bg-white">Immagine non disponibile.</div>
              )}
              <div className={`mt-2 text-xs ${segEditedTodayIds[segItems[segIndex]] ? 'text-emerald-700' : 'text-red-700'}`}>
                File: <b>{segItems[segIndex]}</b> {segEditedTodayIds[segItems[segIndex]] ? '• EDITATA' : '• DA EDITARE'}
              </div>
              <div className="mt-2 flex gap-2">
                <button onClick={() => loadSegItemAt(segIndex - 1)} className="px-3 py-2 rounded bg-gray-700 text-white">Prev</button>
                <button onClick={() => loadSegItemAt(segIndex + 1)} className="px-3 py-2 rounded bg-gray-700 text-white">Next</button>
                <button onClick={saveSegItem} disabled={segSaving} className="px-3 py-2 rounded bg-emerald-600 text-white disabled:opacity-50">{segSaving ? 'Salvataggio...' : 'Salva label'}</button>
              </div>
            </div>
            <div>
              <p className="text-xs text-gray-600 mb-2">Review guidata poligoni (consigliato).</p>
              <div className="flex items-center gap-2 mb-2 text-xs">
                <span>Filtro:</span>
                <select value={segClassFilter} onChange={(e) => setSegClassFilter(e.target.value)} className="border rounded px-2 py-1">
                  <option value="ALL">Tutti</option>
                  <option value="NUMERIC">Solo Nx</option>
                  {SEG_CLASS_OPTIONS.map((c) => (
                    <option key={`filter-${c.id}`} value={String(c.id)}>{c.name}</option>
                  ))}
                </select>
                <span className="text-gray-600">{filteredSegIndices.length}/{segPolys.length}</span>
              </div>
              <div ref={segListRef} className="border rounded bg-white p-2 max-h-[220px] overflow-auto text-xs space-y-1">
                {filteredSegIndices.map((idx) => {
                  const poly = segPolys[idx];
                  return (
                    <button
                      data-seg-poly-idx={idx}
                      key={`poly-row-${idx}`}
                      onClick={() => setSegSelectedPoly(idx)}
                      className={`w-full text-left px-2 py-1 rounded border ${idx === segSelectedPoly
                        ? 'bg-indigo-100 border-indigo-300'
                        : (segEditedTodayIds[segItems[segIndex]]
                          ? 'bg-emerald-50 border-emerald-200'
                          : 'bg-red-50 border-red-200')}`}
                    >
                      #{idx + 1} • class {poly.cls} ({SEG_CLASS_MAP[poly.cls] || 'UNKNOWN'}) • pts {poly.pts.length}
                    </button>
                  );
                })}
              </div>
              {segPolys[segSelectedPoly] && (
                <div className="mt-2 flex items-center gap-2 text-sm">
                  <span>Classe poligono selezionato:</span>
                  <select
                    value={segPolys[segSelectedPoly].cls}
                    onChange={(e) => updateSegSelectedClass(e.target.value)}
                    className="border rounded px-2 py-1"
                  >
                    {SEG_CLASS_OPTIONS.map((c) => (
                      <option key={`cls-opt-${c.id}`} value={c.id}>{c.id} - {c.name}</option>
                    ))}
                  </select>
                </div>
              )}

              <div className="mt-3">
                <button onClick={() => setSegShowRaw((v) => !v)} className="px-3 py-2 rounded bg-slate-700 text-white text-xs">
                  {segShowRaw ? 'Nascondi raw label' : 'Mostra raw label'}
                </button>
              </div>
              {segShowRaw && (
                <textarea
                  value={segLabelText}
                  onChange={(e) => {
                    setSegLabelText(e.target.value);
                    setSegPolys(parseSegPolygons(e.target.value));
                    setSegSelectedPoly(0);
                  }}
                  className="w-full min-h-[240px] border rounded p-2 font-mono text-xs mt-2"
                />
              )}
            </div>
          </div>
        )}
      </div>

      <div className="mt-6 mb-8 border border-gray-300 rounded p-4 bg-gray-50">
        <h2 className="text-2xl font-bold mb-4">Gestione Utenti</h2>
        <table className="table-auto w-full border-collapse border border-gray-300 bg-white">
          <thead>
            <tr>
              <th className="border border-gray-300 px-4 py-2">ID</th>
              <th className="border border-gray-300 px-4 py-2">Email</th>
              <th className="border border-gray-300 px-4 py-2">Nickname</th>
              <th className="border border-gray-300 px-4 py-2">Ruolo</th>
              <th className="border border-gray-300 px-4 py-2">Azione</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id}>
                <td className="border border-gray-300 px-4 py-2">{user.id}</td>
                <td className="border border-gray-300 px-4 py-2">{user.email}</td>
                <td className="border border-gray-300 px-4 py-2">{user.nickname}</td>
                <td className="border border-gray-300 px-4 py-2">{user.role}</td>
                <td className="border border-gray-300 px-4 py-2 space-x-2">
                  <button
                    onClick={() => handleRoleChange(user.id, user.role === 'player' ? 'admin' : 'player')}
                    className="bg-blue-500 hover:bg-blue-600 text-white px-3 py-2 rounded"
                  >
                    {user.role === 'player' ? 'Rendi Admin' : 'Rendi Player'}
                  </button>
                  <button
                    onClick={() => handleDeleteUser(user.id)}
                    className="bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded"
                  >
                    Elimina
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Pulsante per pulire il database */}
        <button
          onClick={handleCleanDatabase}
          className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded shadow mt-4"
        >
          Pulisci tutti i dati (eccetto utenti)
        </button>
      </div>
    </div>
  );
}

export default AdminDashboard;
