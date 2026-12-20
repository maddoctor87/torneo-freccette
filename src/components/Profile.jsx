import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchWithAuth } from '../utils/fetchWithAuth';
import { API_BASE_URL, API_ENDPOINTS, getApiUrl } from '../config/apiConfig';
import { useViewport } from '../hooks/useViewport';

const CALIBRATION_WIZARD_STEPS = [
  { id: 'top', label: '1) Alto (20)', hint: 'Clicca il bordo esterno del doppio in alto (zona 20).', required: true },
  { id: 'right', label: '2) Destra', hint: 'Clicca il bordo esterno del doppio a destra.', required: true },
  { id: 'bottom', label: '3) Basso', hint: 'Clicca il bordo esterno del doppio in basso.', required: true },
  { id: 'left', label: '4) Sinistra', hint: 'Clicca il bordo esterno del doppio a sinistra.', required: true },
  { id: 'sb', label: '5) S-Bull (opzionale)', hint: 'Clicca il centro del bull esterno (anello verde).', required: false },
  { id: 'db', label: '6) D-Bull (opzionale)', hint: 'Clicca il centro del bull interno (rosso).', required: false },
];

const toMarkValue = (value) => {
  if (typeof value === 'number' && value >= 0 && value <= 3) return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'x' || normalized === 'miss') return 0;
    if (normalized === 's' || normalized === 'single') return 1;
    if (normalized === 'd' || normalized === 'double') return 2;
    if (normalized === 't' || normalized === 'triple') return 3;
  }
  return null;
};

const collectMarks = (entry) => {
  if (Array.isArray(entry)) {
    return entry.map(toMarkValue).filter(v => v !== null);
  }
  if (!entry) return [];
  if (Array.isArray(entry.marks)) {
    return entry.marks.map(toMarkValue).filter(v => v !== null);
  }
  if (entry.mark !== undefined) {
    const mark = toMarkValue(entry.mark);
    return mark === null ? [] : [mark];
  }
  if (Array.isArray(entry.values)) {
    return entry.values.map(toMarkValue).filter(v => v !== null);
  }
  return [];
};

const toNumber = (value) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

const POWER33_CODE_REGEX = /^(S|D|T)(\d{1,2})(I|O)?$/;

const normalizePower33Shot = (shot) => {
  if (shot === '' || shot === null || shot === undefined) return null;
  if (typeof shot === 'string') {
    const trimmed = shot.trim().toUpperCase();
    if (!trimmed) return null;
    if (trimmed === 'S') return { value: 1, kind: 'S' };
    if (trimmed === 'D') return { value: 2, kind: 'D' };
    if (trimmed === 'T') return { value: 3, kind: 'T' };
    if (trimmed === 'SB') return { value: 2, kind: 'SB' };
    if (trimmed === 'DB') return { value: 5, kind: 'DB' };
    if (trimmed === 'M') return { value: 0, kind: 'M' };
    const match = trimmed.match(POWER33_CODE_REGEX);
    if (match) {
      const value = match[1] === 'S' ? 1 : match[1] === 'D' ? 2 : 3;
      return { value, kind: match[1] };
    }
    const num = Number(trimmed);
    if (Number.isFinite(num)) return { value: num, kind: null };
    return null;
  }
  if (typeof shot === 'number' && Number.isFinite(shot)) {
    if (shot === 1) return { value: 1, kind: 'S' };
    if (shot === 2) return { value: 2, kind: 'D' };
    if (shot === 3) return { value: 3, kind: 'T' };
    if (shot === 5) return { value: 5, kind: 'DB' };
    if (shot === 0) return { value: 0, kind: 'M' };
    return { value: shot, kind: null };
  }
  return null;
};

const extractDarts = (entry) => {
  if (!entry) return 0;
  if (typeof entry.darts === 'number') return entry.darts;
  if (typeof entry.dartsUsed === 'number') return entry.dartsUsed;
  if (typeof entry.count === 'number') return entry.count;
  if (typeof entry.throws === 'number') return entry.throws;
  return 0;
};

const isBullTarget = (entry, sectionId = '') => {
  const target = entry?.target ?? entry?.targetId ?? entry?.label ?? '';
  if (typeof target === 'string' && target.toLowerCase().includes('bull')) return true;
  if (typeof sectionId === 'string' && sectionId.toLowerCase().includes('bull')) return true;
  return false;
};

const resolveCheckoutTarget = (entry) => {
  const target = entry?.target ?? entry?.targetValue ?? entry?.checkoutTarget;
  if (typeof target === 'number') return target;
  if (typeof target === 'string') {
    const num = Number(target);
    return Number.isFinite(num) ? num : null;
  }
  return null;
};

const isCheckoutEntry = (entry, sectionId = '') => {
  if (!entry) return false;
  if (entry.checkout === true) return true;
  if (typeof entry.success === 'boolean') return true;
  if (sectionId.toLowerCase().includes('checkout')) return true;
  return false;
};

const safeDivide = (num, denom) => (denom ? num / denom : null);

const formatPercent = (value) => (value == null ? 'N/D' : `${(value * 100).toFixed(1)}%`);

const formatDateTime = (value) => (value ? new Date(value).toLocaleString('it-IT') : 'N/D');

const computeTrainingKpis = (sessions) => {
  const summary = {
    totalSessions: 0,
    completedSessions: 0,
    inProgressSessions: 0,
    abandonedSessions: 0,
    totalDarts: 0,
    totalHits: 0,
    totalMisses: 0,
    singles: 0,
    doubles: 0,
    triples: 0,
    bullSingles: 0,
    bullDoubles: 0,
    checkoutAttempts: 0,
    checkoutSuccess: 0,
    checkout121Attempts: 0,
    checkout121Success: 0,
    lastSessionAt: null,
    routines: []
  };

  const routineMap = new Map();

  (sessions || []).forEach((session) => {
    summary.totalSessions += 1;
    if (session.status === 'completed') summary.completedSessions += 1;
    else if (session.status === 'abandoned') summary.abandonedSessions += 1;
    else summary.inProgressSessions += 1;

    const sessionTime = session.updatedAt || session.createdAt;
    if (sessionTime) {
      if (!summary.lastSessionAt || new Date(sessionTime) > new Date(summary.lastSessionAt)) {
        summary.lastSessionAt = sessionTime;
      }
    }

    const routineKey = session.routineId || session.routineTitle || 'routine-unknown';
    if (!routineMap.has(routineKey)) {
      routineMap.set(routineKey, {
        id: routineKey,
        title: session.routineTitle || 'Routine',
        sessions: 0,
        completed: 0,
        inProgress: 0,
        abandoned: 0,
        lastAt: null
      });
    }
    const routine = routineMap.get(routineKey);
    routine.sessions += 1;
    if (session.status === 'completed') routine.completed += 1;
    else if (session.status === 'abandoned') routine.abandoned += 1;
    else routine.inProgress += 1;
    if (sessionTime && (!routine.lastAt || new Date(sessionTime) > new Date(routine.lastAt))) {
      routine.lastAt = sessionTime;
    }

    const sections = session?.data?.sections || [];
    sections.forEach((section) => {
      const log = Array.isArray(section?.log) ? section.log : [];
      if (log.length) {
        summary.totalDarts += log.length;
        log.forEach((entry) => {
          const value = toNumber(entry?.value);
          const targetLabel = entry?.targetLabel ?? entry?.target ?? '';
          const isBull = typeof targetLabel === 'string' && targetLabel.toLowerCase().includes('bull');
          if (value > 0) summary.totalHits += 1;
          else summary.totalMisses += 1;
          if (value === 1) summary.singles += 1;
          if (value === 2) summary.doubles += 1;
          if (value === 3) summary.triples += 1;
          if (isBull) {
            if (value === 1) summary.bullSingles += 1;
            if (value === 2) summary.bullDoubles += 1;
          }
        });
        return;
      }
      const sectionId = section?.id || '';
      const entries = Array.isArray(section?.entries) ? section.entries : [];
      const runs = Array.isArray(section?.runs) ? section.runs : [];
      const runEntries = runs.flatMap((run) => (Array.isArray(run?.entries) ? run.entries : []));
      const allEntries = [...entries, ...runEntries];
      allEntries.forEach((entry) => {
        const shotItems = Array.isArray(entry?.shots)
          ? entry.shots.filter((shot) => shot !== '' && shot !== null && shot !== undefined)
          : [];
        if (shotItems.length) {
          summary.totalDarts += shotItems.length;
          shotItems.forEach((shot) => {
            const normalized = normalizePower33Shot(shot);
            if (!normalized) return;
            const { value, kind } = normalized;
            if (value > 0) summary.totalHits += 1;
            else summary.totalMisses += 1;
            if (kind === 'S') summary.singles += 1;
            if (kind === 'D') summary.doubles += 1;
            if (kind === 'T') summary.triples += 1;
            if (kind === 'SB') summary.bullSingles += 1;
            if (kind === 'DB') summary.bullDoubles += 1;
          });
          return;
        }
        const marks = collectMarks(entry);
        const hasMarks = marks.length > 0;
        if (hasMarks) {
          const targetType = typeof entry?.targetType === 'string' ? entry.targetType.toLowerCase() : '';
          const hasTargetType = targetType === 'single' || targetType === 'double' || targetType === 'triple';
          const isBinaryMarks = marks.every((mark) => mark === 0 || mark === 1);
          const useTargetType = hasTargetType && isBinaryMarks;
          summary.totalDarts += marks.length;
          marks.forEach((mark) => {
            if (mark === 0) summary.totalMisses += 1;
            else summary.totalHits += 1;
            if (useTargetType) {
              if (mark === 1) {
                if (targetType === 'single') summary.singles += 1;
                if (targetType === 'double') summary.doubles += 1;
                if (targetType === 'triple') summary.triples += 1;
                if (isBullTarget(entry, sectionId)) {
                  if (targetType === 'single') summary.bullSingles += 1;
                  if (targetType === 'double') summary.bullDoubles += 1;
                }
              }
            } else {
              if (mark === 1) summary.singles += 1;
              else if (mark === 2) summary.doubles += 1;
              else if (mark === 3) summary.triples += 1;
              if (isBullTarget(entry, sectionId)) {
                if (mark === 1) summary.bullSingles += 1;
                if (mark === 2) summary.bullDoubles += 1;
              }
            }
          });
        } else {
          const singles = toNumber(entry?.singles);
          const doubles = toNumber(entry?.doubles);
          const triples = toNumber(entry?.triples);
          const misses = toNumber(entry?.misses);
          const hasCounts = singles || doubles || triples || misses;
          if (hasCounts) {
            const hits = singles + doubles + triples;
            summary.totalHits += hits;
            summary.totalMisses += misses;
            summary.totalDarts += hits + misses;
            summary.singles += singles;
            summary.doubles += doubles;
            summary.triples += triples;
            if (isBullTarget(entry, sectionId)) {
              summary.bullSingles += singles;
              summary.bullDoubles += doubles;
            }
          } else {
            const hasHitsValue = entry?.hits !== undefined && entry?.hits !== null && entry?.hits !== '';
            if (hasHitsValue) {
              const hits = toNumber(entry?.hits);
              const dartsPerTarget = toNumber(entry?.dartsPerTarget) || 3;
              summary.totalHits += hits;
              summary.totalMisses += Math.max(dartsPerTarget - hits, 0);
              summary.totalDarts += dartsPerTarget;
              const targetType = entry?.targetType;
              if (targetType === 'single') summary.singles += hits;
              if (targetType === 'double') summary.doubles += hits;
              if (targetType === 'triple') summary.triples += hits;
            } else {
              const hits = toNumber(entry?.hits);
              const missesFallback = toNumber(entry?.misses);
              if (hits || missesFallback) {
                summary.totalHits += hits;
                summary.totalMisses += missesFallback;
                summary.totalDarts += hits + missesFallback;
              } else {
                const dartsUsed = toNumber(entry?.dartsUsed);
                if (dartsUsed) {
                  summary.totalDarts += dartsUsed;
                  summary.totalHits += 1;
                  summary.totalMisses += Math.max(dartsUsed - 1, 0);
                } else {
                  summary.totalDarts += extractDarts(entry);
                }
              }
            }
          }
        }

        if (isCheckoutEntry(entry, sectionId)) {
          const attemptCount = toNumber(entry?.attempts ?? entry?.attemptCount);
          const successCount = toNumber(entry?.successCount ?? entry?.successes ?? entry?.successTotal);
          if (attemptCount || successCount) {
            const attempts = attemptCount || successCount;
            summary.checkoutAttempts += attempts;
            summary.checkoutSuccess += successCount;
          } else {
            summary.checkoutAttempts += 1;
            if (entry?.success === true) summary.checkoutSuccess += 1;
          }
          const target = resolveCheckoutTarget(entry);
          if (target === 121) {
            if (attemptCount || successCount) {
              const attempts = attemptCount || successCount;
              summary.checkout121Attempts += attempts;
              summary.checkout121Success += successCount;
            } else {
              summary.checkout121Attempts += 1;
              if (entry?.success === true) summary.checkout121Success += 1;
            }
          }
        }
      });
    });
  });

  const completionRate = safeDivide(summary.completedSessions, summary.totalSessions);
  const hitRate = safeDivide(summary.totalHits, summary.totalDarts);
  const checkoutRate = safeDivide(summary.checkoutSuccess, summary.checkoutAttempts);
  const checkout121Rate = safeDivide(summary.checkout121Success, summary.checkout121Attempts);
  const avgDartsPerSession = safeDivide(summary.totalDarts, summary.totalSessions);
  const avgHitsPerSession = safeDivide(summary.totalHits, summary.totalSessions);

  const routines = Array.from(routineMap.values()).map((routine) => ({
    ...routine,
    completionRate: safeDivide(routine.completed, routine.sessions)
  }));

  return {
    ...summary,
    completionRate,
    hitRate,
    checkoutRate,
    checkout121Rate,
    avgDartsPerSession,
    avgHitsPerSession,
    routines
  };
};

export default function Profile({ user, setUser }) {
  const viewport = useViewport();
  const [activeTab, setActiveTab] = useState('profile');
  const [profile, setProfile] = useState({
    nickname: user?.nickname || '',
    email: user?.email || '',
    profilePhoto: user?.profilePhoto || '',
    profileBanner: user?.profileBanner || '',
    layoutStyle: user?.layoutStyle || 'beta00'
  });
  const [devices, setDevices] = useState({ audio: [], video: [] });
  const [devicePrefs, setDevicePrefs] = useState({
    audioDeviceId: '',
    audioLabel: '',
    videoDeviceId: '',
    videoLabel: '',
    videoResolution: '',
    videoFps: '',
    mutedByDefault: true,
    videoEnabled: true,
    videoZoomLocal: 1.0,
    autoscoreCalibration: null
  });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [avatarList, setAvatarList] = useState([]);
  const [bannerList, setBannerList] = useState([]);
  const [rating, setRating] = useState(null);
  const [stats, setStats] = useState(null);
  const [ratingSeason, setRatingSeason] = useState(null);
  const [statsSeason, setStatsSeason] = useState(null);
  const [activeSeason, setActiveSeason] = useState(null);
  const [history, setHistory] = useState([]);
  const [showAvatarPicker, setShowAvatarPicker] = useState(false);
  const [showBannerPicker, setShowBannerPicker] = useState(false);
  const [showLayoutPreview, setShowLayoutPreview] = useState(false);
  const [trainingSessions, setTrainingSessions] = useState([]);
  const [trainingError, setTrainingError] = useState('');
  const [trainingLoading, setTrainingLoading] = useState(false);
  const previewRef = useRef(null);
  const previewStreamRef = useRef(null);
  const autoInitRef = useRef(false);
  const zoomAutosaveTimerRef = useRef(null);
  // Autosave zoom solo dopo il GET riuscito e solo se lo zoom cambia davvero (evita di sovrascrivere i device salvati coi default).
  const devicePrefsLoadedRef = useRef(false);
  const lastSavedZoomRef = useRef(null);
  const devicePrefsRef = useRef(null);
  const [calibrationMode, setCalibrationMode] = useState(false);
  const [calibrationPoints, setCalibrationPoints] = useState([]);
  const [calibrationStepIndex, setCalibrationStepIndex] = useState(0);
  const [calibrationFullscreen, setCalibrationFullscreen] = useState(false);
  const [calibrationBox, setCalibrationBox] = useState({ offsetXRatio: 0, offsetYRatio: 0, renderWRatio: 1, renderHRatio: 1 });

  useEffect(() => {
    const loadProfile = async () => {
      try {
        const res = await fetchWithAuth(getApiUrl(API_ENDPOINTS.ME));
        if (res.ok) {
          const data = await res.json();
            setProfile({
              nickname: data.nickname,
              email: data.email,
              profilePhoto: data.profilePhoto || '',
              profileBanner: data.profileBanner || '',
              layoutStyle: data.layoutStyle || 'beta00'
            });
            setRating(data.rating || null);
            setStats(data.stats || null);
            setRatingSeason(data.ratingSeason || null);
            setStatsSeason(data.statsSeason || null);
          }
        } catch { /* ignore */ }
      };
    const loadDevices = async () => {
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        setDevices({
          audio: list.filter(d => d.kind === 'audioinput'),
          video: list.filter(d => d.kind === 'videoinput')
        });
      } catch { /* ignore */ }
      try {
        const res = await fetchWithAuth(`${import.meta.env.VITE_API_URL}/api/me/devices`);
        if (res?.ok) {
          const data = await res.json();
          lastSavedZoomRef.current = Number(data?.videoZoomLocal || 1.0);
          devicePrefsLoadedRef.current = true;
          if (data) setDevicePrefs({
            audioDeviceId: data.audioDeviceId || '',
            audioLabel: data.audioLabel || '',
            videoDeviceId: data.videoDeviceId || '',
            videoLabel: data.videoLabel || '',
            videoResolution: data.videoResolution || '',
            videoFps: data.videoFps || '',
            mutedByDefault: data.mutedByDefault ?? true,
            videoEnabled: data.videoEnabled ?? true,
            videoZoomLocal: Number(data.videoZoomLocal || 1.0),
            autoscoreCalibration: data.autoscoreCalibration || null
          });
        }
      } catch { /* ignore */ }
    };
    const loadAssets = async () => {
      try {
        const base = import.meta.env.VITE_API_URL;
        const [aRes, bRes] = await Promise.all([
          fetchWithAuth(`${base}/api/assets/avatars`),
          fetchWithAuth(`${base}/api/assets/banners`)
        ]);
        if (aRes?.ok) {
          const data = await aRes.json();
          if (Array.isArray(data.files)) setAvatarList(data.files);
        }
        if (bRes?.ok) {
          const data = await bRes.json();
          if (Array.isArray(data.files)) setBannerList(data.files);
        }
      } catch { /* ignore */ }
    };
    const loadHistory = async () => {
      try {
        const res = await fetchWithAuth(`${import.meta.env.VITE_API_URL}/api/me/history`);
        if (res?.ok) {
          const data = await res.json();
          if (Array.isArray(data)) setHistory(data);
        }
      } catch { /* ignore */ }
    };
    const loadActiveSeason = async () => {
      try {
        const res = await fetchWithAuth(`${import.meta.env.VITE_API_URL}/api/rating-season-active`);
        if (!res) return;
        if (!res.ok) {
          setActiveSeason(null);
          return;
        }
        const data = await res.json().catch(() => null);
        setActiveSeason(data);
      } catch {
        setActiveSeason(null);
      }
    };
    loadProfile();
    loadDevices();
    loadAssets();
    loadHistory();
    loadActiveSeason();
  }, []);

  useEffect(() => {
    const loadTrainingSessions = async () => {
      setTrainingLoading(true);
      setTrainingError('');
      try {
        const res = await fetchWithAuth(`${import.meta.env.VITE_API_URL}/api/training/sessions`);
        if (res?.ok) {
          const data = await res.json();
          setTrainingSessions(Array.isArray(data) ? data : []);
        } else {
          const err = await res?.json?.().catch(() => ({}));
          setTrainingError(err?.error || 'Errore nel recupero delle sessioni allenamento.');
        }
      } catch (err) {
        setTrainingError(err.message);
      } finally {
        setTrainingLoading(false);
      }
    };
    loadTrainingSessions();
  }, []);

  const trainingKpis = useMemo(() => computeTrainingKpis(trainingSessions), [trainingSessions]);

  const saveProfile = async (e) => {
    e.preventDefault();
    setError(''); setMessage('');
    try {
      const res = await fetchWithAuth(`${import.meta.env.VITE_API_URL}/api/me/profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile)
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Errore aggiornamento profilo');
      }
      const data = await res.json();
      setMessage('Profilo aggiornato');
      if (setUser) setUser(prev => prev ? { ...prev, nickname: data.nickname, profilePhoto: data.profilePhoto, profileBanner: data.profileBanner, layoutStyle: data.layoutStyle || 'beta00' } : prev);
    } catch (err) {
      setError(err.message);
    }
  };

  const saveDevices = async (e) => {
    e.preventDefault();
    setError(''); setMessage('');
    try {
      const res = await fetchWithAuth(`${import.meta.env.VITE_API_URL}/api/me/devices`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(devicePrefs)
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Errore salvataggio dispositivi');
      }
      lastSavedZoomRef.current = Number(devicePrefs.videoZoomLocal || 1);
      setMessage('Dispositivi salvati');
    } catch (err) {
      setError(err.message);
    }
  };

  // Zoom remoto camera disabilitato: usiamo solo zoom locale per utente.

  useEffect(() => {
    setCalibrationPoints(Array.isArray(devicePrefs?.autoscoreCalibration?.points) ? devicePrefs.autoscoreCalibration.points : []);
  }, [devicePrefs?.autoscoreCalibration]);

  devicePrefsRef.current = devicePrefs;

  useEffect(() => {
    if (!user?.id) return;
    if (activeTab !== 'profile') return;
    if (!devicePrefsLoadedRef.current) return;
    if (Number(devicePrefs.videoZoomLocal || 1) === lastSavedZoomRef.current) return;

    if (zoomAutosaveTimerRef.current) {
      window.clearTimeout(zoomAutosaveTimerRef.current);
    }

    zoomAutosaveTimerRef.current = window.setTimeout(async () => {
      try {
        const prefs = devicePrefsRef.current;
        const res = await fetchWithAuth(`${import.meta.env.VITE_API_URL}/api/me/devices`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(prefs)
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || 'Errore salvataggio zoom locale');
        }
        lastSavedZoomRef.current = Number(prefs.videoZoomLocal || 1);
      } catch {
        // keep silent to avoid noisy UX on slider movement
      }
    }, 500);

    return () => {
      if (zoomAutosaveTimerRef.current) {
        window.clearTimeout(zoomAutosaveTimerRef.current);
        zoomAutosaveTimerRef.current = null;
      }
    };
  }, [devicePrefs.videoZoomLocal, user?.id, activeTab]);

  // Keep hooks order stable: avoid early return before hook declarations.
  const baseUrl = import.meta.env.BASE_URL ? import.meta.env.BASE_URL.replace(/\/$/, '') : '';
  const avatarOptions = avatarList.length
    ? avatarList.map(f => f.startsWith('http') ? f : `${baseUrl}${f}`)
    : [
      'darts_avatar_1.png','darts_avatar_2.png','darts_avatar_3.png','darts_avatar_4.png',
      'darts_character_avatar_1.png','darts_character_avatar_2.png','darts_character_avatar_3.png','darts_character_avatar_4.png'
    ].map(f => `${baseUrl}/images/avatar/${f}`);
  const bannerOptions = bannerList.length
    ? bannerList.map(f => f.startsWith('http') ? f : `${baseUrl}${f}`)
    : [
      'darts_banner_1.png','darts_banner_2.png','darts_banner_3.png','darts_banner_4.png',
      'darts_banner_set2_1.png','darts_banner_set2_2.png','darts_banner_set2_3.png','darts_banner_set2_4.png'
    ].map(f => `${baseUrl}/images/banner/${f}`);

  const requestDevicePermissions = async (silent = false) => {
    if (!silent) {
      setError('');
      setMessage('Rilevazione dispositivi in corso...');
    }

    if (!navigator?.mediaDevices?.enumerateDevices) {
      if (!silent) setError('MediaDevices non supportato dal browser/app.');
      return;
    }

    try {
      // Enumerazione passiva: non apre stream, evita blocchi con webcam virtuali.
      const list = await navigator.mediaDevices.enumerateDevices();
      const audio = list.filter(d => d.kind === 'audioinput');
      const video = list.filter(d => d.kind === 'videoinput');
      setDevices({ audio, video });

      if (!silent) {
        setMessage(`Dispositivi rilevati: ${audio.length} microfoni, ${video.length} videocamere.`);
      }
    } catch (err) {
      if (!silent) {
        const reason = err?.message || err?.name || 'errore di enumerazione dispositivi';
        setError(`Impossibile leggere i dispositivi: ${reason}`);
      }
    }
  };

  const startPreview = async (silent = false) => {
    if (!silent) {
      setError(''); setMessage('');
    }
    try {
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach(t => t.stop());
      }
      const constraints = {
        video: devicePrefs.videoDeviceId ? { deviceId: devicePrefs.videoDeviceId } : true,
        audio: false
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      previewStreamRef.current = stream;
      if (previewRef.current) previewRef.current.srcObject = stream;
      if (!silent) setMessage('Anteprima avviata.');
    } catch (err) {
      if (!silent) setError(`Impossibile avviare anteprima: ${err.message}`);
    }
  };

  useEffect(() => () => {
    if (previewStreamRef.current) {
      previewStreamRef.current.getTracks().forEach(t => t.stop());
    }
    if (zoomAutosaveTimerRef.current) {
      window.clearTimeout(zoomAutosaveTimerRef.current);
      zoomAutosaveTimerRef.current = null;
    }
  }, []);

  // Non avviare automaticamente getUserMedia: evita prompt aggressivi/crash su webcam virtuali.
  useEffect(() => {
    if (autoInitRef.current) return;
    autoInitRef.current = true;
  }, []);


  const mapPointerToVisibleVideo = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect?.width || !rect?.height) return null;

    const videoEl = event.currentTarget?.querySelector('video') || previewRef.current;
    const videoW = Number(videoEl?.videoWidth) || 16;
    const videoH = Number(videoEl?.videoHeight) || 9;

    const containerRatio = rect.width / rect.height;
    const videoRatio = videoW / videoH;

    let renderW = rect.width;
    let renderH = rect.height;
    let offsetX = 0;
    let offsetY = 0;

    // object-contain mapping
    if (videoRatio > containerRatio) {
      renderW = rect.width;
      renderH = rect.width / videoRatio;
      offsetY = (rect.height - renderH) / 2;
    } else {
      renderH = rect.height;
      renderW = rect.height * videoRatio;
      offsetX = (rect.width - renderW) / 2;
    }

    const xPx = event.clientX - rect.left - offsetX;
    const yPx = event.clientY - rect.top - offsetY;
    if (xPx < 0 || yPx < 0 || xPx > renderW || yPx > renderH) return null;

    const x = Math.max(0, Math.min(1, xPx / renderW));
    const y = Math.max(0, Math.min(1, yPx / renderH));
    return {
      x,
      y,
      box: {
        offsetXRatio: offsetX / rect.width,
        offsetYRatio: offsetY / rect.height,
        renderWRatio: renderW / rect.width,
        renderHRatio: renderH / rect.height,
      }
    };
  };


  const handleCalibrationVideoClick = async (event) => {
    if (!calibrationMode) return;
    if (!previewStreamRef.current) {
      await startPreview(true);
      if (!previewStreamRef.current) return;
    }
    const mapped = mapPointerToVisibleVideo(event);
    if (!mapped) return;
    const { x, y, box } = mapped;
    if (box) setCalibrationBox(box);

    const step = CALIBRATION_WIZARD_STEPS[calibrationStepIndex] || CALIBRATION_WIZARD_STEPS[CALIBRATION_WIZARD_STEPS.length - 1];
    const nextPoints = (() => {
      const current = [...calibrationPoints];
      if (current.length > calibrationStepIndex) current[calibrationStepIndex] = { x, y, stepId: step.id };
      else current.push({ x, y, stepId: step.id });
      return current.slice(0, CALIBRATION_WIZARD_STEPS.length);
    })();

    setCalibrationPoints(nextPoints);
    setDevicePrefs((prev) => ({
      ...prev,
      autoscoreCalibration: {
        ...(prev.autoscoreCalibration || {}),
        points: nextPoints,
        updatedAt: new Date().toISOString(),
        source: 'profile-calibration-wizard'
      }
    }));

    setCalibrationStepIndex((idx) => Math.min(idx + 1, CALIBRATION_WIZARD_STEPS.length - 1));
  };

  const requiredCalibrationPoints = CALIBRATION_WIZARD_STEPS.filter((s) => s.required).length;
  const completedRequiredPoints = Math.min(calibrationPoints.length, requiredCalibrationPoints);
  const currentStep = CALIBRATION_WIZARD_STEPS[calibrationStepIndex];

  if (!user) return null;

  return (
    <div className={`max-w-6xl mx-auto px-3 sm:px-4 ${viewport.isShort ? 'py-2' : ''}`}>
      <h1 className="text-xl sm:text-2xl font-bold mb-4">Profilo utente</h1>
      <div className="flex flex-wrap gap-2 border-b border-gray-200 mb-4">
        <button
          type="button"
          onClick={() => setActiveTab('profile')}
          className={`px-3 py-2 text-sm rounded-t ${activeTab === 'profile' ? 'bg-white border border-gray-200 border-b-white' : 'bg-gray-100 text-gray-600'}`}
        >
          Profilo
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('training')}
          className={`px-3 py-2 text-sm rounded-t ${activeTab === 'training' ? 'bg-white border border-gray-200 border-b-white' : 'bg-gray-100 text-gray-600'}`}
        >
          Allenamenti
        </button>
      </div>
      {error && <div className="mb-3 text-red-600">{error}</div>}
      {message && <div className="mb-3 text-green-600">{message}</div>}
      {activeTab === 'profile' && (
        <>
          <div className={`grid ${viewport.isTablet || viewport.isDesktop ? 'lg:grid-cols-2' : 'grid-cols-1'} gap-4 sm:gap-6`}>
            <form onSubmit={saveProfile} className="bg-white rounded shadow p-4 space-y-3">
              <h2 className="font-semibold text-lg">Dati profilo</h2>
              <div>
                <label htmlFor="profile-f1" className="block text-sm font-semibold mb-1">Email</label>
                <input id="profile-f1" type="text" value={profile.email} disabled className="w-full border rounded px-3 py-2 bg-gray-100" />
              </div>
              <div>
                <label htmlFor="profile-f2" className="block text-sm font-semibold mb-1">Nickname</label>
                <input id="profile-f2"
                  type="text"
                  value={profile.nickname}
                  onChange={e => setProfile(prev => ({ ...prev, nickname: e.target.value }))}
                  className="w-full border rounded px-3 py-2"
                  required
                />
              </div>
              <div>
                <label htmlFor="profile-f3" className="block text-sm font-semibold mb-1">Foto profilo (URL)</label>
                <input id="profile-f3"
                  type="text"
                  value={profile.profilePhoto || ''}
                  onChange={e => setProfile(prev => ({ ...prev, profilePhoto: e.target.value }))}
                  className="w-full border rounded px-3 py-2"
                  placeholder="https://..."
                />
              </div>
              <div className="flex items-center gap-2 mb-3">
                <button
                  type="button"
                  onClick={() => setShowAvatarPicker(true)}
                  className="px-3 py-2 text-sm rounded bg-gray-200 hover:bg-gray-300"
                >
                  Scegli da galleria avatar
                </button>
                {profile.profilePhoto && (
                  <img src={profile.profilePhoto} alt="avatar" className="w-10 h-10 rounded-full object-cover border" />
                )}
              </div>
              {profile.profilePhoto && (
                <div className="mt-2">
                  <img src={profile.profilePhoto} alt="Preview" className="w-32 h-32 object-cover rounded-full border" />
                </div>
              )}
              <div className="mt-4">
                <label htmlFor="profile-f4" className="block text-sm font-semibold mb-1">Banner profilo (URL)</label>
                <input id="profile-f4"
                  type="text"
                  value={profile.profileBanner || ''}
                  onChange={e => setProfile(prev => ({ ...prev, profileBanner: e.target.value }))}
                  className="w-full border rounded px-3 py-2"
                  placeholder="https://..."
                />
              </div>
              <div className="flex items-center gap-2 mb-3">
                <button
                  type="button"
                  onClick={() => setShowBannerPicker(true)}
                  className="px-3 py-2 text-sm rounded bg-gray-200 hover:bg-gray-300"
                >
                  Scegli da galleria banner
                </button>
                {profile.profileBanner && (
                  <div className="text-xs text-gray-600 truncate max-w-xs">Selezionato</div>
                )}
              </div>
              {profile.profileBanner && (
                <div className="mt-2">
                  <img src={profile.profileBanner} alt="Preview banner" className="w-full max-w-md h-24 object-cover rounded border" />
                </div>
              )}
              <div className="mt-4">
                <label htmlFor="profile-f5" className="block text-sm font-semibold mb-1">Layout scoreboard preferito</label>
                <select id="profile-f5"
                  value={profile.layoutStyle}
                  onChange={e => setProfile(prev => ({ ...prev, layoutStyle: e.target.value }))}
                  className="w-full border rounded px-3 py-2"
                >
                  <option value="beta00">LayoutBeta0.0 (classico)</option>
                  <option value="beta01">LayoutBeta0.1 (dart board)</option>
                  <option value="dartscore">Layout Darts-Scoring</option>
                </select>
                <button
                  type="button"
                  className="mt-2 text-sm text-blue-600 underline"
                  onClick={() => setShowLayoutPreview(true)}
                >
                  Mostra anteprima layout
                </button>
              </div>
              <button type="submit" className="bg-green-600 text-white px-4 py-2 rounded">Salva profilo</button>
            </form>

            <form onSubmit={saveDevices} className="bg-white rounded shadow p-4 space-y-3">
              <h2 className="font-semibold text-lg">Impostazioni dispositivi</h2>
              <button
                type="button"
                className="text-sm text-blue-600 underline"
                onClick={() => requestDevicePermissions()}
              >
                Rileva dispositivi (richiede permessi)
              </button>
              <div className="flex items-center gap-3">
                <button type="button" className="text-sm text-blue-600 underline" onClick={() => startPreview()}>
                  Mostra anteprima cam
                </button>
                <div className="text-xs text-gray-500">(usa il dispositivo selezionato o default)</div>
              </div>
              <div>
                <label htmlFor="profile-f6" className="block text-sm font-semibold mb-1">Microfono</label>
                <select id="profile-f6"
                  value={devicePrefs.audioDeviceId}
                  onChange={e => setDevicePrefs(prev => ({ ...prev, audioDeviceId: e.target.value }))}
                  className="w-full border rounded px-3 py-2"
                >
                  <option value="">Default</option>
                  {devices.audio.map(d => (
                    <option key={d.deviceId} value={d.deviceId}>{d.label || d.deviceId}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="profile-f7" className="block text-sm font-semibold mb-1">Camera</label>
                <select id="profile-f7"
                  value={devicePrefs.videoDeviceId}
                  onChange={e => setDevicePrefs(prev => ({ ...prev, videoDeviceId: e.target.value }))}
                  className="w-full border rounded px-3 py-2"
                >
                  <option value="">Default</option>
                  {devices.video.map(d => (
                    <option key={d.deviceId} value={d.deviceId}>{d.label || d.deviceId}</option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={!devicePrefs.mutedByDefault}
                  onChange={e => setDevicePrefs(prev => ({ ...prev, mutedByDefault: !e.target.checked }))}
                  id="audioMuted"
                />
                <label htmlFor="audioMuted" className="text-sm">Audio attivo di default</label>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={devicePrefs.videoEnabled}
                  onChange={e => setDevicePrefs(prev => ({ ...prev, videoEnabled: e.target.checked }))}
                  id="videoEnabled"
                />
                <label htmlFor="videoEnabled" className="text-sm">Video attivo di default</label>
              </div>
              <div>
                <label htmlFor="profile-f8" className="block text-sm font-semibold mb-1">Risoluzione video preferita</label>
                <select id="profile-f8"
                  value={devicePrefs.videoResolution}
                  onChange={e => setDevicePrefs(prev => ({ ...prev, videoResolution: e.target.value }))}
                  className="w-full border rounded px-3 py-2"
                >
                  <option value="">Default</option>
                  <option value="640x480">640x480</option>
                  <option value="1280x720">1280x720</option>
                  <option value="1920x1080">1920x1080</option>
                </select>
              </div>
              <div>
                <label htmlFor="profile-f9" className="block text-sm font-semibold mb-1">Frame rate preferito</label>
                <input id="profile-f9"
                  type="number"
                  min={1}
                  max={120}
                  value={devicePrefs.videoFps}
                  onChange={e => setDevicePrefs(prev => ({ ...prev, videoFps: e.target.value }))}
                  className="w-full border rounded px-3 py-2"
                  placeholder="Default"
                />
              </div>
              <button type="submit" className="bg-blue-600 text-white px-4 py-2 rounded">Salva dispositivi</button>

              <div className="mt-3 border rounded p-3 bg-gray-50">
                <div className="text-sm font-semibold mb-2">Zoom digitale locale (solo tuo)</div>
                <div className="text-xs text-gray-600 mb-2">Valore: {Number(devicePrefs.videoZoomLocal || 1).toFixed(2)}x (max 6.00x)</div>
                <div className="mb-2">
                  <input
                    type="range"
                    min="1"
                    max="6"
                    step="0.05"
                    value={Number(devicePrefs.videoZoomLocal || 1)}
                    onChange={(e) => {
                      const z = Number(e.target.value);
                      setDevicePrefs(prev => ({ ...prev, videoZoomLocal: z }));
                      try { localStorage.setItem('videoZoomLocal', String(z)); } catch { /* ignore */ }
                    }}
                    className="w-full"
                  />
                </div>
                <div className="text-xs text-gray-500">
                  Questo zoom è personale e non modifica la camera degli altri utenti.
                </div>
              </div>

              <div className="mt-3">
                <div className="text-sm font-semibold mb-1">Anteprima video</div>
                <div
                  className="rounded border bg-black w-full max-w-xs overflow-hidden relative"
                  style={{ aspectRatio: '4 / 3' }}
                  onClick={handleCalibrationVideoClick}
                >
                  <video
                    ref={previewRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-contain bg-black"
                    style={{ transform: calibrationMode ? 'scale(1)' : `scale(${Number(devicePrefs.videoZoomLocal || 1)})`, transformOrigin: 'center center' }}
                  />
                  {calibrationPoints.map((p, idx) => (
                    <span
                      key={`${idx}-${p.x}-${p.y}`}
                      className="absolute w-3 h-3 rounded-full bg-red-500 border border-white"
                      style={{ left: `calc(${((calibrationBox.offsetXRatio + p.x * calibrationBox.renderWRatio) * 100).toFixed(3)}% - 6px)`, top: `calc(${((calibrationBox.offsetYRatio + p.y * calibrationBox.renderHRatio) * 100).toFixed(3)}% - 6px)` }}
                    />
                  ))}
                </div>
                <div className="mt-2 flex flex-wrap gap-2 items-center">
                  <button
                    type="button"
                    className="px-3 py-1 text-xs rounded bg-emerald-600 text-white hover:bg-emerald-700"
                    onClick={() => startPreview()}
                  >
                    Avvia cam
                  </button>
                  <button
                    type="button"
                    className={`px-3 py-1 text-xs rounded ${calibrationMode ? 'bg-blue-600 text-white' : 'bg-gray-200 hover:bg-gray-300 text-gray-800'}`}
                    onClick={() => {
                      const next = !calibrationMode;
                      setCalibrationMode(next);
                      setCalibrationFullscreen(next);
                      if (next) setCalibrationStepIndex(Math.min(calibrationPoints.length, CALIBRATION_WIZARD_STEPS.length - 1));
                    }}
                  >
                    Wizard calibrazione {calibrationMode ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    className="px-3 py-1 text-xs rounded bg-gray-200 hover:bg-gray-300 text-gray-800 disabled:opacity-50"
                    disabled={calibrationPoints.length === 0}
                    onClick={() => {
                      const next = calibrationPoints.slice(0, -1);
                      setCalibrationPoints(next);
                      setCalibrationStepIndex(Math.max(0, next.length));
                      setDevicePrefs((prev) => ({
                        ...prev,
                        autoscoreCalibration: next.length
                          ? { ...(prev.autoscoreCalibration || {}), points: next, updatedAt: new Date().toISOString(), source: 'profile-calibration-wizard' }
                          : null
                      }));
                    }}
                  >
                    Annulla ultimo punto
                  </button>
                  <button
                    type="button"
                    className="px-3 py-1 text-xs rounded bg-gray-200 hover:bg-gray-300 text-gray-800"
                    onClick={() => {
                      setCalibrationPoints([]);
                      setCalibrationStepIndex(0);
                      setDevicePrefs((prev) => ({ ...prev, autoscoreCalibration: null }));
                    }}
                  >
                    Reset calibrazione
                  </button>
                </div>
                <div className="text-xs text-gray-600 mt-2">
                  Punti richiesti: <strong>{completedRequiredPoints}/{requiredCalibrationPoints}</strong> • Totali: <strong>{calibrationPoints.length}</strong>
                </div>
                {calibrationMode && currentStep && (
                  <div className="mt-2 text-xs rounded border border-blue-200 bg-blue-50 p-2 text-blue-800">
                    <div className="mb-1"><strong>Durante la calibrazione:</strong> zoom locale disattivato e preview in cover per allineare click e marker.</div>
                    <div className="font-semibold">{currentStep.label}</div>
                    <div>{currentStep.hint}</div>
                    <div className="mt-1 text-blue-700">Clicca sul video nel punto indicato.</div>
                  </div>
                )}
                <ul className="mt-2 text-xs text-gray-500 list-disc pl-4 space-y-1">
                  {CALIBRATION_WIZARD_STEPS.map((step, idx) => (
                    <li key={step.id} className={idx < calibrationPoints.length ? 'text-green-700' : ''}>
                      {idx < calibrationPoints.length ? '✅ ' : '⬜ '}
                      {step.label}
                    </li>
                  ))}
                </ul>
                <div className="text-xs text-gray-500 mt-1">
                  Salva dispositivi per rendere persistente la calibrazione.
                </div>
              </div>

              {calibrationMode && calibrationFullscreen && (
                <div className="fixed inset-0 z-50 bg-black/90 p-4 sm:p-6 flex flex-col">
                  <div className="flex items-center justify-between mb-3 text-white">
                    <div>
                      <div className="text-sm font-semibold">Wizard calibrazione - Schermo intero</div>
                      <div className="text-xs opacity-80">{currentStep?.label} • {currentStep?.hint}</div>
                    </div>
                    <button
                      type="button"
                      className="px-3 py-2 rounded bg-white/20 hover:bg-white/30 text-white text-sm"
                      onClick={() => setCalibrationFullscreen(false)}
                    >
                      Chiudi fullscreen
                    </button>
                  </div>
                  <div className="relative flex-1 min-h-0 rounded border border-white/20 overflow-hidden" onClick={handleCalibrationVideoClick}>
                    <video
                      ref={previewRef}
                      autoPlay
                      playsInline
                      muted
                      className="w-full h-full object-contain bg-black"
                      style={{ transform: calibrationMode ? 'scale(1)' : `scale(${Number(devicePrefs.videoZoomLocal || 1)})`, transformOrigin: 'center center' }}
                    />
                    {calibrationPoints.map((pt, idx) => (
                      <span
                        key={`fs-${idx}-${pt.x}-${pt.y}`}
                        className="absolute w-4 h-4 rounded-full bg-red-500 border-2 border-white"
                        style={{ left: `calc(${((calibrationBox.offsetXRatio + pt.x * calibrationBox.renderWRatio) * 100).toFixed(3)}% - 8px)`, top: `calc(${((calibrationBox.offsetYRatio + pt.y * calibrationBox.renderHRatio) * 100).toFixed(3)}% - 8px)` }}
                      />
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2 text-white">
                    <button
                      type="button"
                      className="px-3 py-2 rounded bg-emerald-600 hover:bg-emerald-700 text-sm"
                      onClick={() => startPreview()}
                    >
                      Avvia cam
                    </button>
                    <button
                      type="button"
                      className="px-3 py-2 rounded bg-white/20 hover:bg-white/30 text-sm"
                      onClick={() => {
                        const next = calibrationPoints.slice(0, -1);
                        setCalibrationPoints(next);
                        setCalibrationStepIndex(Math.max(0, next.length));
                        setDevicePrefs((prev) => ({
                          ...prev,
                          autoscoreCalibration: next.length
                            ? { ...(prev.autoscoreCalibration || {}), points: next, updatedAt: new Date().toISOString(), source: 'profile-calibration-wizard' }
                            : null
                        }));
                      }}
                    >
                      Annulla ultimo
                    </button>
                    <button
                      type="button"
                      className="px-3 py-2 rounded bg-white/20 hover:bg-white/30 text-sm"
                      onClick={() => {
                        setCalibrationPoints([]);
                        setCalibrationStepIndex(0);
                        setDevicePrefs((prev) => ({ ...prev, autoscoreCalibration: null }));
                      }}
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      className="px-3 py-2 rounded bg-green-600 hover:bg-green-700 text-sm"
                      onClick={() => {
                        setCalibrationFullscreen(false);
                        setCalibrationMode(false);
                      }}
                    >
                      Fine wizard
                    </button>
                  </div>
                </div>
              )}
            </form>
          </div>

          <div className="mt-6 bg-white rounded shadow p-4">
            <h2 className="font-semibold text-lg mb-3">Rating & Stats Globali</h2>
            {rating || stats ? (
              <div className="grid md:grid-cols-3 gap-4 text-sm">
                <div className="bg-gray-50 rounded border p-3">
                  <div className="text-xs text-gray-500 uppercase mb-1">Rating</div>
                  <div>SR 501: <strong>{rating?.sr501?.toFixed?.(1) ?? rating?.sr501 ?? '1500'}</strong></div>
                  <div>SR 301: <strong>{rating?.sr301?.toFixed?.(1) ?? rating?.sr301 ?? '1500'}</strong></div>
                  <div>Match 501: {rating?.matches501 ?? 0}</div>
                  <div>Match 301: {rating?.matches301 ?? 0}</div>
                  <div>Rank Overall: {rating?.rankOverall ?? 'N/D'}</div>
                </div>
                <div className="bg-gray-50 rounded border p-3">
                  <div className="text-xs text-gray-500 uppercase mb-1">Stats</div>
                  <div>AVG: <strong>{stats?.avg ? stats.avg.toFixed(1) : 'N/D'}</strong></div>
                  <div>First 9: <strong>{stats?.first9 ? stats.first9.toFixed(1) : 'N/D'}</strong></div>
                  <div>Match giocati: {stats?.matches ?? 0}</div>
                </div>
                <div className="bg-gray-50 rounded border p-3">
                  <div className="text-xs text-gray-500 uppercase mb-1">Avatar & Banner</div>
                  <div className="flex items-center gap-2 mb-2">
                    {profile.profilePhoto && <img src={profile.profilePhoto} alt="avatar" className="w-10 h-10 rounded-full object-cover border" />}
                    <div className="text-xs text-gray-600 break-words">Avatar selezionato</div>
                  </div>
                  <div className="text-xs text-gray-600 break-words">Banner: {profile.profileBanner || '—'}</div>
                </div>
              </div>
            ) : (
              <p className="text-sm text-gray-600">Nessun dato rating/stats disponibile.</p>
            )}
          </div>

          <div className="mt-6 bg-white rounded shadow p-4">
            <h2 className="font-semibold text-lg mb-3">Season corrente</h2>
            {!activeSeason && (
              <p className="text-sm text-gray-600">Nessuna season attiva al momento.</p>
            )}
            {activeSeason && (
              <div className="grid md:grid-cols-3 gap-4 text-sm">
                <div className="bg-gray-50 rounded border p-3">
                  <div className="text-xs text-gray-500 uppercase mb-1">Info Season</div>
                  <div>Nome: <strong>{activeSeason.name || `Season #${activeSeason.id}`}</strong></div>
                  <div>
                    Inizio:{' '}
                    <strong>
                      {activeSeason.planned_start_date
                        ? activeSeason.planned_start_date
                        : (activeSeason.started_at
                            ? new Date(activeSeason.started_at).toLocaleDateString()
                            : 'N/D')}
                    </strong>
                  </div>
                  <div>
                    Durata:{' '}
                    <strong>
                      {activeSeason.duration_months
                        ? `${activeSeason.duration_months} mesi`
                        : 'N/D'}
                    </strong>
                  </div>
                  <div>Stato: <strong>{activeSeason.status}</strong></div>
                </div>
                <div className="bg-gray-50 rounded border p-3">
                  <div className="text-xs text-gray-500 uppercase mb-1">Rating Season</div>
                  {ratingSeason ? (
                    <>
                      <div>SR 501: <strong>{ratingSeason.sr501?.toFixed?.(1) ?? ratingSeason.sr501 ?? '1500'}</strong></div>
                      <div>SR 301: <strong>{ratingSeason.sr301?.toFixed?.(1) ?? ratingSeason.sr301 ?? '1500'}</strong></div>
                      <div>Match 501: {ratingSeason.matches501 ?? 0}</div>
                      <div>Match 301: {ratingSeason.matches301 ?? 0}</div>
                      <div>Rank Season: {ratingSeason.rankOverall ?? 'N/D'}</div>
                    </>
                  ) : (
                    <div className="text-xs text-gray-600">Ancora nessun rating di season.</div>
                  )}
                </div>
                <div className="bg-gray-50 rounded border p-3">
                  <div className="text-xs text-gray-500 uppercase mb-1">Stats Season</div>
                  {statsSeason ? (
                    <>
                      <div>AVG: <strong>{statsSeason.avg ? statsSeason.avg.toFixed(1) : 'N/D'}</strong></div>
                      <div>First 9: <strong>{statsSeason.first9 ? statsSeason.first9.toFixed(1) : 'N/D'}</strong></div>
                      <div>Match giocati: {statsSeason.matches ?? 0}</div>
                    </>
                  ) : (
                    <div className="text-xs text-gray-600">Ancora nessun match in questa season.</div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="mt-6 bg-white rounded shadow p-4">
            <h2 className="font-semibold text-lg mb-2">Andamento AVG nel tempo</h2>
            {history.length > 0 ? (
              <svg viewBox="0 0 100 40" className="w-full h-40">
                <polyline
                  fill="none"
                  stroke="#10b981"
                  strokeWidth="1.5"
                  points={
                    history
                      .slice()
                      .reverse()
                      .map((h, idx) => {
                        const x = (idx / Math.max(history.length - 1, 1)) * 100;
                        const val = typeof h.avg === 'number' ? h.avg : 0;
                        const clamped = Math.min(Math.max(val, 0), 180);
                        const y = 40 - (clamped / 180) * 35 - 2;
                        return `${x},${y}`;
                      })
                      .join(' ')
                  }
                />
                {history
                  .slice()
                  .reverse()
                  .map((h, idx) => {
                    const x = (idx / Math.max(history.length - 1, 1)) * 100;
                    const val = typeof h.avg === 'number' ? h.avg : 0;
                    const clamped = Math.min(Math.max(val, 0), 180);
                    const y = 40 - (clamped / 180) * 35 - 2;
                    return <circle key={idx} cx={x} cy={y} r="1.2" fill="#0ea5e9" />;
                  })}
              </svg>
            ) : (
              <p className="text-sm text-gray-600">Ancora nessun match registrato.</p>
            )}
            {history.length > 0 && (
              <div className="mt-3 text-xs text-gray-600 space-y-1 max-h-32 overflow-y-auto">
                {history.slice(0, 10).map((h, idx) => (
                  <div key={idx} className="flex justify-between border-b last:border-b-0 py-1">
                    <span>{new Date(h.match_date).toLocaleDateString()} ({h.mode || '501'})</span>
                    <span className="font-semibold">{h.avg ? h.avg.toFixed(1) : 'N/D'}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {showAvatarPicker && (
            <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
              <div className="bg-white rounded shadow-lg p-4 max-w-3xl w-full">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-semibold text-lg">Seleziona avatar</h3>
                  <button className="text-sm text-gray-500 hover:text-gray-700" onClick={() => setShowAvatarPicker(false)}>Chiudi</button>
                </div>
                <div className="grid grid-cols-4 gap-3 max-h-96 overflow-auto">
                  {avatarOptions.map(src => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => { setProfile(prev => ({ ...prev, profilePhoto: src })); setShowAvatarPicker(false); }}
                      className={`border rounded p-1 bg-white ${profile.profilePhoto === src ? 'border-lime-500 ring-2 ring-lime-500' : 'border-gray-200'}`}
                    >
                      <img src={src} alt="avatar" className="w-full h-20 object-cover rounded" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {showBannerPicker && (
            <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
              <div className="bg-white rounded shadow-lg p-4 max-w-4xl w-full">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-semibold text-lg">Seleziona banner</h3>
                  <button className="text-sm text-gray-500 hover:text-gray-700" onClick={() => setShowBannerPicker(false)}>Chiudi</button>
                </div>
                <div className="grid grid-cols-3 gap-3 max-h-96 overflow-auto">
                  {bannerOptions.map(src => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => { setProfile(prev => ({ ...prev, profileBanner: src })); setShowBannerPicker(false); }}
                      className={`border rounded p-1 bg-white ${profile.profileBanner === src ? 'border-lime-500 ring-2 ring-lime-500' : 'border-gray-200'}`}
                    >
                      <img src={src} alt="banner" className="w-full h-24 object-cover rounded" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {showLayoutPreview && (
            <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
              <div className="bg-white rounded shadow-lg p-5 max-w-4xl w-full">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-semibold text-lg">
                    Anteprima layout: {profile.layoutStyle === 'beta01'
                      ? 'LayoutBeta0.1 (dart board)'
                      : profile.layoutStyle === 'dartscore'
                        ? 'Layout Darts-Scoring'
                        : 'LayoutBeta0.0 (classico)'}
                  </h3>
                  <button className="text-sm text-gray-500 hover:text-gray-700" onClick={() => setShowLayoutPreview(false)}>Chiudi</button>
                </div>
                {profile.layoutStyle === 'beta01' ? (
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div className="border rounded-lg p-3 bg-slate-900 text-white shadow">
                      <div className="text-xs text-gray-400 uppercase mb-1">Giocatore A</div>
                      <div className="text-4xl font-extrabold text-lime-400">501</div>
                      <div className="mt-2 text-xs text-gray-300">Turno: 140 | Frecce: 3/3</div>
                      <div className="mt-2 flex gap-1">
                        <span className="px-2 py-1 bg-slate-700 rounded">T20</span>
                        <span className="px-2 py-1 bg-slate-700 rounded">T20</span>
                        <span className="px-2 py-1 bg-slate-700 rounded">D10</span>
                      </div>
                    </div>
                    <div className="border rounded-lg p-3 bg-slate-900 text-white shadow">
                      <div className="text-xs text-gray-400 uppercase mb-1">Giocatore B</div>
                      <div className="text-4xl font-extrabold text-lime-400">501</div>
                      <div className="mt-2 text-xs text-gray-300">Turno: 85 | Frecce: 2/3</div>
                      <div className="mt-2 flex gap-1">
                        <span className="px-2 py-1 bg-slate-700 rounded">T19</span>
                        <span className="px-2 py-1 bg-slate-700 rounded">T18</span>
                        <span className="px-2 py-1 bg-slate-700 rounded opacity-50">—</span>
                      </div>
                    </div>
                  </div>
                ) : profile.layoutStyle === 'dartscore' ? (
                  <div className="space-y-3">
                    <div className="grid md:grid-cols-[1fr_1.1fr_1fr] gap-3 text-sm">
                      <div className="rounded-xl bg-slate-900 text-white p-4 border border-slate-700 shadow-inner">
                        <div className="text-xs text-gray-400 uppercase mb-1">Player 1</div>
                        <div className="text-5xl font-extrabold text-amber-400">501</div>
                        <div className="mt-2 text-xs text-gray-300">Ultimo turno: 140 (60,60,20)</div>
                      </div>
                      <div className="rounded-xl bg-black text-white p-4 border-4 border-amber-500 shadow">
                        <div className="text-center text-sm text-gray-300 mb-2">Inquadratura / Board</div>
                        <div className="w-full h-32 bg-gradient-to-b from-slate-800 to-slate-950 rounded-lg" />
                      </div>
                      <div className="rounded-xl bg-slate-900 text-white p-4 border border-slate-700 shadow-inner">
                        <div className="text-xs text-gray-400 uppercase mb-1 text-right">Player 2</div>
                        <div className="text-5xl font-extrabold text-amber-400 text-right">501</div>
                        <div className="mt-2 text-xs text-gray-300 text-right">Ultimo turno: 85 (57,28,-)</div>
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-950 border border-slate-800 p-3 text-xs text-gray-200">
                      Tastiera 1-20 + Miss/S-Bull/Bull sotto al video
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div className="border rounded-lg p-3 bg-gray-900 text-white shadow">
                      <div className="text-xs text-gray-400 uppercase mb-1">Giocatore A</div>
                      <div className="text-5xl font-extrabold text-lime-400">501</div>
                      <div className="mt-2 text-xs text-gray-300">Ultimo punteggio: 140</div>
                      <div className="mt-2 flex gap-1">
                        <span className="px-2 py-1 bg-gray-800 rounded">60</span>
                        <span className="px-2 py-1 bg-gray-800 rounded">60</span>
                        <span className="px-2 py-1 bg-gray-800 rounded">20</span>
                      </div>
                    </div>
                    <div className="border rounded-lg p-3 bg-gray-900 text-white shadow">
                      <div className="text-xs text-gray-400 uppercase mb-1">Giocatore B</div>
                      <div className="text-5xl font-extrabold text-lime-400">501</div>
                      <div className="mt-2 text-xs text-gray-300">Ultimo punteggio: 85</div>
                      <div className="mt-2 flex gap-1">
                        <span className="px-2 py-1 bg-gray-800 rounded">57</span>
                        <span className="px-2 py-1 bg-gray-800 rounded">28</span>
                        <span className="px-2 py-1 bg-gray-800 rounded opacity-50">—</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {activeTab === 'training' && (
        <div className="space-y-6">
          <div className="bg-white rounded shadow p-4">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <h2 className="font-semibold text-lg">KPI Allenamenti</h2>
              <div className="text-xs text-gray-500">
                Ultima sessione: {formatDateTime(trainingKpis.lastSessionAt)}
              </div>
            </div>
            {trainingError && <div className="text-sm text-red-600 mb-2">{trainingError}</div>}
            {trainingLoading ? (
              <div className="text-sm text-gray-500">Caricamento KPI...</div>
            ) : (
              <div className="grid md:grid-cols-3 gap-3 text-sm">
                <div className="bg-gray-50 rounded border p-3">
                  <div className="text-xs text-gray-500 uppercase mb-1">Sessioni</div>
                  <div>Totali: <strong>{trainingKpis.totalSessions}</strong></div>
                  <div>Completate: {trainingKpis.completedSessions}</div>
                  <div>In corso: {trainingKpis.inProgressSessions}</div>
                  <div>Abbandonate: {trainingKpis.abandonedSessions}</div>
                  <div>Completamento: {formatPercent(trainingKpis.completionRate)}</div>
                </div>
                <div className="bg-gray-50 rounded border p-3">
                  <div className="text-xs text-gray-500 uppercase mb-1">Frecce & Colpi</div>
                  <div>Frecce totali: <strong>{trainingKpis.totalDarts}</strong></div>
                  <div>Colpi utili: {trainingKpis.totalHits}</div>
                  <div>Miss: {trainingKpis.totalMisses}</div>
                  <div>Hit rate: {formatPercent(trainingKpis.hitRate)}</div>
                  <div>Media frecce/sessione: {Number.isFinite(trainingKpis.avgDartsPerSession) ? trainingKpis.avgDartsPerSession.toFixed(1) : 'N/D'}</div>
                  <div>Media colpi/sessione: {Number.isFinite(trainingKpis.avgHitsPerSession) ? trainingKpis.avgHitsPerSession.toFixed(1) : 'N/D'}</div>
                </div>
                <div className="bg-gray-50 rounded border p-3">
                  <div className="text-xs text-gray-500 uppercase mb-1">Segni</div>
                  <div>Singoli: {trainingKpis.singles}</div>
                  <div>Doppi: {trainingKpis.doubles}</div>
                  <div>Tripli: {trainingKpis.triples}</div>
                  <div>Bull singoli: {trainingKpis.bullSingles}</div>
                  <div>Bull doppi: {trainingKpis.bullDoubles}</div>
                </div>
                <div className="bg-gray-50 rounded border p-3">
                  <div className="text-xs text-gray-500 uppercase mb-1">Checkout</div>
                  <div>Tentativi: <strong>{trainingKpis.checkoutAttempts}</strong></div>
                  <div>Riusciti: {trainingKpis.checkoutSuccess}</div>
                  <div>Successo: {formatPercent(trainingKpis.checkoutRate)}</div>
                  <div>121 tentativi: {trainingKpis.checkout121Attempts}</div>
                  <div>121 riusciti: {trainingKpis.checkout121Success}</div>
                  <div>121 success: {formatPercent(trainingKpis.checkout121Rate)}</div>
                </div>
              </div>
            )}
            {!trainingLoading && trainingKpis.totalSessions === 0 && (
              <div className="text-xs text-gray-500 mt-3">
                Nessuna sessione registrata: i KPI si popolano quando salvi i risultati delle sessioni.
              </div>
            )}
          </div>

          <div className="bg-white rounded shadow p-4">
            <h2 className="font-semibold text-lg mb-3">Dettaglio per routine</h2>
            {trainingLoading ? (
              <div className="text-sm text-gray-500">Caricamento routine...</div>
            ) : trainingKpis.routines.length === 0 ? (
              <div className="text-sm text-gray-500">Nessuna routine ancora avviata.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="text-left text-xs text-gray-500 uppercase border-b">
                    <tr>
                      <th className="py-2 pr-4">Routine</th>
                      <th className="py-2 pr-4">Sessioni</th>
                      <th className="py-2 pr-4">Completate</th>
                      <th className="py-2 pr-4">In corso</th>
                      <th className="py-2 pr-4">Abbandonate</th>
                      <th className="py-2 pr-4">Completamento</th>
                      <th className="py-2 pr-4">Ultima</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trainingKpis.routines.map((routine) => (
                      <tr key={routine.id} className="border-b last:border-b-0">
                        <td className="py-2 pr-4 font-semibold text-gray-900">{routine.title}</td>
                        <td className="py-2 pr-4">{routine.sessions}</td>
                        <td className="py-2 pr-4">{routine.completed}</td>
                        <td className="py-2 pr-4">{routine.inProgress}</td>
                        <td className="py-2 pr-4">{routine.abandoned}</td>
                        <td className="py-2 pr-4">{formatPercent(routine.completionRate)}</td>
                        <td className="py-2 pr-4 text-xs text-gray-500">{formatDateTime(routine.lastAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
