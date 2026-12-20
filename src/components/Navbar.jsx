import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { fetchWithAuth } from '../utils/fetchWithAuth';
import { API_BASE_URL } from '../config/apiConfig';

function Navbar({ user, onLogout }) {
  const location = useLocation();
  const navigate = useNavigate();
  const logoSrc = import.meta.env.BASE_URL
    ? `${import.meta.env.BASE_URL.replace(/\/$/, '')}/images/scritta.webp`
    : '/images/scritta.webp';
  const API_ROOT = API_BASE_URL;
  const baseUrl = import.meta.env.BASE_URL ? import.meta.env.BASE_URL.replace(/\/$/, '') : '';
  const isDashboard = location.pathname === '/dashboard';

  const [showOnline, setShowOnline] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState([]);

  const fetchOnlineUsers = async () => {
    try {
      const res = await fetchWithAuth(`${API_ROOT}/online-users`);
      if (res.ok) {
        const data = await res.json();
        setOnlineUsers(data || []);
      } else {
        setOnlineUsers([]);
      }
    } catch {
      setOnlineUsers([]);
    }
  };

  useEffect(() => {
    if (showOnline) fetchOnlineUsers();
    // eslint-disable-next-line
  }, [showOnline]);

  return (
    <nav className="bg-black text-white shadow-lg">
      <div className="w-full px-4 md:px-6 lg:px-10 py-3 flex flex-wrap md:flex-nowrap justify-between items-center gap-y-1 relative">
        {/* Logo */}
        <Link to="/" className="flex shrink-0 items-center space-x-3">
          <img
            src={logoSrc}
            alt="Torneo Freccette"
            className="h-14 w-auto object-contain drop-shadow -my-3"
          />
          <span className="sr-only">Torneo Freccette</span>
        </Link>

        {/* Links */}
        <div className="order-last w-full md:order-none md:w-auto flex justify-center md:justify-start items-center space-x-4 md:space-x-6">
          <Link to="/" className="inline-flex items-center min-h-[44px] hover:text-red-500 transition-colors">Home</Link>
          <Link to="/dashboard" className="inline-flex items-center min-h-[44px] hover:text-green-400 transition-colors">Dashboard</Link>
          <Link to="/training" className="inline-flex items-center min-h-[44px] hover:text-yellow-400 transition-colors">Allenamenti</Link>
          {user?.role === 'admin' && (
            <Link to="/admin" className="inline-flex items-center min-h-[44px] hover:text-red-500 transition-colors">Admin Dashboard</Link>
          )}
        </div>

        {/* Login/Logout */}
        <div className="flex items-center space-x-4">
          {!isDashboard && (
            <div className="relative">
              <button
                className="bg-gray-800 hover:bg-gray-700 text-white rounded-full w-10 h-10 flex items-center justify-center shadow"
                onClick={() => setShowOnline(prev => !prev)}
                title="Utenti online"
                aria-label="Utenti online"
                aria-expanded={showOnline}
              >
                <span aria-hidden="true">👥</span>
              </button>
              {showOnline && (
                <div className="absolute right-0 mt-2 w-64 bg-white text-gray-800 rounded shadow-lg border p-3 z-50">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-semibold text-sm">Utenti online</span>
                    <button
                      className="text-xs text-blue-600 hover:underline"
                      onClick={fetchOnlineUsers}
                    >
                      Aggiorna
                    </button>
                  </div>
                  <ul className="max-h-64 overflow-y-auto text-sm">
                    {onlineUsers.length === 0 && <li className="text-gray-500">Nessuno online.</li>}
                    {onlineUsers.map(u => (
                      <li key={u.nickname} className="py-1 border-b last:border-b-0 text-gray-700">
                        {u.nickname}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          {user ? (
            <>
              <span className="text-sm hidden md:inline">
                <Link to="/profile" className="underline flex items-center gap-2">
                  <img
                    src={user.profilePhoto || `${baseUrl}/images/avatar/darts_avatar_1.png`}
                    alt="avatar"
                    className="w-8 h-8 rounded-full object-cover border border-white/30"
                  />
                  <strong>{user.nickname}</strong>
                </Link>
              </span>
              <button
                className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg shadow"
                onClick={onLogout}
              >
                Logout
              </button>
            </>
          ) : (
            <button
              className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-lg shadow"
              onClick={() => navigate('/login')}
            >
              Login
            </button>
          )}
        </div>
      </div>
    </nav>
  );
}

export default Navbar;
