import { fetchWithAuth } from '../utils/fetchWithAuth';
import React, { useEffect, useState } from 'react';

const API_URL = import.meta.env.VITE_API_URL;
const API_BASE = API_URL.endsWith('/api') ? API_URL : `${API_URL}/api`;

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
