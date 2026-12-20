import React, { useEffect, useState, lazy, Suspense } from 'react';
import { Routes, Route, useLocation } from 'react-router-dom';
import Navbar from './components/Navbar';
import Home from './components/Home';
import Dashboard from './components/Dashboard';
import AdminDashboard from './components/AdminDashboard';
import TournamentDetails from './components/TournamentDetails';
import LoginForm from './components/LoginForm';
import RegisterForm from './components/RegisterForm';
import ForgotPasswordForm from './components/ForgotPasswordForm';
import ResetPasswordForm from './components/ResetPasswordForm';
import RequireAuth from './components/RequireAuth';
import TournamentConfiguration from './components/TournamentConfiguration';
import VideoRoomCustom from './components/VideoRoomCustom';
const SingleMatchRoomRouter = lazy(() => import('./components/SingleMatchRoomRouter'));
const SingleMatchCreate = lazy(() => import('./components/SingleMatchCreate'));
const Profile = lazy(() => import('./components/Profile'));
const TrainingSessions = lazy(() => import('./components/TrainingSessions'));
const TrainingSessionDetail = lazy(() => import('./components/TrainingSessionDetail'));
import { fetchWithAuth, refreshAccessToken } from './utils/fetchWithAuth';
import { getApiUrl, API_ENDPOINTS } from './config/apiConfig';
import { isTokenValid } from './utils/authToken';
import { signalingSocket as socket } from './services/signalingSocket';
function App() {
  const [user, setUser] = useState(null);
  const location = useLocation();
  const isHome = location.pathname === '/';

  const reconnectSocket = () => {
    try {
      socket.disconnect();
      socket.connect();
    } catch { /* ignore */ }
  };

  // Recupera l'utente dal token all'avvio. Token scaduto: prova il refresh col cookie
  // invece di cancellarlo. Nessun redirect qui: le route protette le gestisce RequireAuth,
  // così i link pubblici (reset password, match come ospite) non vengono dirottati.
  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token || user) return;
    let cancelled = false;
    (async () => {
      const usable = isTokenValid(token) ? token : await refreshAccessToken();
      if (cancelled) return;
      if (!usable) {
        localStorage.removeItem('token');
        setUser(null);
        reconnectSocket();
        return;
      }
      if (usable !== token) reconnectSocket(); // la socket deve autenticarsi col token nuovo
      try {
        const res = await fetchWithAuth(getApiUrl(API_ENDPOINTS.ME));
        if (cancelled || !res) return;
        if (res.ok) {
          setUser(await res.json());
        } else {
          localStorage.removeItem('token');
          setUser(null);
        }
      } catch { /* errore di rete: tieni il token, riprova al prossimo avvio */ }
    })();
    return () => { cancelled = true; };
  }, [user]);

  // Cambiando pagina con un token scaduto: rinnova; se il refresh fallisce, esci
  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token || isTokenValid(token)) return;
    refreshAccessToken().then((fresh) => {
      if (fresh) return;
      localStorage.removeItem('token');
      if (user) setUser(null);
      reconnectSocket();
    });
  }, [location.pathname, user]);

  // Funzione da passare a LoginForm e RegisterForm
  const handleLogin = (userData) => {
    // Assicura che la socket riparta con il token aggiornato (login appena avvenuto)
    try {
      socket.disconnect();
      socket.connect();
    } catch { /* ignore */ }
    // Dopo il login, ricarica il profilo completo
    fetchWithAuth(`${import.meta.env.VITE_API_URL}/api/me`).then(async res => {
      if (res.ok) {
        const fullUser = await res.json();
        setUser(fullUser);
      } else {
        setUser(userData);
      }
    }).catch(() => setUser(userData));
  };

  const handleLogout = async () => {
    // Revoca il refresh token sul server: senza questo il cookie (7 giorni) rilogga l'utente
    try {
      await fetch(getApiUrl(API_ENDPOINTS.LOGOUT), {
        method: 'POST',
        credentials: 'include',
        headers: { Authorization: `Bearer ${localStorage.getItem('token') || ''}` },
      });
    } catch { /* offline: il token locale viene comunque rimosso */ }
    localStorage.removeItem('token');
    setUser(null);
    // Riconnette come guest (senza token) per supportare pagine pubbliche / local mode
    try {
      socket.disconnect();
      socket.connect();
    } catch { /* ignore */ }
  };

  return (
    <div className="flex flex-col min-h-screen">
      <header>
        <Navbar user={user} onLogout={handleLogout} />
      </header>
      <main className={isHome ? 'flex-grow' : 'flex-grow w-full px-4 md:px-8 lg:px-12 mt-8'}>
        <Suspense fallback={<div className="text-center py-8 text-gray-600">Caricamento…</div>}>
          <Routes>
            <Route path="/" element={<Home user={user} />} />
            <Route path="/dashboard" element={
              <RequireAuth>
                <Dashboard user={user} />
              </RequireAuth>
            } />
            <Route path="/training" element={
              <RequireAuth>
                <TrainingSessions user={user} />
              </RequireAuth>
            } />
            <Route path="/training/:sessionId" element={
              <RequireAuth>
                <TrainingSessionDetail />
              </RequireAuth>
            } />
            <Route path="/admin" element={
              <RequireAuth>
                <AdminDashboard user={user} />
              </RequireAuth>
            } />
            <Route path="/tournament/create" element={<TournamentConfiguration user={user} setUser={setUser} />} />
            <Route path="/tournament/:id" element={
              <RequireAuth>
                <TournamentDetails user={user} />
              </RequireAuth>
            } />
            <Route path="/login" element={<LoginForm onLogin={handleLogin} setUser={setUser} />} />
            <Route path="/register" element={<RegisterForm setUser={setUser} />} />
            <Route path="/forgot-password" element={<ForgotPasswordForm />} />
            <Route path="/reset-password" element={<ResetPasswordForm />} />
            <Route path="/video/:roomName" element={<VideoRoomCustom user={user} />} />
            <Route path="/single-match/create" element={
              <RequireAuth redirectTo="/login">
                <SingleMatchCreate user={user} />
              </RequireAuth>
            } />
            <Route path="/single-match/:roomName" element={<SingleMatchRoomRouter user={user} />} />
            <Route path="/profile" element={
              <RequireAuth>
                <Profile user={user} setUser={setUser} />
              </RequireAuth>
            } />
          </Routes>
        </Suspense>
      </main>
      <footer className="bg-gray-800 text-white text-center py-4">
        &copy; 2025 Torneo Freccette. Tutti i diritti riservati.
      </footer>
    </div>
  );
}

export default App;
