import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { API_ENDPOINTS, getApiUrl } from '../config/apiConfig';
import AuthCard from './AuthCard';

export default function ResetPasswordForm() {
  const [searchParams] = useSearchParams();
  const [token, setToken] = useState(searchParams.get('token') || '');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');

    if (!token.trim() || !password.trim()) {
      return setError('Inserisci token e nuova password.');
    }

    try {
      const res = await fetch(getApiUrl(API_ENDPOINTS.RESET_PASSWORD), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token.trim(), password: password.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Errore reset password.');
      setMessage(data?.message || 'Password aggiornata.');
      setTimeout(() => navigate('/login'), 1200);
    } catch (err) {
      setError(err.message || 'Errore reset password.');
    }
  };

  return (
    <AuthCard title="Imposta nuova password" error={error}>
      <form onSubmit={handleSubmit}>
        <div className="mb-4">
          <label htmlFor="resetpasswordform-f1" className="block text-sm font-medium text-gray-700">Token reset</label>
          <input id="resetpasswordform-f1"
            type="text"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm"
            required
          />
        </div>
        <div className="mb-4">
          <label htmlFor="resetpasswordform-f2" className="block text-sm font-medium text-gray-700">Nuova password</label>
          <input id="resetpasswordform-f2"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm"
            required
          />
        </div>
        <button type="submit" className="w-full bg-indigo-500 hover:bg-indigo-600 text-white py-2 px-4 rounded-md">
          Aggiorna password
        </button>
        {message && <p className="mt-3 text-sm text-green-700">{message}</p>}
      </form>
    </AuthCard>
  );
}
