import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchWithAuth } from '../utils/fetchWithAuth';

const API_URL = import.meta.env.VITE_API_URL;
const API_ROOT = API_URL.endsWith('/api') ? API_URL : `${API_URL}/api`;

const STATUS_LABELS = {
  in_progress: 'In corso',
  completed: 'Completata',
  abandoned: 'Abbandonata'
};

function TrainingSessions({ user }) {
  const [routines, setRoutines] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [loadingRoutines, setLoadingRoutines] = useState(true);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [error, setError] = useState('');
  const [creatingId, setCreatingId] = useState(null);

  const sortedSessions = useMemo(() => (
    [...sessions].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
  ), [sessions]);

  useEffect(() => {
    const loadRoutines = async () => {
      setLoadingRoutines(true);
      try {
        const res = await fetchWithAuth(`${API_ROOT}/training/routines`);
        if (!res?.ok) throw new Error('Errore nel caricamento delle routine.');
        const data = await res.json();
        setRoutines(data || []);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoadingRoutines(false);
      }
    };
    loadRoutines();
  }, []);

  useEffect(() => {
    const loadSessions = async () => {
      setLoadingSessions(true);
      try {
        const res = await fetchWithAuth(`${API_ROOT}/training/sessions`);
        if (!res?.ok) throw new Error('Errore nel caricamento delle sessioni.');
        const data = await res.json();
        setSessions(data || []);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoadingSessions(false);
      }
    };
    loadSessions();
  }, []);

  const handleCreateSession = async (routineId) => {
    if (!routineId) return;
    setCreatingId(routineId);
    setError('');
    try {
      const res = await fetchWithAuth(`${API_ROOT}/training/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ routineId })
      });
      if (!res?.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Errore creazione sessione.');
      }
      const created = await res.json();
      setSessions((prev) => [created, ...prev]);
    } catch (err) {
      setError(err.message);
    } finally {
      setCreatingId(null);
    }
  };

  if (!user) return null;

  return (
    <div className="container mx-auto px-4 py-6 flex flex-col gap-6">
      <div className="bg-white rounded-xl shadow p-6">
        <h1 className="text-2xl font-bold text-gray-900 mb-1">Sessione allenamento</h1>
        <p className="text-gray-600">Seleziona una routine per iniziare un nuovo allenamento.</p>
        {error && (
          <div className="mt-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">
            {error}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl shadow p-6">
          <h2 className="text-xl font-semibold text-gray-900 mb-4">Routine disponibili</h2>
          {loadingRoutines ? (
            <div className="text-gray-500">Caricamento routine...</div>
          ) : routines.length === 0 ? (
            <div className="text-gray-500">Nessuna routine disponibile.</div>
          ) : (
            <div className="space-y-4">
              {routines.map((routine) => (
                <div key={routine.id} className="border rounded-lg p-4 flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-semibold text-gray-900">{routine.title}</h3>
                      <p className="text-sm text-gray-600">{routine.description}</p>
                      <p className="text-xs text-gray-500 mt-1">Sezioni: {routine.sectionCount}</p>
                    </div>
                    <button
                      className="bg-green-600 hover:bg-green-700 text-white px-3 py-2 rounded-lg text-sm shadow disabled:opacity-60"
                      disabled={creatingId === routine.id}
                      onClick={() => handleCreateSession(routine.id)}
                    >
                      {creatingId === routine.id ? 'Creo...' : 'Avvia'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl shadow p-6">
          <h2 className="text-xl font-semibold text-gray-900 mb-4">Sessioni recenti</h2>
          {loadingSessions ? (
            <div className="text-gray-500">Caricamento sessioni...</div>
          ) : sortedSessions.length === 0 ? (
            <div className="text-gray-500">Nessuna sessione registrata.</div>
          ) : (
            <div className="space-y-3">
              {sortedSessions.map((session) => (
                <div key={session.id} className="border rounded-lg p-4 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="font-semibold text-gray-900">{session.routineTitle}</h3>
                      <p className="text-xs text-gray-500">
                        {new Date(session.createdAt).toLocaleString('it-IT')}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs px-2 py-1 rounded-full bg-gray-100 text-gray-700">
                        {STATUS_LABELS[session.status] || session.status}
                      </span>
                      <Link
                        to={`/training/${session.id}`}
                        className="text-xs text-blue-600 underline"
                      >
                        Apri
                      </Link>
                    </div>
                  </div>
                  <div className="text-xs text-gray-500 break-all">
                    ID: {session.id}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default TrainingSessions;
