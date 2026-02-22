import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { setToken } from '../services/AuthService';
import { API_ENDPOINTS, getApiUrl } from '../config/apiConfig';
import AuthCard from './AuthCard';

function LoginForm({ onLogin }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const rawEmail = email.trim();
    const rawPassword = password.trim();

    if (!rawEmail || !rawPassword) {
      setError('Inserisci email/nickname e password.');
      return;
    }

    try {
      const isEmail = rawEmail.includes('@');
      const loginBody = isEmail
        ? { email: rawEmail.toLowerCase(), password: rawPassword }
        : { nickname: rawEmail, password: rawPassword };

      const response = await fetch(getApiUrl(API_ENDPOINTS.LOGIN), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(loginBody),
        credentials: 'include',
      });

      const contentType = response.headers.get('content-type');
      if (!response.ok) {
        if (contentType && contentType.includes('application/json')) {
          const errorData = await response.json();
          throw new Error(errorData.error || 'Credenziali non valide.');
        }
        throw new Error('Errore durante il login.');
      }

      const { token, user } = await response.json();
      setToken(token);
      onLogin(user);
      navigate('/dashboard');
    } catch (err) {
      setError(err.message || 'Errore durante il login.');
    }
  };

  return (
    <AuthCard title="Login" error={error}>
      <form onSubmit={handleSubmit}>
        <div className="mb-4">
          <label htmlFor="email" className="block text-sm font-medium text-gray-700">
            Email o Username
          </label>
          <input
            type="text"
            id="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="nessuno@bastardi.net o mad"
            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm"
            required
          />
        </div>
        <div className="mb-4">
          <label htmlFor="password" className="block text-sm font-medium text-gray-700">
            Password
          </label>
          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              id="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute inset-y-0 right-0 px-3 py-2 text-gray-500 hover:text-gray-700 focus:outline-none"
            >
              {showPassword ? '👁️' : '🙈'}
            </button>
          </div>
        </div>
        <button
          type="submit"
          className="w-full bg-indigo-500 hover:bg-indigo-600 text-white py-2 px-4 rounded-md shadow-md"
        >
          Accedi
        </button>
        <p className="mt-3 text-center text-sm">
          <button
            type="button"
            onClick={() => navigate('/forgot-password')}
            className="text-indigo-500 hover:underline"
          >
            Password dimenticata?
          </button>
        </p>
        <p className="mt-4 text-center text-sm text-gray-600">
          Non hai un account?{' '}
          <button
            type="button"
            onClick={() => navigate('/register')}
            className="text-indigo-500 hover:underline"
          >
            Registrati
          </button>
        </p>
      </form>
    </AuthCard>
  );
}

export default LoginForm;
