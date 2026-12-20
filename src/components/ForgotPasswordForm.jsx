import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_ENDPOINTS, getApiUrl } from '../config/apiConfig';
import AuthCard from './AuthCard';

export default function ForgotPasswordForm() {
  const [identifier, setIdentifier] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [devToken, setDevToken] = useState('');
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setDevToken('');

    const value = identifier.trim();
    if (!value) return setError('Inserisci email o nickname.');

    try {
      const res = await fetch(getApiUrl(API_ENDPOINTS.FORGOT_PASSWORD), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Errore richiesta reset.');
      setMessage(data?.message || 'Richiesta inviata.');
      if (data?.resetToken) setDevToken(data.resetToken);
    } catch (err) {
      setError(err.message || 'Errore richiesta reset.');
    }
  };

  return (
    <AuthCard title="Recupera account" error={error}>
      <form onSubmit={handleSubmit}>
        <div className="mb-4">
          <label htmlFor="forgotpasswordform-f1" className="block text-sm font-medium text-gray-700">Email o nickname</label>
          <input id="forgotpasswordform-f1"
            type="text"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm"
            required
          />
        </div>
        <button type="submit" className="w-full bg-indigo-500 hover:bg-indigo-600 text-white py-2 px-4 rounded-md">
          Richiedi reset
        </button>
        {message && <p className="mt-3 text-sm text-green-700">{message}</p>}
        {devToken && (
          <div className="mt-3 p-2 bg-yellow-50 border text-xs break-all">
            Token reset (dev): {devToken}
          </div>
        )}
        <p className="mt-4 text-center text-sm">
          <button type="button" onClick={() => navigate('/login')} className="text-indigo-500 hover:underline">
            Torna al login
          </button>
        </p>
      </form>
    </AuthCard>
  );
}
