import { fetchWithAuth } from '../utils/fetchWithAuth';
import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';

const API_URL = import.meta.env.VITE_API_URL;
const API_BASE = API_URL.endsWith('/api') ? API_URL : `${API_URL}/api`;

function AdminDashboard({ user }) {
  const [users, setUsers] = useState([]);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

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

  if (!user) return <Navigate to="/login" replace />;

  return (
    <div className="container mx-auto px-4 py-6">
      <h1 className="text-3xl font-bold mb-4">Dashboard Admin</h1>
      <p className="text-lg mb-6">Benvenuto nella dashboard amministrativa.</p>

      {error && <p className="text-red-500">{error}</p>}
      {successMessage && <p className="text-green-500">{successMessage}</p>}
      {infoMsg && <div className="mt-2 text-green-700">{infoMsg}</div>}
      {errorMsg && <div className="mt-2 text-red-700">{errorMsg}</div>}

      <h2 className="text-2xl font-bold mb-4">Gestione Utenti</h2>
      <table className="table-auto w-full border-collapse border border-gray-300">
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
  );
}

export default AdminDashboard;
