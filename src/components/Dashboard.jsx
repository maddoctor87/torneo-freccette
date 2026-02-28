import { fetchWithAuth } from '../utils/fetchWithAuth';
import { signalingSocket as socket } from '../services/signalingSocket';
import { isTokenValid } from '../services/AuthService';
import { getSignalingUrl, API_BASE_URL } from '../config/apiConfig';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
const API_URL = import.meta.env.VITE_API_URL;
const API_ROOT = API_URL.endsWith('/api') ? API_URL : `${API_URL}/api`; // endpoint protetti sotto /api
const SIGNALING_URL = getSignalingUrl();
const MATCH_FETCH_MIN_GAP_MS = 1500;
const COMPLETED_MATCHES_REFRESH_MS = 15000;

function ChatPanel({
  className = '',
  messageBoxClassName = '',
  inputRef,
  activeChatLabel,
  chatTab,
  setChatTab,
  pmTabs,
  pmThreads,
  systemUnread,
  openPm,
  closePm,
  focusChatInput,
  activePm,
  userNickname,
  activeChatMessages,
  chatInput,
  setChatInput,
  sendChatMessage
}) {
  const tabs = Array.isArray(pmTabs) ? pmTabs : [];
  const threads = pmThreads && typeof pmThreads === 'object' ? pmThreads : {};
  const messages = Array.isArray(activeChatMessages) ? activeChatMessages : [];
  const isSystem = chatTab === 'system';
  return (
    <div className={`bg-gray-100 p-4 rounded-lg shadow-md flex flex-col ${className}`}>
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xl font-bold">Chat</h2>
        <span className="text-xs text-gray-500">{activeChatLabel}</span>
      </div>

      <div className="flex items-center gap-2 mb-3 overflow-x-auto">
        <button
          type="button"
          onClick={() => {
            setChatTab('lobby');
            window.setTimeout(() => focusChatInput?.(), 0);
          }}
          className={`px-3 py-1 rounded border text-sm whitespace-nowrap ${chatTab === 'lobby' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-gray-700 hover:bg-gray-50'}`}
        >
          Lobby
        </button>
        <button
          type="button"
          onClick={() => setChatTab('system')}
          className={`px-3 py-1 rounded border text-sm whitespace-nowrap flex items-center gap-2 ${chatTab === 'system' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-gray-700 hover:bg-gray-50'}`}
          title="Notifiche di sistema"
        >
          <span>Sistema</span>
          {systemUnread > 0 && (
            <span className="inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-amber-500 text-white text-[10px]">
              {systemUnread > 99 ? '99+' : systemUnread}
            </span>
          )}
        </button>
        {tabs.map(peer => {
          const unread = threads[peer]?.unread || 0;
          const selected = chatTab === `pm:${peer}`;
          return (
            <button
              key={peer}
              type="button"
              onClick={() => openPm(peer)}
              className={`px-3 py-1 rounded border text-sm whitespace-nowrap flex items-center gap-2 ${selected ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-gray-700 hover:bg-gray-50'}`}
              title={`PM con ${peer}`}
            >
              <span className="max-w-28 truncate">{peer}</span>
              {unread > 0 && (
                <span className="inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-red-600 text-white text-[10px]">
                  {unread > 99 ? '99+' : unread}
                </span>
              )}
              <span
                role="button"
                tabIndex={0}
                className={`text-sm ${selected ? 'text-white/90 hover:text-white' : 'text-gray-500 hover:text-gray-900'}`}
                onClick={(e) => {
                  e.stopPropagation();
                  closePm(peer);
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  e.stopPropagation();
                  closePm(peer);
                }}
                aria-label={`Chiudi PM con ${peer}`}
                title="Chiudi"
              >
                ×
              </span>
            </button>
          );
        })}
      </div>

      <div className={messageBoxClassName}>
        {messages.length === 0 && <div className="text-gray-500">Nessun messaggio.</div>}
        {messages.map((m, idx) => {
          if (isSystem) {
            return (
              <div key={`${m.timestamp || 't'}-${idx}`} className="leading-tight">
                <span className="text-gray-400 text-[11px]">{new Date(m.timestamp || Date.now()).toLocaleTimeString()}</span>
                <div className="text-gray-700 break-words">{m.message}</div>
              </div>
            );
          }
          if (activePm) {
            const mine = m.from === userNickname;
            return (
              <div key={`${m.timestamp || 't'}-${idx}`} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] rounded px-2 py-1 ${mine ? 'bg-indigo-100 text-gray-800' : 'bg-white text-gray-800 border border-gray-200'}`}>
                  <div className="text-[11px] text-gray-500 flex items-center justify-between gap-2">
                    <span className="font-semibold text-gray-700">{mine ? 'Tu' : m.from}</span>
                    <span>{new Date(m.timestamp || Date.now()).toLocaleTimeString()}</span>
                  </div>
                  <div className="text-sm break-words">{m.message}</div>
                </div>
              </div>
            );
          }
          return (
            <div key={idx} className="leading-tight">
              <span className="font-semibold text-gray-800">{m.nickname}</span>{' '}
              <span className="text-gray-400 text-[11px]">{new Date(m.timestamp || Date.now()).toLocaleTimeString()}</span>
              <div className="text-gray-700 break-words">{m.message}</div>
            </div>
          );
        })}
      </div>

      <div className="mt-3 flex gap-2">
        <input
          ref={inputRef}
          value={chatInput}
          onChange={e => setChatInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') sendChatMessage(); }}
          className="flex-1 border rounded px-3 py-2 disabled:bg-gray-100 disabled:text-gray-500"
          placeholder={isSystem ? 'Notifiche di sistema (solo lettura)' : (activePm ? `Scrivi a ${activePm}...` : 'Scrivi un messaggio in lobby...')}
          disabled={isSystem}
        />
        <button
          onClick={sendChatMessage}
          disabled={isSystem}
          className="bg-indigo-500 hover:bg-indigo-600 disabled:bg-gray-400 text-white px-4 py-2 rounded"
        >
          Invia
        </button>
      </div>
    </div>
  );
}

function Dashboard({ user }) {
  const [tournaments, setTournaments] = useState([]);
  const [error, setError] = useState('');
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [showOnline, setShowOnline] = useState(false);
	  const [singleMatches, setSingleMatches] = useState([]);
	  const [completedMatches, setCompletedMatches] = useState([]);
	  const [chatMessages, setChatMessages] = useState([]);
	  const [systemMessages, setSystemMessages] = useState([]);
	  const [systemUnread, setSystemUnread] = useState(0);
	  const [chatInput, setChatInput] = useState('');
	  const [chatTab, setChatTab] = useState('lobby'); // 'lobby' | 'system' | `pm:${nickname}`
	  const [pmTabs, setPmTabs] = useState([]); // array of nicknames (max 4)
	  const [pmThreads, setPmThreads] = useState({}); // nickname => { messages, unread, lastAt }
	  const [leaderboard, setLeaderboard] = useState({ sr301: [], sr501: [], overall: [] });
	  const [profileDetails, setProfileDetails] = useState(null);
	  const [activeSeason, setActiveSeason] = useState(null);
	  const navigate = useNavigate();
	  const chatTabRef = useRef('lobby');
	  const desktopChatInputRef = useRef(null);
	  const mobileChatInputRef = useRef(null);
	  const matchFetchRef = useRef({
	    inFlight: false,
	    pending: false,
	    debounceId: null,
    controller: null,
    unmounted: false,
    lastFetchAt: 0,
    lastCompletedFetchAt: 0
  });
  const playerAvg = profileDetails?.stats?.avg?.toFixed?.(1) ?? 'N/D';
	  const playerRank = profileDetails?.rating?.rankOverall ?? 'N/D';
	  const bannerUrl = profileDetails?.profileBanner || `${import.meta.env.BASE_URL?.replace(/\/$/, '') || ''}/images/banner/darts_banner_1.png`;
	  const avatarUrl = profileDetails?.profilePhoto || `${import.meta.env.BASE_URL?.replace(/\/$/, '') || ''}/images/avatar/darts_avatar_1.png`;

	  useEffect(() => {
	    chatTabRef.current = chatTab;
      if (chatTab === 'system') setSystemUnread(0);
	  }, [chatTab]);

	  const focusChatInput = useCallback(() => {
	    const candidates = [desktopChatInputRef.current, mobileChatInputRef.current].filter(Boolean);
	    for (const el of candidates) {
	      if (el && el.offsetParent !== null && !el.disabled) {
	        el.focus();
	        return;
	      }
	    }
	  }, []);

  useEffect(() => {
    const fetchTournaments = async () => {
      try {
        const response = await fetchWithAuth(`${API_URL}/api/tournaments/active`);
        if (!response.ok) throw new Error('Errore durante il recupero dei tornei.');
        const contentType = response.headers.get('content-type');
        if (!contentType || !contentType.includes('application/json')) throw new Error('Risposta non valida dal server (non JSON).');
        const data = await response.json();
        setTournaments(data);
      } catch (err) {
        setError(err.message);
      }
    };
    fetchTournaments();
  }, []);

  const fetchOnlineUsers = useCallback(async () => {
    try {
      const res = await fetchWithAuth(`${API_ROOT}/online-users`);
      if (!res.ok) {
        setOnlineUsers([]);
        return;
      }
      const data = await res.json().catch(() => []);
      setOnlineUsers(Array.isArray(data) ? data : []);
    } catch {
      setOnlineUsers([]);
    }
  }, [API_ROOT]);

  useEffect(() => {
    if (!user?.id) return;
    const tick = () => {
      if (!isTokenValid(localStorage.getItem('token'))) return;
      fetchOnlineUsers();
    };
    tick();
    const intervalId = window.setInterval(tick, 15000);
    return () => window.clearInterval(intervalId);
  }, [user?.id, fetchOnlineUsers]);

  useEffect(() => {
    if (!user?.id) return;
    const onUpdate = () => {
      if (!isTokenValid(localStorage.getItem('token'))) return;
      fetchOnlineUsers();
    };
    socket.on('online-users-updated', onUpdate);
    return () => socket.off('online-users-updated', onUpdate);
  }, [user?.id, fetchOnlineUsers]);

  const handleDeleteMatch = async (match) => {
    try {
      const res = await fetchWithAuth(`${SIGNALING_URL}/single-matches/${encodeURIComponent(match.id || match.roomName)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: user?.nickname, role: user?.role })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Errore durante la cancellazione del match.');
      }
      setSingleMatches(prev => prev.filter(m => m.id !== match.id && m.roomName !== match.roomName));
    } catch (e) {
      setError(e.message);
    }
  };

  const handleRemovePlayer = async (match, nickname) => {
    try {
      const res = await fetchWithAuth(`${SIGNALING_URL}/single-matches/${encodeURIComponent(match.id || match.roomName)}/remove-player`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Errore durante la rimozione del giocatore.');
      }
      fetchMatches();
    } catch (e) {
      setError(e.message);
    }
  };

  const fetchMatches = useCallback(async () => {
    const state = matchFetchRef.current;
    if (state.unmounted) return;
    if (state.inFlight) {
      state.pending = true;
      return;
    }
    state.inFlight = true;
    state.pending = false;
    if (state.controller) {
      state.controller.abort();
    }
    const controller = new AbortController();
    state.controller = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetchWithAuth(`${SIGNALING_URL}/single-matches`, { signal: controller.signal });
      if (!response.ok) throw new Error('Errore durante il recupero dei match singoli.');
      const contentType = response.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) throw new Error('Risposta non valida dal server (non JSON).');
      const data = await response.json();
      setSingleMatches(data);
      state.lastFetchAt = Date.now();
    } catch (err) {
      if (err?.name !== 'AbortError') setError(err.message);
    }
    try {
      const now = Date.now();
      const shouldRefreshCompleted =
        !state.lastCompletedFetchAt ||
        (now - state.lastCompletedFetchAt) >= COMPLETED_MATCHES_REFRESH_MS;
      if (shouldRefreshCompleted) {
        try {
          const response = await fetchWithAuth(`${SIGNALING_URL}/single-matches/completed`, { signal: controller.signal });
          if (!response.ok) throw new Error('Errore durante il recupero dei match conclusi.');
          const contentType = response.headers.get('content-type');
          if (!contentType || !contentType.includes('application/json')) throw new Error('Risposta non valida dal server (non JSON).');
          const data = await response.json();
          setCompletedMatches(data);
          state.lastCompletedFetchAt = Date.now();
        } catch (err) {
          if (err?.name !== 'AbortError') setError(err.message);
        }
      }
    } finally {
      window.clearTimeout(timeoutId);
      const cur = matchFetchRef.current;
      if (cur.controller === controller) cur.controller = null;
      cur.inFlight = false;
      if (cur.pending && !cur.unmounted) {
        cur.pending = false;
        const elapsed = Date.now() - (cur.lastFetchAt || 0);
        const delay = elapsed >= MATCH_FETCH_MIN_GAP_MS
          ? 250
          : Math.max(250, MATCH_FETCH_MIN_GAP_MS - elapsed);
        window.setTimeout(() => fetchMatches(), delay);
      }
    }
  }, []);

  const scheduleFetchMatches = useCallback(() => {
    const state = matchFetchRef.current;
    if (state.unmounted) return;
    if (state.debounceId) return;
    state.debounceId = window.setTimeout(() => {
      state.debounceId = null;
      fetchMatches();
    }, 250);
  }, [fetchMatches]);

  useEffect(() => {
    matchFetchRef.current.unmounted = false;
    fetchMatches();
    const handleUpdate = () => scheduleFetchMatches();
    socket.on('matches-updated', handleUpdate);
    return () => {
      socket.off('matches-updated', handleUpdate);
      const state = matchFetchRef.current;
      state.unmounted = true;
      if (state.debounceId) window.clearTimeout(state.debounceId);
      state.debounceId = null;
      state.pending = false;
      if (state.controller) state.controller.abort();
      state.controller = null;
    };
  }, [fetchMatches, scheduleFetchMatches]);

  // Recupera profilo esteso (rating/stats) da /api/me
  useEffect(() => {
    const loadProfile = async () => {
      try {
        const res = await fetchWithAuth(`${API_URL}/api/me`);
        if (res.ok) {
          const data = await res.json();
          setProfileDetails(data);
        }
      } catch {
        setProfileDetails(null);
      }
    };
    if (user) loadProfile();
  }, [user]);

  // Season rating attiva per pannello classifiche
  useEffect(() => {
    const fetchSeason = async () => {
      try {
        const res = await fetchWithAuth(`${API_ROOT}/rating-season-active`);
        if (!res) return;
        if (!res.ok) {
          setActiveSeason(null);
          return;
        }
        const data = await res.json().catch(() => null);
        setActiveSeason(data);
      } catch {
        setActiveSeason(null);
      }
    };
    if (user) fetchSeason();
  }, [user]);

  const fetchLeaderboard = useCallback(async () => {
    try {
      const res = await fetch(`${SIGNALING_URL.replace(/\/$/, '')}/leaderboard`);
      if (res.ok) {
        const data = await res.json();
        setLeaderboard({
          sr301: data.sr301 || [],
          sr501: data.sr501 || [],
          overall: data.overall || []
        });
      } else {
        setLeaderboard({ sr301: [], sr501: [], overall: [] });
      }
    } catch {
      setLeaderboard({ sr301: [], sr501: [], overall: [] });
    }
  }, []);

  useEffect(() => {
    fetchLeaderboard();
  }, [fetchLeaderboard]);

  const openPm = useCallback((peerNickname) => {
    const peer = typeof peerNickname === 'string' ? peerNickname.trim() : '';
    if (!peer || peer === user?.nickname) return;
    setPmTabs(prev => [peer, ...prev.filter(n => n !== peer)].slice(0, 4));
    setPmThreads(prev => {
      const current = prev[peer] || { messages: [], unread: 0, lastAt: 0 };
      return { ...prev, [peer]: { ...current, unread: 0, lastAt: Date.now() } };
    });
    setChatTab(`pm:${peer}`);
    socket.emit('pm-join', { with: peer });
    window.setTimeout(() => focusChatInput(), 0);
  }, [user?.nickname, focusChatInput]);

  const closePm = useCallback((peerNickname) => {
    const peer = typeof peerNickname === 'string' ? peerNickname.trim() : '';
    if (!peer) return;
    setPmTabs(prev => prev.filter(n => n !== peer));
    setPmThreads(prev => {
      if (!prev[peer]) return prev;
      const next = { ...prev };
      delete next[peer];
      return next;
    });
    setChatTab(prev => (prev === `pm:${peer}` ? 'lobby' : prev));
    window.setTimeout(() => focusChatInput(), 0);
  }, [focusChatInput]);

  // Chat dashboard: lobby + PM
  useEffect(() => {
    if (!user?.nickname) return;
    const joinDashboardChat = () => socket.emit('join-dashboard-chat', { nickname: user.nickname });
    joinDashboardChat();
    socket.on('connect', joinDashboardChat);

    const onHistory = (msgs) => setChatMessages(Array.isArray(msgs) ? msgs : []);
    const onMessage = (msg) => setChatMessages(prev => [...prev.slice(-99), msg]);
    const onSystemHistory = (msgs) => {
      setSystemMessages(Array.isArray(msgs) ? msgs : []);
      setSystemUnread(0);
    };
    const onSystemMessage = (msg) => {
      if (!msg || typeof msg !== 'object') return;
      setSystemMessages(prev => [...prev.slice(-199), msg]);
      if (chatTabRef.current !== 'system') setSystemUnread(prev => Math.min((prev || 0) + 1, 999));
    };
    const onPmHistory = (payload) => {
      const peer = payload?.with;
      const messages = Array.isArray(payload?.messages) ? payload.messages : [];
      if (!peer) return;
      setPmTabs(prev => [peer, ...prev.filter(n => n !== peer)].slice(0, 4));
      setPmThreads(prev => {
        const current = prev[peer] || { messages: [], unread: 0, lastAt: 0 };
        return { ...prev, [peer]: { ...current, messages, unread: 0, lastAt: Date.now() } };
      });
    };
    const onPmMessage = (entry) => {
      const me = user.nickname;
      if (!entry || typeof entry !== 'object') return;
      if (!entry.from || !entry.to || !entry.message) return;
      const other = entry.from === me ? entry.to : entry.from;
      if (!other) return;
      setPmTabs(prev => [other, ...prev.filter(n => n !== other)].slice(0, 4));
      setPmThreads(prev => {
        const current = prev[other] || { messages: [], unread: 0, lastAt: 0 };
        const messages = [...(current.messages || []), entry].slice(-200);
        const isActive = chatTabRef.current === `pm:${other}`;
        return {
          ...prev,
          [other]: {
            ...current,
            messages,
            unread: isActive ? 0 : (current.unread || 0) + 1,
            lastAt: Date.now()
          }
        };
      });
    };

    socket.on('dashboard-chat-history', onHistory);
    socket.on('dashboard-chat-message', onMessage);
    socket.on('dashboard-system-history', onSystemHistory);
    socket.on('dashboard-system-message', onSystemMessage);
    socket.on('pm-history', onPmHistory);
    socket.on('pm-message', onPmMessage);
    return () => {
      socket.off('connect', joinDashboardChat);
      socket.off('dashboard-chat-history', onHistory);
      socket.off('dashboard-chat-message', onMessage);
      socket.off('dashboard-system-history', onSystemHistory);
      socket.off('dashboard-system-message', onSystemMessage);
      socket.off('pm-history', onPmHistory);
      socket.off('pm-message', onPmMessage);
    };
  }, [user?.nickname]);

  const sendChatMessage = () => {
    const text = chatInput.trim();
    if (!text) return;
    if (chatTab === 'system') return;
    if (chatTab === 'lobby') {
      socket.emit('dashboard-chat-message', { nickname: user?.nickname || 'Anonimo', message: text });
      setChatInput('');
      return;
    }
    if (chatTab.startsWith('pm:')) {
      const to = chatTab.slice(3);
      if (!to) return;
      socket.emit('pm-message', { to, message: text });
      setChatInput('');
    }
  };

  const handleCreateTournament = () => navigate('/tournament/create');

	  if (!user) return null;

	  const activePm = chatTab.startsWith('pm:') ? chatTab.slice(3) : null;
	  const activePmThread = activePm ? pmThreads[activePm] : null;
	  const activeChatMessages =
      chatTab === 'system'
        ? systemMessages
        : (activePm ? (activePmThread?.messages || []) : chatMessages);
	  const activeChatLabel =
      chatTab === 'system'
        ? 'Sistema'
        : (activePm ? `PM • ${activePm}` : 'Lobby');

		  return (
	    <div className="container mx-auto px-4 py-6 flex flex-col gap-6">
      {/* Banner benvenuto full width */}
      <div
        className="w-full p-4 rounded-lg shadow relative overflow-hidden"
        style={{
          backgroundImage: `url('${bannerUrl}')`,
          backgroundSize: 'cover',
          backgroundPosition: 'center'
        }}
      >
	        <div className="absolute inset-0 bg-black/50" />
	        <div className="relative flex items-center gap-4 mb-3">
	          <Link to="/profile" aria-label="Vai al profilo" title="Vai al profilo" className="shrink-0">
	            <img
	              src={avatarUrl}
	              alt="Avatar"
	              className="w-14 h-14 rounded-full border-2 border-white shadow-lg object-cover cursor-pointer hover:opacity-90"
	            />
	          </Link>
	          <div>
	            <h1 className="text-3xl font-bold mb-1 text-white drop-shadow">Benvenuto, {user.nickname}!</h1>
	            <p className="text-lg text-gray-100">Qui puoi gestire i tuoi tornei e partecipare a quelli esistenti.</p>
	          </div>
	        </div>
        <div className="relative grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <div className="bg-gray-100 rounded-lg p-3 shadow-inner">
            <div className="text-gray-500">AVG</div>
            <div className="text-xl font-semibold text-gray-800">{playerAvg}</div>
          </div>
          <div className="bg-gray-100 rounded-lg p-3 shadow-inner">
            <div className="text-gray-500">Rank</div>
            <div className="text-xl font-semibold text-gray-800">{playerRank}</div>
          </div>
          <div className="bg-gray-100 rounded-lg p-3 shadow-inner">
            <div className="text-gray-500">Tornei attivi</div>
            <div className="text-xl font-semibold text-gray-800">{tournaments.length}</div>
          </div>
          <div className="bg-gray-100 rounded-lg p-3 shadow-inner">
            <div className="text-gray-500">Match pubblicati</div>
            <div className="text-xl font-semibold text-gray-800">
              {singleMatches.filter(m => m.creator === user.nickname).length}
            </div>
          </div>
        </div>
      </div>
	      {/* Match singoli, tornei, chat e utenti online */}
	      <div className="grid grid-cols-1 md:grid-cols-[4fr_5fr_1fr] gap-4">
	        <div className="flex flex-col gap-4">
	          {/* Sezione tornei attivi */}
	          <div className="bg-gray-100 p-4 rounded-lg shadow-md relative order-2">
          <div className="absolute -right-4 -top-4">
            <button
              onClick={handleCreateTournament}
              className="w-12 h-12 rounded-full bg-indigo-500 hover:bg-indigo-600 text-white text-2xl font-bold shadow-lg flex items-center justify-center"
              title="Crea un Torneo"
            >
              +
            </button>
          </div>
          <h2 className="text-xl font-bold mb-4">Tornei Attivi</h2>
          {error && <p className="text-red-500">{error}</p>}
	          {tournaments.length > 0 ? (
	            <ul className="space-y-4 md:space-y-0 md:grid md:grid-cols-2 xl:grid-cols-3 md:gap-4">
	              {tournaments.map((tournament) => (
	                <li
                  key={tournament.id}
                  className="bg-white p-4 rounded-lg shadow-md hover:shadow-lg transition"
                >
                  <h3 className="text-lg font-bold">{tournament.name}</h3>
                  <p className="text-sm text-gray-600">
                    Organizzatore: {tournament.organizer}
                  </p>
                  <p className="text-sm text-gray-600">
                    Modalità: {tournament.game_mode ? tournament.game_mode : 'N/D'}
                  </p>
                  <p className="text-sm text-gray-600">
                    Inizio: {new Date(tournament.start_time).toLocaleString()}
                  </p>
                  <Link
                    to={`/tournament/${tournament.id}`}
                    className="text-blue-500 hover:underline"
                  >
                    Consulta il Torneo
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-gray-600">Nessun torneo attivo al momento.</p>
          )}
        </div>
          {/* Match singoli */}
          <div className="bg-gray-100 p-4 rounded-lg shadow-md relative order-1">
          <div className="absolute -right-4 -top-4">
            <button
              onClick={() => navigate('/single-match/create')}
              className="w-12 h-12 rounded-full bg-green-500 hover:bg-green-600 text-white text-2xl font-bold shadow-lg flex items-center justify-center"
              title="Crea Match Singolo"
            >
              +
            </button>
          </div>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-bold">
              Partite libere <span className="text-sm font-normal text-gray-500">(match singoli pubblicati)</span>
            </h2>
            <button
              className="text-sm text-blue-600 underline"
              onClick={fetchMatches}
            >
              Aggiorna
            </button>
	          </div>
		          <ul className="space-y-2 md:space-y-0 md:grid md:grid-cols-2 xl:grid-cols-3 md:gap-3">
	            {singleMatches.length === 0 && (
	              <li className="text-gray-600 md:col-span-full">Nessun match singolo pubblicato.</li>
	            )}
            {singleMatches.map(match => {
              const status = match.status || 'postata_in_attesa';
              const playerRoles = match.playerRoles || {};
              const players = match.players || [];
              const playersCount = typeof match.playersCount === 'number' ? match.playersCount : players.length;
              const isCreator = match.creator === user.nickname;
              const isPlayer1 = playerRoles.player1 === user.nickname;
              const isPlayer2 = playerRoles.player2 === user.nickname;
              const isParticipant = isPlayer1 || isPlayer2 || players.includes(user.nickname);
              const hasSlots = typeof match.maxPlayers === 'number' ? playersCount < match.maxPlayers : false;
              const canSubscribe = !isCreator && !isParticipant && hasSlots && status === 'postata_in_attesa';
              const myPlayerIndex = players.findIndex(p => p === user.nickname);
              const roleForEnter =
                (isCreator || isPlayer1 || myPlayerIndex === 0)
                  ? 'player1'
                  : ((isPlayer2 || myPlayerIndex === 1) ? 'player2' : 'spettatore');
              const orderedPlayers = [];
              if (playerRoles.player1) orderedPlayers.push(playerRoles.player1);
              if (playerRoles.player2 && playerRoles.player2 !== playerRoles.player1) orderedPlayers.push(playerRoles.player2);
              const restPlayers = players.filter(p => !orderedPlayers.includes(p));
              const displayPlayers = [...orderedPlayers, ...restPlayers];
              const canModifyPlayers = status !== 'in_corso' && status !== 'conclusa';
              const statusLabel = ({
                creata: 'Creata',
                postata_in_attesa: 'In attesa',
                postata_avviabile: 'Pronta',
                sorteggio: 'Sorteggio',
                in_corso: 'In corso',
                conclusa: 'Conclusa'
              })[status] || status;
	              return (
	                <li key={match.id} className="py-2 border-b md:border-b-0 md:border md:border-gray-200 md:bg-white md:rounded-lg md:p-3 md:shadow-sm">
	                <div>
	                  <span className="font-semibold">Stanza:</span> {match.roomName}<br />
                  <span className="font-semibold">Creatore:</span> {match.creator}<br />
                  <span className="font-semibold">Max iscritti:</span> {match.maxPlayers}<br />
                  <span className="font-semibold">Stato:</span> {statusLabel}
                </div>
                <div className="mt-1 text-sm text-gray-700">
                  <span className="font-semibold">Iscritti:</span>{' '}
                  {displayPlayers.length === 0 ? 'Nessuno' : null}
                  {displayPlayers.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-2">
                      {displayPlayers.map((nick, idx) => {
                        const isCreatorNick = nick === match.creator;
                        const canRemove =
                          canModifyPlayers &&
                          !isCreatorNick &&
                          (user?.role === 'admin' || user?.nickname === match.creator || user?.nickname === nick);
                        return (
                          <div key={`${match.id}-${nick}`} className="flex items-center gap-2 bg-white border rounded px-2 py-0.5">
                            <span>{`Player ${idx + 1}: ${nick}`}</span>
                            {canRemove && (
                              <button
                                onClick={() => handleRemovePlayer(match, nick)}
                                className="text-red-600 underline"
                                title="Annulla iscrizione"
                              >
                                Annulla
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                  <div className="flex flex-wrap gap-2 mt-1">
                    <button
                      onClick={() => {
                        const nickname = user?.nickname || prompt('Inserisci il tuo nickname');
                        const title = `Match di ${match.creator || 'player1'}`;
                        const base = `/single-match/${match.roomName}?nickname=${encodeURIComponent(nickname)}&title=${encodeURIComponent(title)}&creator=${encodeURIComponent(match.creator || '')}`;
                        navigate(`${base}&role=${roleForEnter}`);
                      }}
                      className="text-blue-500 underline"
                    >
                      Entra
                    </button>
                    {canSubscribe && (
                      <button
                        onClick={() => {
                          const nickname = user?.nickname || prompt('Inserisci il tuo nickname');
                          const title = `Match di ${match.creator || 'player1'}`;
                          const base = `/single-match/${match.roomName}?nickname=${encodeURIComponent(nickname)}&title=${encodeURIComponent(title)}&creator=${encodeURIComponent(match.creator || '')}`;
                          navigate(`${base}&role=player2`);
                        }}
                        className="text-green-600 underline"
                      >
                        Iscriviti
                      </button>
                    )}
                    {(user?.role === 'admin' || user?.nickname === match.creator) && (
                      <button
                        onClick={() => handleDeleteMatch(match)}
                        className="text-red-600 underline"
                      >
                        Cancella
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
	          </div>
	        </div>
		        <ChatPanel
		          className="hidden md:flex min-h-[420px]"
		          messageBoxClassName="flex-1 min-h-0 overflow-y-auto bg-white rounded border border-gray-200 p-2 space-y-2 text-sm"
		          inputRef={desktopChatInputRef}
		          activeChatLabel={activeChatLabel}
		          chatTab={chatTab}
		          setChatTab={setChatTab}
		          pmTabs={pmTabs}
		          pmThreads={pmThreads}
		          systemUnread={systemUnread}
		          openPm={openPm}
		          closePm={closePm}
		          focusChatInput={focusChatInput}
		          activePm={activePm}
		          userNickname={user.nickname}
		          activeChatMessages={activeChatMessages}
		          chatInput={chatInput}
		          setChatInput={setChatInput}
		          sendChatMessage={sendChatMessage}
		        />
	        <div className="hidden md:flex flex-col bg-gray-100 p-3 rounded-lg shadow-md">
	          <div className="flex items-center justify-between mb-2">
	            <h2 className="text-sm font-bold">Online</h2>
	            <button
	              className="text-xs text-blue-600 underline"
	              onClick={fetchOnlineUsers}
	              title="Aggiorna"
	            >
	              Aggiorna
	            </button>
	          </div>
		          <ul className="flex-1 min-h-0 overflow-y-auto text-xs">
		            {onlineUsers.length === 0 && <li className="text-gray-500">—</li>}
		            {onlineUsers.map(u => {
		              const isSelf = u.nickname === user.nickname;
		              return (
		                <li key={u.nickname} className="py-1 border-b last:border-b-0 break-words">
		                  <button
		                    type="button"
		                    disabled={isSelf}
		                    onClick={() => openPm(u.nickname)}
		                    className={`w-full text-left ${isSelf ? 'text-gray-400 cursor-not-allowed' : 'text-gray-700 hover:underline'}`}
		                  >
		                    {u.nickname}{isSelf ? ' (tu)' : ''}
		                  </button>
		                </li>
		              );
		            })}
		          </ul>
		        </div>
	      </div>
	      {/* Chat mobile */}
	      <ChatPanel
	        className="w-full md:hidden"
	        messageBoxClassName="h-64 overflow-y-auto bg-white rounded border border-gray-200 p-2 space-y-2 text-sm"
	        inputRef={mobileChatInputRef}
	        activeChatLabel={activeChatLabel}
	        chatTab={chatTab}
	        setChatTab={setChatTab}
	        pmTabs={pmTabs}
	        pmThreads={pmThreads}
	        systemUnread={systemUnread}
	        openPm={openPm}
	        closePm={closePm}
	        focusChatInput={focusChatInput}
	        activePm={activePm}
	        userNickname={user.nickname}
	        activeChatMessages={activeChatMessages}
	        chatInput={chatInput}
	        setChatInput={setChatInput}
	        sendChatMessage={sendChatMessage}
	      />
      {/* Leaderboard spostata dopo la chat */}
      <div className="w-full bg-gray-100 p-4 rounded-lg shadow-md">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-1 md:gap-2 mb-3">
          <div className="flex items-baseline gap-2">
            <h2 className="text-xl font-bold">Classifiche</h2>
            {activeSeason && (
              <span className="text-xs md:text-sm text-gray-600">
                Season attiva:{' '}
                <span className="font-semibold">
                  {activeSeason.name || `Season #${activeSeason.id}`}
                </span>
                {activeSeason.planned_start_date && (
                  <>
                    {' '}(
                    inizio {activeSeason.planned_start_date}
                    {activeSeason.duration_months
                      ? `, durata ${activeSeason.duration_months} mesi`
                      : ''}
                    )
                  </>
                )}
              </span>
            )}
          </div>
          <button
            className="self-start md:self-auto text-sm text-blue-600 underline"
            onClick={fetchLeaderboard}
          >
            Aggiorna
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <h3 className="font-semibold mb-2">SR 501</h3>
            <ul className="space-y-1 text-sm">
              {leaderboard.sr501.length === 0 && <li className="text-gray-500">Nessun dato.</li>}
              {leaderboard.sr501.map((p, idx) => (
                <li key={p.nickname} className="flex justify-between bg-white rounded px-3 py-1 shadow">
                  <span>{idx + 1}. {p.nickname}</span>
                  <span className="font-semibold">{p.sr_501?.toFixed?.(1) ?? p.sr_501}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="font-semibold mb-2">SR 301</h3>
            <ul className="space-y-1 text-sm">
              {leaderboard.sr301.length === 0 && <li className="text-gray-500">Nessun dato.</li>}
              {leaderboard.sr301.map((p, idx) => (
                <li key={p.nickname} className="flex justify-between bg-white rounded px-3 py-1 shadow">
                  <span>{idx + 1}. {p.nickname}</span>
                  <span className="font-semibold">{p.sr_301?.toFixed?.(1) ?? p.sr_301}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="font-semibold mb-2">Overall</h3>
            <ul className="space-y-1 text-sm">
              {leaderboard.overall.length === 0 && <li className="text-gray-500">Nessun dato.</li>}
              {leaderboard.overall.map((p, idx) => (
                <li key={p.nickname} className="flex justify-between bg-white rounded px-3 py-1 shadow">
                  <span>{idx + 1}. {p.nickname}</span>
                  <span className="font-semibold">{p.overall?.toFixed?.(1) ?? p.overall}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
      {/* Sezione match conclusi separata in fondo */}
      <div className="w-full bg-gray-100 p-4 rounded-lg shadow-md">
        <h2 className="text-xl font-bold mb-4">Match Conclusi</h2>
        <ul>
          {completedMatches.length === 0 && (
            <li className="text-gray-600">Nessun match concluso.</li>
          )}
          {completedMatches.map(match => (
            <li key={match.id} className="py-2 border-b">
              {(() => {
                const players = Array.isArray(match.players) ? match.players : [];
                const p1 = players[0] || 'Player 1';
                const p2 = players[1] || 'Player 2';
                const stats = match.stats || {};
                const s1 = stats && stats[p1] ? stats[p1] : null;
                const s2 = stats && stats[p2] ? stats[p2] : null;
                const avg1 = s1 && typeof s1.avg === 'number' ? s1.avg.toFixed(1) : 'N/D';
                const avg2 = s2 && typeof s2.avg === 'number' ? s2.avg.toFixed(1) : 'N/D';
                const f9_1 = s1 && typeof s1.first9 === 'number' ? s1.first9.toFixed(1) : 'N/D';
                const f9_2 = s2 && typeof s2.first9 === 'number' ? s2.first9.toFixed(1) : 'N/D';
                return (
                  <div className="text-sm">
                    <div className="font-semibold">
                      Match {p1} vs {p2}
                    </div>
                    <div className="mt-1">
                      Vincitore:{' '}
                      <span className="font-semibold">
                        {match.winner || 'N/D'}
                      </span>
                    </div>
                    <div className="mt-1 space-y-0.5">
                      <div>
                        {p1}:{' '}
                        <span className="font-semibold">AVG {avg1}</span>{' '}
                        <span className="text-xs text-gray-500">/ F9 {f9_1}</span>
                      </div>
                      <div>
                        {p2}:{' '}
                        <span className="font-semibold">AVG {avg2}</span>{' '}
                        <span className="text-xs text-gray-500">/ F9 {f9_2}</span>
                      </div>
                    </div>
                    <div className="mt-1 text-xs text-gray-500">
                      {match.mode && <span className="mr-2">Modo: {match.mode}</span>}
                      <span>
                        Finito il:{' '}
                        {match.finishedAt
                          ? new Date(match.finishedAt).toLocaleString()
                          : '-'}
                      </span>
                    </div>
                  </div>
                );
              })()}
            </li>
          ))}
        </ul>
      </div>
	      {/* Sezione utenti online (compatta, on-demand) */}
	      <div className="fixed right-4 bottom-4 md:hidden">
	        <button
	          className="bg-gray-800 text-white rounded-full p-3 shadow-lg hover:bg-gray-700"
	          onClick={() => {
	            const next = !showOnline;
            setShowOnline(next);
            if (next) fetchOnlineUsers();
          }}
          title="Utenti online"
        >
          👥
        </button>
        {showOnline && (
          <div className="mt-2 w-64 bg-white rounded shadow-lg border p-3">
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
	              {onlineUsers.map(u => {
	                const isSelf = u.nickname === user.nickname;
	                return (
	                  <li key={u.nickname} className="py-1 border-b last:border-b-0">
	                    <button
	                      type="button"
	                      disabled={isSelf}
	                      onClick={() => {
	                        setShowOnline(false);
	                        openPm(u.nickname);
	                      }}
	                      className={`w-full text-left ${isSelf ? 'text-gray-400 cursor-not-allowed' : 'text-gray-700 hover:underline'}`}
	                    >
	                      {u.nickname}{isSelf ? ' (tu)' : ''}
	                    </button>
	                  </li>
	                );
	              })}
	            </ul>
	          </div>
	        )}
	      </div>
    </div>
  );
}

export default Dashboard;
