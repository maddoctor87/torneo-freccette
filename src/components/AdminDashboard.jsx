import { fetchWithAuth } from '../utils/fetchWithAuth';
import { API_BASE_URL } from '../config/apiConfig';
import React, { useEffect, useRef, useState } from 'react';

const API_BASE = API_BASE_URL.endsWith('/api') ? API_BASE_URL : `${API_BASE_URL}/api`;
const BOARD_ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
const BOARD_SEG_DEG = 360 / BOARD_ORDER.length;
const BOARD_CONIC = `conic-gradient(from -99deg, ${BOARD_ORDER.map((_, i) => {
  const start = (i * BOARD_SEG_DEG).toFixed(2);
  const end = ((i + 1) * BOARD_SEG_DEG).toFixed(2);
  return `${i % 2 === 0 ? '#f9fafb' : '#111827'} ${start}deg ${end}deg`;
}).join(', ')})`;

const isValidCorrectionNote = (note, predictedCode, expectedCode) => {
  const clean = (note || '').trim().toUpperCase();
  const pred = (predictedCode || '').trim().toUpperCase();
  const exp = (expectedCode || '').trim().toUpperCase();
  const m = clean.match(/^PRED\s+([A-Z0-9]+)\s+ATTESO\s+([A-Z0-9]+)(\s*-\s*.*)?$/);
  if (!m) return false;
  return m[1] === pred && m[2] === exp;
};

const boardCodeFromPoint = (x, y, options = {}) => {
  const center = 0.5;
  const rDoubleOuter = 132 / 320;
  const rDoubleInner = 118 / 320;
  const rTripleOuter = 92 / 320;
  const rTripleInner = 78 / 320;
  const rSBull = options.clickAssist ? 25 / 320 : 20 / 320;
  const rDBull = options.clickAssist ? 13 / 320 : 9 / 320;
  const dx = x - center;
  const dy = y - center;
  const r = Math.sqrt(dx * dx + dy * dy);
  if (r > rDoubleOuter) return 'M';
  if (r <= rDBull) return 'DB';
  if (r <= rSBull) return 'SB';
  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const fromTop = (angleDeg + 90 + 360) % 360;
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
  const [labBorderline, setLabBorderline] = useState(false);
  const [labBusy, setLabBusy] = useState(false);
  const [labDetection, setLabDetection] = useState(null);
  const [labVideoReady, setLabVideoReady] = useState(false);
  const [labAutoSave, setLabAutoSave] = useState(true);
  const [labCorrectionMode, setLabCorrectionMode] = useState(false);
  const [labLastFrame, setLabLastFrame] = useState('');
  const [labTurnShots, setLabTurnShots] = useState([]);
  const [labPendingTurnReset, setLabPendingTurnReset] = useState(false);
  const labVideoRef = useRef(null);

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

  const handleLabSaveFrame = async (imageBase64, predictedCode = null, confidence = null) => {
    const note = [labNote?.trim(), labBorderline ? '[borderline]' : ''].filter(Boolean).join(' ');
    const res = await fetchWithAuth(`${API_BASE}/training/autoscore/capture-frame`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64,
        expectedCode: labExpected.trim() || null,
        predictedCode,
        confidence,
        note: note || null
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Errore salvataggio frame');
    return data;
  };

  const resetLabTurn = () => {
    setLabTurnShots([]);
    setLabPendingTurnReset(false);
    setLabDetection(null);
    setLabExpected('');
    setLabNote('');
    setLabBorderline(false);
    setLabCorrectionMode(false);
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
      if (!detectData?.found) {
        setLabDetection(null);
        if (labAutoSave) {
          await handleLabSaveFrame(imageBase64, null, 0);
          setLabInfo('Nessuna detection, frame salvato per retrain.');
        } else {
          setLabInfo('Nessuna detection.');
        }
        return;
      }
      const predictedCode = boardCodeFromPoint(Number(detectData.x), Number(detectData.y));
      setLabDetection({
        ...detectData,
        predictedCode,
      });

      let nextCount = 0;
      setLabTurnShots((prev) => {
        const next = [...prev, predictedCode].slice(0, 3);
        nextCount = next.length;
        return next;
      });

      if (labAutoSave) {
        await handleLabSaveFrame(imageBase64, predictedCode, Number(detectData.confidence || 0));
      }

      if (nextCount >= 3) {
        setLabPendingTurnReset(true);
        setLabInfo(`3° dardo: ${predictedCode}. Conferma o correggi, poi reset turno.`);
      } else {
        setLabInfo(`Dardo ${nextCount}/3: ${predictedCode}`);
      }
    } catch (err) {
      setLabError(err.message || 'Errore laboratorio YOLO');
    } finally {
      setLabBusy(false);
    }
  };

  const handleBoardClick = (evt) => {
    const rect = evt.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (evt.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (evt.clientY - rect.top) / rect.height));
    setLabExpected(boardCodeFromPoint(x, y, { clickAssist: true }));
  };

  const handleLabSaveCorrection = async () => {
    if (!labLastFrame) return setLabError('Nessun frame da correggere. Fai prima Rileva YOLO.');
    if (!labExpected.trim()) return setLabError('Inserisci Atteso prima di salvare la correzione.');
    if (!isValidCorrectionNote(labNote, labDetection?.predictedCode, labExpected)) {
      return setLabError(`Formato nota non valido. Usa: "pred ${labDetection?.predictedCode || 'S20I'} atteso ${labExpected.trim().toUpperCase()} - dettaglio"`);
    }
    setLabBusy(true);
    setLabError('');
    try {
      await handleLabSaveFrame(labLastFrame, labDetection?.predictedCode || null, Number(labDetection?.confidence || 0));
      setLabInfo(labPendingTurnReset ? 'Correzione salvata. Turno resettato.' : 'Correzione salvata.');
      setLabCorrectionMode(false);
      if (labPendingTurnReset) resetLabTurn();
    } catch (err) {
      setLabError(err.message || 'Errore salvataggio correzione');
    } finally {
      setLabBusy(false);
    }
  };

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
          <button onClick={() => setLabCorrectionMode(true)} disabled={!labDetection?.found} className="bg-amber-600 hover:bg-amber-700 text-white px-3 py-2 rounded disabled:opacity-50">Rilevamento sbagliato</button>
          {labPendingTurnReset && (
            <button onClick={resetLabTurn} className="bg-emerald-700 hover:bg-emerald-800 text-white px-3 py-2 rounded">Conferma e reset turno</button>
          )}
          {!labPendingTurnReset && <button onClick={resetLabTurn} className="bg-gray-700 hover:bg-gray-800 text-white px-3 py-2 rounded">Reset turno</button>}
          <label className="text-sm inline-flex items-center gap-2 px-2"><input type="checkbox" checked={labAutoSave} onChange={(e) => setLabAutoSave(e.target.checked)} /> Auto-save frame</label>
          <label className="text-sm inline-flex items-center gap-2 px-2"><input type="checkbox" checked={labBorderline} onChange={(e) => setLabBorderline(e.target.checked)} /> Borderline</label>
        </div>
        <div className="mb-3 text-sm text-gray-700">Turno: <b>{labTurnShots.length}/3</b> {labTurnShots.length > 0 && <>• Colpi: {labTurnShots.join(' · ')}</>} {labPendingTurnReset && <span className="text-amber-700 font-semibold">• In attesa di conferma/correzione</span>}</div>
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
          </div>
          <div>
            <div
              className="relative w-full max-w-sm aspect-square rounded-full border-4 border-gray-900 mx-auto cursor-crosshair overflow-visible"
              onClick={handleBoardClick}
              title="Click per impostare atteso"
              style={{ background: BOARD_CONIC }}
            >
              <svg className="absolute inset-0 w-full h-full" viewBox="0 0 100 100" aria-hidden="true">
                {Array.from({ length: 20 }).map((_, i) => {
                  const a = ((-99 + i * BOARD_SEG_DEG) * Math.PI) / 180;
                  const x2 = 50 + Math.cos(a) * 50;
                  const y2 = 50 + Math.sin(a) * 50;
                  return <line key={`spoke-${i}`} x1="50" y1="50" x2={x2} y2={y2} stroke="#111827" strokeWidth="0.35" />;
                })}
              </svg>

              {/* Fascia DOPPI (leggermente più stretta) */}
              <div
                className="absolute inset-0 rounded-full pointer-events-none"
                style={{
                  background:
                    'radial-gradient(circle at center, transparent 0 8.8%, rgba(16,185,129,0.34) 8.8% 21.8%, transparent 21.8% 100%)'
                }}
              />
              <div className="absolute inset-[8.8%] rounded-full border-[6px] border-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.8)]" />
              <div className="absolute inset-[21.8%] rounded-full border-[4px] border-emerald-400" />

              {/* Fascia TRIPLI (divisione tra single interno e single esterno, leggermente più stretta) */}
              <div
                className="absolute inset-0 rounded-full pointer-events-none"
                style={{
                  background:
                    'radial-gradient(circle at center, transparent 0 35.8%, rgba(217,70,239,0.35) 35.8% 42.8%, transparent 42.8% 100%)'
                }}
              />
              <div className="absolute inset-[35.8%] rounded-full border-[7px] border-fuchsia-500 shadow-[0_0_14px_rgba(217,70,239,0.9)]" />
              <div className="absolute inset-[46.8%] rounded-full border-4 border-red-600 bg-green-700" />
              <div className="absolute inset-[48.5%] rounded-full border-2 border-gray-900 bg-red-600" />

              {BOARD_ORDER.map((n, i) => {
                const a = ((-90 + i * BOARD_SEG_DEG) * Math.PI) / 180;
                const r = 47;
                return (
                  <span
                    key={`n-${n}`}
                    className="absolute text-[10px] font-bold text-black bg-white/80 px-1 rounded -translate-x-1/2 -translate-y-1/2"
                    style={{ left: `${50 + Math.cos(a) * r}%`, top: `${50 + Math.sin(a) * r}%` }}
                  >
                    {n}
                  </span>
                );
              })}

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
                  <input value={labExpected} onChange={(e) => setLabExpected(e.target.value.toUpperCase())} placeholder="Atteso es. S20" className="border rounded px-2 py-1" />
                  <input value={labNote} onChange={(e) => setLabNote(e.target.value)} placeholder={`pred ${labDetection?.predictedCode || 'S20I'} atteso ${labExpected || 'S20'} - nota`} className="border rounded px-2 py-1" />
                </div>
                <p className="text-xs text-gray-600">Formato nota obbligatorio: <b>pred CODICE atteso CODICE - dettaglio</b></p>
                <button onClick={handleLabSaveCorrection} disabled={labBusy} className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 rounded disabled:opacity-50">
                  Salva correzione
                </button>
              </div>
            )}
            <div className="mt-2 text-sm text-gray-700">
              <div>Predetto: <b>{labDetection?.predictedCode || '-'}</b></div>
              <div>Confidence: <b>{labDetection?.confidence ? Number(labDetection.confidence).toFixed(3) : '-'}</b></div>
              <div>Provider: <b>{labDetection?.provider || '-'}</b></div>
            </div>
          </div>
        </div>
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
