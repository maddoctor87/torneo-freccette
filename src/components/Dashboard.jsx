import { fetchWithAuth } from '../utils/fetchWithAuth';
import { signalingSocket as socket } from '../services/signalingSocket';
import { isTokenValid } from '../utils/authToken';
import { resolveSignalingUrl } from '../utils/resolveSignalingUrl';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
const API_URL = import.meta.env.VITE_API_URL;
const API_ROOT = API_URL.endsWith('/api') ? API_URL : `${API_URL}/api`; // endpoint protetti sotto /api
const SIGNALING_URL = resolveSignalingUrl();
function Dashboard({ user }) {
  const [tournaments, setTournaments] = useState([]);
  const [error, setError] = useState('');
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [showOnline, setShowOnline] = useState(false);
  const [singleMatches, setSingleMatches] = useState([]);
  const [completedMatches, setCompletedMatches] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [leaderboard, setLeaderboard] = useState({ sr301: [], sr501: [], overall: [] });
  const [profileDetails, setProfileDetails] = useState(null);
  const navigate = useNavigate();
  const matchFetchRef = useRef({
    inFlight: false,
    pending: false,
    debounceId: null,
    controller: null,
    unmounted: false
  });
  const playerAvg = profileDetails?.stats?.avg?.toFixed?.(1) ?? 'N/D';
  const playerRank = profileDetails?.rating?.rankOverall ?? 'N/D';
  const bannerUrl = profileDetails?.profileBanner || `${import.meta.env.BASE_URL?.replace(/\/$/, '') || ''}/images/banner/darts_banner_1.png`;
  const avatarUrl = profileDetails?.profilePhoto || `${import.meta.env.BASE_URL?.replace(/\/$/, '') || ''}/images/avatar/darts_avatar_1.png`;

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

  const fetchOnlineUsers = async () => {
    try {
      const res = await fetchWithAuth(`${API_ROOT}/online-users`);
      if (res.ok) {
        const data = await res.json();
        setOnlineUsers(data);
      } else {
        setOnlineUsers([]);
      }
    } catch {
      setOnlineUsers([]);
    }
  };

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
    } catch (err) {
      if (err?.name !== 'AbortError') setError(err.message);
    }
    try {
      const response = await fetchWithAuth(`${SIGNALING_URL}/single-matches/completed`, { signal: controller.signal });
      if (!response.ok) throw new Error('Errore durante il recupero dei match conclusi.');
      const contentType = response.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) throw new Error('Risposta non valida dal server (non JSON).');
      const data = await response.json();
      setCompletedMatches(data);
    } catch (err) {
      if (err?.name !== 'AbortError') setError(err.message);
    } finally {
      window.clearTimeout(timeoutId);
      const cur = matchFetchRef.current;
      if (cur.controller === controller) cur.controller = null;
      cur.inFlight = false;
      if (cur.pending && !cur.unmounted) {
        cur.pending = false;
        window.setTimeout(() => fetchMatches(), 0);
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

  useEffect(() => {
    const markOnline = async () => {
      if (!user?.id) return;
      if (!isTokenValid(localStorage.getItem('token'))) return;
      try {
        await fetchWithAuth(`${API_URL}/api/mark-online`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: user.id })
        });
      } catch { /* ignore */ }
    };
    markOnline();
  }, [user]);

  // Chat pubblica dashboard
  useEffect(() => {
    if (!user?.nickname) return;
    socket.emit('join-dashboard-chat', { nickname: user.nickname });
    const onHistory = (msgs) => setChatMessages(msgs || []);
    const onMessage = (msg) => setChatMessages(prev => [...prev.slice(-99), msg]);
    socket.on('dashboard-chat-history', onHistory);
    socket.on('dashboard-chat-message', onMessage);
    return () => {
      socket.off('dashboard-chat-history', onHistory);
      socket.off('dashboard-chat-message', onMessage);
    };
  }, [user]);

  const sendChatMessage = () => {
    const text = chatInput.trim();
    if (!text) return;
    socket.emit('dashboard-chat-message', { nickname: user?.nickname || 'Anonimo', message: text });
    setChatInput('');
  };

  const handleCreateTournament = () => navigate('/tournament/create');

  useEffect(() => {
    const markUserOffline = () => {
      if (!user) return;
      if (!isTokenValid(localStorage.getItem('token'))) return;
      fetchWithAuth(`${API_URL}/api/mark-offline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: user.id }),
        keepalive: true
      }).catch(() => {});
    };

    window.addEventListener('beforeunload', markUserOffline);

    return () => {
      window.removeEventListener('beforeunload', markUserOffline);
      markUserOffline();
    };
  }, [user]);

  if (!user) return null;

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
          <img src={avatarUrl} alt="Avatar" className="w-14 h-14 rounded-full border-2 border-white shadow-lg object-cover" />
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
      {/* Leaderboard */}
      {/* Tornei e Match affiancati */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Sezione tornei attivi */}
        <div className="bg-gray-100 p-4 rounded-lg shadow-md relative">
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
            <ul className="space-y-4">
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
        <div className="bg-gray-100 p-4 rounded-lg shadow-md relative">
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
            <h2 className="text-xl font-bold">Match Singoli Pubblicati</h2>
            <button
              className="text-sm text-blue-600 underline"
              onClick={fetchMatches}
            >
              Aggiorna
            </button>
          </div>
          <ul>
            {singleMatches.length === 0 && (
              <li className="text-gray-600">Nessun match singolo pubblicato.</li>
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
              const roleForEnter = (isCreator || isPlayer1) ? 'player1' : (isPlayer2 ? 'player2' : 'spettatore');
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
                <li key={match.id} className="py-2 border-b">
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
      {/* Chat pubblica dashboard - pannello orizzontale */}
      <div className="w-full bg-gray-100 p-4 rounded-lg shadow-md">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xl font-bold">Chat pubblica</h2>
          <span className="text-xs text-gray-500">Dashboard</span>
        </div>
        <div className="h-64 overflow-y-auto bg-white rounded border border-gray-200 p-2 space-y-2 text-sm">
          {chatMessages.length === 0 && <div className="text-gray-500">Nessun messaggio.</div>}
          {chatMessages.map((m, idx) => (
            <div key={idx} className="leading-tight">
              <span className="font-semibold text-gray-800">{m.nickname}</span>{' '}
              <span className="text-gray-400 text-[11px]">{new Date(m.timestamp || Date.now()).toLocaleTimeString()}</span>
              <div className="text-gray-700 break-words">{m.message}</div>
            </div>
          ))}
        </div>
        <div className="mt-3 flex gap-2">
          <input
            value={chatInput}
            onChange={e => setChatInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') sendChatMessage(); }}
            className="flex-1 border rounded px-3 py-2"
            placeholder="Scrivi un messaggio..."
          />
          <button
            onClick={sendChatMessage}
            className="bg-indigo-500 hover:bg-indigo-600 text-white px-4 py-2 rounded"
          >
            Invia
          </button>
        </div>
      </div>
      {/* Leaderboard spostata dopo la chat */}
      <div className="w-full bg-gray-100 p-4 rounded-lg shadow-md">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xl font-bold">Classifiche</h2>
          <button
            className="text-sm text-blue-600 underline"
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
              <div>
                <span className="font-semibold">Stanza:</span> {match.roomName}<br />
                <span className="font-semibold">Creatore:</span> {match.creator}<br />
                <span className="font-semibold">Vincitore:</span> {match.winner}<br />
                <span className="font-semibold">Leg:</span>{' '}
                {match.legs ? Object.entries(match.legs).map(([p, v]) => `${p}:${v}`).join(' | ') : 'N/D'}<br />
                <span className="text-xs text-gray-500">Finito il: {match.finishedAt ? new Date(match.finishedAt).toLocaleString() : '-'}</span>
              </div>
            </li>
          ))}
        </ul>
      </div>
      {/* Sezione utenti online (compatta, on-demand) */}
      <div className="fixed right-4 bottom-4">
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
              {onlineUsers.map(u => (
                <li key={u.nickname} className="py-1 border-b last:border-b-0 text-gray-700">
                  {u.nickname}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

export default Dashboard;
