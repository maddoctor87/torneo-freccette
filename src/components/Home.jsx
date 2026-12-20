import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { isTokenValid } from '../services/AuthService';

function Home() {
  const baseUrl = import.meta.env.BASE_URL?.replace(/\/$/, '') || '';
  const logoSrc = `${baseUrl}/images/logo.webp`;
  const backgroundSrc = `${baseUrl}/images/sfondo.webp`;
  const navigate = useNavigate();
  const hasValidToken = isTokenValid();

  return (
    <div className="min-h-screen flex items-center justify-center bg-cover bg-center" style={{ backgroundImage: `url('${backgroundSrc}')` }}>
      <div className="bg-white/80 rounded-xl shadow-2xl p-8 flex flex-col items-center text-center max-w-xl w-full">
        {!hasValidToken ? (
          <>
            <img src={logoSrc} alt="Torneo Freccette" className="h-40 w-auto md:h-48 mb-4" />
            <h1 className="text-3xl font-bold mb-2 text-gray-900">Benvenuto</h1>
            <p className="text-lg mb-6 text-gray-800">Accedi o registrati per partecipare.</p>
            <div className="flex gap-3">
              <button
                onClick={() => navigate('/login')}
                className="bg-green-600 hover:bg-green-700 text-white px-6 py-3 rounded-lg shadow"
              >
                Accedi
              </button>
              <Link
                to="/register"
                className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-lg shadow"
              >
                Registrati
              </Link>
            </div>
          </>
        ) : (
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            className="motion-safe:transition-transform motion-safe:hover:scale-[1.02] motion-safe:active:scale-[0.99] focus:outline-none focus-visible:ring-4 focus-visible:ring-green-400/50"
          >
            <img
              src={logoSrc}
              alt="Vai alla dashboard"
              className="w-[min(90vw,849px)] h-auto"
            />
          </button>
        )}
      </div>
    </div>
  );
}

export default Home;
