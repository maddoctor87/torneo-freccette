import React, { useEffect, useState, lazy, Suspense } from 'react';
import { Routes, Route, useLocation, useNavigate } from 'react-router-dom';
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
import { fetchWithAuth } from './utils/fetchWithAuth';
import { isTokenValid } from './utils/authToken';
import { signalingSocket as socket } from './services/signalingSocket';
function App() {
  const [user, setUser] = useState(null);
  const location = useLocation();
  const navigate = useNavigate();
  const isHome = location.pathname === '/';

  // Recupera l'utente dal token (se presente) all'avvio e ad ogni refresh
  useEffect(() => {
    // Se c'è un token, prova a recuperare l'utente
    const token = localStorage.getItem('token');
    if (token && !isTokenValid(token)) {
      localStorage.removeItem('token');
      setUser(null);
      try {
        socket.disconnect();
        socket.connect();
      } catch { /* ignore */ }
      navigate('/', { replace: true });
      return;
    }
    if (token && !user) {
      fetchWithAuth(`${import.meta.env.VITE_API_URL}/api/me`)
        .then(async res => {
          if (res.ok) {
            const userData = await res.json();
            setUser(userData);
          } else {
            localStorage.removeItem('token');
            setUser(null);
            navigate('/', { replace: true });
          }
        })
        .catch(() => {
          localStorage.removeItem('token');
          setUser(null);
          navigate('/', { replace: true });
        });
    }
  }, [navigate, user]);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (token && !isTokenValid(token)) {
      localStorage.removeItem('token');
      if (user) setUser(null);
      try {
        socket.disconnect();
        socket.connect();
      } catch { /* ignore */ }
      const isPublicRoute =
        location.pathname === '/' ||
        location.pathname === '/login' ||
        location.pathname === '/register' ||
        location.pathname.startsWith('/single-match/');
      if (!isPublicRoute) {
        navigate('/', { replace: true });
      }
    }
  }, [location.pathname, navigate, user]);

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

  const handleLogout = () => {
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
              <RequireAuth user={user} redirectTo="/login">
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
