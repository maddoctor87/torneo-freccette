import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { fetchWithAuth } from '../utils/fetchWithAuth';

const API_URL = import.meta.env.VITE_API_URL;
const API_ROOT = API_URL.endsWith('/api') ? API_URL : `${API_URL}/api`;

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

const buildSectionData = (section, existing) => {
  const entries = Array.isArray(existing?.entries) ? existing.entries : [];
  if (section.type === 'clock') {
    const dartsPerTarget = Number(section.dartsPerTarget) || 1;
    const targets = Array.isArray(section.targets) ? section.targets : [];
    return {
      id: section.id,
      entries: (section.targets || []).map((target) => {
        const found = findEntry(entries, target) || {};
        if (dartsPerTarget === 1) {
          return {
            target,
            dartsUsed: found.dartsUsed ?? '',
            targetType: section.targetType || null
          };
        }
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
        return {
          target: key,
          label: target?.label ?? String(key),
          misses: found.misses ?? '',
          singles: found.singles ?? '',
          doubles: found.doubles ?? '',
          triples: found.triples ?? ''
        };
      })
    };
  }

  if (section.type === 'target-volume') {
    const key = section.target ?? section.id;
    const found = findEntry(entries, key) || {};
    return {
      id: section.id,
      entries: [{
        target: key,
        label: section.title,
        misses: found.misses ?? '',
        singles: found.singles ?? '',
        doubles: found.doubles ?? '',
        triples: found.triples ?? ''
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

const sanitizeFormData = (formData) => {
  const sections = (formData?.sections || []).map((section) => {
    const entries = (section.entries || []).map((entry) => {
      const clean = { ...entry };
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
  const [message, setMessage] = useState('');

  useEffect(() => {
    const loadSession = async () => {
      setLoading(true);
      setError('');
      try {
        const res = await fetchWithAuth(`${API_ROOT}/training/sessions/${sessionId}`);
        if (!res?.ok) {
          const data = await res?.json?.().catch(() => ({}));
          throw new Error(data?.error || 'Sessione non trovata.');
        }
        const sessionData = await res.json();
        setSession(sessionData);
        setStatus(sessionData.status || 'in_progress');

        const routineRes = await fetchWithAuth(`${API_ROOT}/training/routines/${sessionData.routineId}`);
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

  const updateEntryMark = (sectionId, entryIndex, dartIndex, value) => {
    setFormData((prev) => {
      if (!prev) return prev;
      const sections = prev.sections.map((section) => {
        if (section.id !== sectionId) return section;
        const entries = section.entries.map((entry, idx) => {
          if (idx !== entryIndex) return entry;
          const marks = Array.isArray(entry.marks) ? [...entry.marks] : [];
          marks[dartIndex] = value === '' ? '' : Number(value);
          return { ...entry, marks };
        });
        return { ...section, entries };
      });
      return { ...prev, sections };
    });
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

  const handleSave = async (nextStatus) => {
    if (!formData || !session) return;
    setSaving(true);
    setError('');
    setMessage('');
    const payloadStatus = nextStatus || status;
    const payloadData = sanitizeFormData(formData);
    try {
      const res = await fetchWithAuth(`${API_ROOT}/training/sessions/${session.id}`, {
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
      setFormData(updated.data || payloadData);
      setMessage('Sessione salvata.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const sectionViews = useMemo(() => {
    if (!routine || !formData) return [];
    return (routine.sections || []).map((section) => {
      const dataSection = formData.sections.find((s) => s.id === section.id);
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
        {message && <div className="text-green-600 text-sm">{message}</div>}
        {error && <div className="text-red-600 text-sm">{error}</div>}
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
                        ? 'Segna Hit/Miss per ognuno dei 3 tiri su ogni numero.'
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

        if (section.type === 'score') {
          const expectedDarts = (Number(section.visits) || 1) * 3;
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
                        {['misses', 'singles', 'doubles', 'triples'].map((field) => (
                          <td key={field} className="py-2 pr-4">
                            <input
                              type="number"
                              min={0}
                              value={entry[field]}
                              onChange={(e) => updateEntryField(section.id, entryIndex, field, e.target.value)}
                              className="w-24 border rounded px-2 py-1"
                              placeholder="0"
                            />
                          </td>
                        ))}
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
          const isBull = String(entry.target).toLowerCase().includes('bull');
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
                  <label className="block text-xs text-gray-500 uppercase mb-1">Miss</label>
                  <input
                    type="number"
                    min={0}
                    value={entry.misses}
                    onChange={(e) => updateEntryField(section.id, 0, 'misses', e.target.value)}
                    className="w-full border rounded px-2 py-1"
                    placeholder="0"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 uppercase mb-1">Singoli</label>
                  <input
                    type="number"
                    min={0}
                    value={entry.singles}
                    onChange={(e) => updateEntryField(section.id, 0, 'singles', e.target.value)}
                    className="w-full border rounded px-2 py-1"
                    placeholder="0"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 uppercase mb-1">Doppi</label>
                  <input
                    type="number"
                    min={0}
                    value={entry.doubles}
                    onChange={(e) => updateEntryField(section.id, 0, 'doubles', e.target.value)}
                    className="w-full border rounded px-2 py-1"
                    placeholder="0"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 uppercase mb-1">Tripli</label>
                  <input
                    type="number"
                    min={0}
                    value={entry.triples}
                    onChange={(e) => updateEntryField(section.id, 0, 'triples', e.target.value)}
                    className="w-full border rounded px-2 py-1"
                    placeholder="0"
                    disabled={isBull}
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
