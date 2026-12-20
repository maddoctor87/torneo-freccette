import React, { useEffect, useState } from 'react';
import { signalingSocket as socket } from '../services/signalingSocket';
import { useParams, useNavigate } from 'react-router-dom';
import { fetchWithAuth } from '../utils/fetchWithAuth';
import { API_BASE_URL } from '../config/apiConfig';
import {
  DEFAULT_GAME_TYPE,
  resolveFinishRule,
  resolveInRule,
  resolvePlayMode
} from '../../lib/gameRules.js';

const API_URL = API_BASE_URL;
const API_BASE = API_URL.endsWith('/api') ? API_URL : `${API_URL}/api`;
const restructureBrackets = (flatBrackets) => {
  if (!Array.isArray(flatBrackets)) return [];
  if (Array.isArray(flatBrackets[0])) return flatBrackets;
  return [flatBrackets];
};

function randomGuestName() {
  const animals = ['Leone', 'Tigre', 'Aquila', 'Lupo', 'Falco', 'Orso', 'Volpe', 'Cervo', 'Gufo', 'Puma'];
  const num = Math.floor(Math.random() * 10000);
  const animal = animals[Math.floor(Math.random() * animals.length)];
  return `Guest${animal}${num}`;
}

function TournamentDetails({ user }) {
  const navigate = useNavigate();
  const { id } = useParams();

  const [tournament, setTournament] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [brackets, setBrackets] = useState([]);
  const [error, setError] = useState('');
  const [isOrganizer, setIsOrganizer] = useState(false);
  const [organizerChecked, setOrganizerChecked] = useState(false);
  const [gameMode, setGameMode] = useState('');
  const [standings, setStandings] = useState([]);
  const [matchResults, setMatchResults] = useState({});
  const [infoMsg, setInfoMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [confirmData, setConfirmData] = useState({ type: null, target: null });
  const [loadingUser, setLoadingUser] = useState(true);

  // Recupera dati torneo, partecipanti, brackets, standings
  useEffect(() => {
    if (user === null) {
      setLoadingUser(true);
      return;
    }
    setLoadingUser(false);
    if (!user) {
      navigate('/login');
      return;
    }
    const fetchAll = async () => {
      try {
        const tRes = await fetchWithAuth(`${API_BASE}/tournaments/${id}`);
        if (!tRes.ok) throw new Error('Errore durante il recupero del torneo.');
        const tContentType = tRes.headers.get('content-type');
        if (!tContentType || !tContentType.includes('application/json')) {
          throw new Error('Risposta non valida dal server (non JSON).');
        }
        const tData = await tRes.json();
        setTournament(tData);
        setGameMode(tData.game_mode);

        const pRes = await fetchWithAuth(`${API_BASE}/tournaments/${id}/participants`);
        if (!pRes.ok) throw new Error('Errore durante il recupero dei partecipanti.');
        const pContentType = pRes.headers.get('content-type');
        if (!pContentType || !pContentType.includes('application/json')) {
          throw new Error('Risposta non valida dal server (non JSON).');
        }
        const data = await pRes.json();
        setParticipants(Array.isArray(data) ? data : []);

        const bRes = await fetchWithAuth(`${API_BASE}/tournaments/${id}/brackets`);
        if (!bRes.ok) throw new Error('Errore durante il recupero dei tabelloni.');
        const bContentType = bRes.headers.get('content-type');
        if (!bContentType || !bContentType.includes('application/json')) {
          throw new Error('Risposta non valida dal server (non JSON).');
        }
        const bracketsData = await bRes.json();
        setBrackets(restructureBrackets(bracketsData.brackets));

        const rRes = await fetchWithAuth(`${API_BASE}/tournaments/${id}/match-results`);
        if (rRes.ok) {
          const rContentType = rRes.headers.get('content-type');
          if (rContentType && rContentType.includes('application/json')) {
            const rData = await rRes.json();
            setMatchResults(rData.matchResults || {});
          }
        }

        if (tData.game_mode === 'round-robin') {
          const sRes = await fetchWithAuth(`${API_BASE}/tournaments/${id}/standings`);
          if (sRes.ok) {
            const sContentType = sRes.headers.get('content-type');
            if (sContentType && sContentType.includes('application/json')) {
              const standingsData = await sRes.json();
              setStandings(Array.isArray(standingsData) ? standingsData : standingsData.standings || []);
            }
          }
        }
      } catch (err) {
        setError(err.message);
      }
    };
    fetchAll();
  }, [id, gameMode, user, navigate]);

  // Organizer status
  useEffect(() => {
    if (!user) return;
    const fetchOrganizerStatus = async () => {
      try {
        const res = await fetchWithAuth(`${API_BASE}/tournaments/${id}/is-organizer`);
        if (res.ok) {
          const contentType = res.headers.get('content-type');
          if (contentType && contentType.includes('application/json')) {
            setIsOrganizer((await res.json()).isOrganizer);
          } else {
            setIsOrganizer(false);
          }
        } else {
          setIsOrganizer(false);
        }
      } catch {
        setIsOrganizer(false);
      } finally {
        setOrganizerChecked(true);
      }
    };
    fetchOrganizerStatus();
  }, [id, user]);

  // Socket.IO updates
  useEffect(() => {
    if (!user) return;
    socket.on('tournamentUpdated', (data) => {
      if (data.tournamentId === id) {
        if (['join', 'guestAdded', 'guestDeleted', 'allGuestsDeleted', 'participantDeleted'].includes(data.eventType)) {
          fetchWithAuth(`${API_BASE}/tournaments/${id}/participants`)
            .then(res => res.ok && res.headers.get('content-type')?.includes('application/json') ? res.json() : [])
            .then(data => setParticipants(Array.isArray(data) ? data : []));
        } else if (data.eventType === 'brackets') {
          fetchWithAuth(`${API_BASE}/tournaments/${id}/brackets`)
            .then(res => res.ok && res.headers.get('content-type')?.includes('application/json') ? res.json() : [])
            .then(data => setBrackets(restructureBrackets(data.brackets)));
        } else if (data.eventType === 'standings') {
          fetchWithAuth(`${API_BASE}/tournaments/${id}/standings`)
            .then(res => res.ok && res.headers.get('content-type')?.includes('application/json') ? res.json() : [])
            .then(d => setStandings(Array.isArray(d) ? d : d?.standings || []));
        } else if (data.eventType === 'arbitroChanged') {
          fetchWithAuth(`${API_BASE}/tournaments/${id}`)
            .then(res => res.ok && res.headers.get('content-type')?.includes('application/json') ? res.json() : null)
            .then(setTournament);
        }
      }
    });
    return () => socket.off('tournamentUpdated');
  }, [id, user]);

  // --- HANDLERS ---

  const handleJoin = async () => {
    setErrorMsg('');
    setInfoMsg('');
    try {
      const response = await fetchWithAuth(`${API_BASE}/tournaments/${id}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) throw new Error(await response.text());
      const contentType = response.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        throw new Error('Risposta non valida dal server (non JSON).');
      }
      setInfoMsg('Iscrizione completata con successo!');
      const pRes = await fetchWithAuth(`${API_BASE}/tournaments/${id}/participants`);
      if (pRes.ok && pRes.headers.get('content-type')?.includes('application/json')) {
        setParticipants(await pRes.json());
      }
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleGenerateBrackets = async () => {
    if (brackets?.length && !window.confirm('Rigenerare i tabelloni? I risultati già inseriti verranno cancellati.')) return;
    setErrorMsg('');
    setInfoMsg('');
    try {
      const response = await fetchWithAuth(`${API_BASE}/tournaments/${id}/generate-brackets`, {
        method: 'POST'
      });
      if (!response.ok) throw new Error(await response.text());
      const contentType = response.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        throw new Error('Risposta non valida dal server (non JSON).');
      }
      const data = await response.json();
      setBrackets(restructureBrackets(data.brackets));
      setMatchResults({});
      setInfoMsg('Tabelloni generati con successo!');
      const pRes = await fetchWithAuth(`${API_BASE}/tournaments/${id}/participants`);
      if (pRes.ok && pRes.headers.get('content-type')?.includes('application/json')) {
        setParticipants(await pRes.json());
      }
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleAddGuest = async () => {
    setErrorMsg('');
    setInfoMsg('');
    const nickname = randomGuestName();
    try {
      const response = await fetchWithAuth(`${API_BASE}/tournaments/${id}/add-guest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname }),
      });
      if (!response.ok) throw new Error(await response.text());
      const contentType = response.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        throw new Error('Risposta non valida dal server (non JSON).');
      }
      setInfoMsg(`Ospite aggiunto: ${nickname}`);
      const pRes = await fetchWithAuth(`${API_BASE}/tournaments/${id}/participants`);
      if (pRes.ok && pRes.headers.get('content-type')?.includes('application/json')) {
        setParticipants(await pRes.json());
      }
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleDeleteParticipant = async (nickname) => {
    setErrorMsg('');
    setInfoMsg('');
    try {
      const response = await fetchWithAuth(`${API_BASE}/tournaments/${id}/participants/${encodeURIComponent(nickname)}`, {
        method: 'DELETE'
      });
      const contentType = response.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        throw new Error('Risposta non valida dal server (non JSON).');
      }
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || data.message || 'Errore');
      setInfoMsg('Partecipante eliminato!');
      const pRes = await fetchWithAuth(`${API_BASE}/tournaments/${id}/participants`);
      if (pRes.ok && pRes.headers.get('content-type')?.includes('application/json')) {
        setParticipants(await pRes.json());
      }
    } catch (err) {
      setErrorMsg(err.message);
    }
    setConfirmData({ type: null, target: null });
  };

  const handleDeleteTournament = async () => {
    setErrorMsg('');
    setInfoMsg('');
    try {
      const response = await fetchWithAuth(`${API_BASE}/tournaments/${id}`, {
        method: 'DELETE'
      });
      const contentType = response.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        throw new Error('Risposta non valida dal server (non JSON).');
      }
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || data.message || 'Errore');
      setInfoMsg('Torneo eliminato!');
      setTimeout(() => navigate('/dashboard'), 1000);
    } catch (err) {
      setErrorMsg(err.message);
    }
    setConfirmData({ type: null, target: null });
  };

  const handleDeleteAllGuests = async () => {
    if (!window.confirm('Eliminare tutti gli ospiti del torneo?')) return;
    setErrorMsg('');
    setInfoMsg('');
    try {
      const response = await fetchWithAuth(`${API_BASE}/tournaments/${id}/participants/all-guests`, {
        method: 'DELETE'
      });
      const contentType = response.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        throw new Error('Risposta non valida dal server (non JSON).');
      }
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || data.message || 'Errore');
      setInfoMsg('Tutti gli ospiti eliminati!');
      const pRes = await fetchWithAuth(`${API_BASE}/tournaments/${id}/participants`);
      if (pRes.ok && pRes.headers.get('content-type')?.includes('application/json')) {
        setParticipants(await pRes.json());
      }
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleCheckboxChange = (roundIndex, matchIndex, player, legIndex) => {
    setMatchResults(prev => {
      const key = `${roundIndex}-${matchIndex}`;
      // Recupera i nomi reali dai brackets
      const match = prev[key] || { player1: [], player2: [] };
      const arr = player === 'player1' ? match.player1 : match.player2;
      // Recupera i nickname reali dal tabellone
      const player1Name = brackets?.[roundIndex]?.[matchIndex]?.player1 || '';
      const player2Name = brackets?.[roundIndex]?.[matchIndex]?.player2 || '';
      let updated;
      if (arr.includes(legIndex)) {
        updated = {
          ...prev,
          [key]: {
            ...match,
            [player]: arr.filter(i => i !== legIndex),
            player1Name,
            player2Name
          }
        };
      } else {
        // Limite massimo di partite vinto per best_of
        const bestOf = Number(tournament?.best_of) || 5;
        if (arr.length < bestOf) {
          updated = {
            ...prev,
            [key]: {
              ...match,
              [player]: [...arr, legIndex],
              player1Name,
              player2Name
            }
          };
        } else {
          updated = prev;
        }
      }
      // Salva su backend
      saveMatchResults(updated);
      return updated;
    });
  };

  const saveMatchResults = async (results) => {
    const saveRes = await fetchWithAuth(`${API_BASE}/tournaments/${id}/match-results`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matchResults: results }),
    });
    if (!saveRes?.ok) {
      const err = saveRes ? await saveRes.json().catch(() => ({})) : {};
      setErrorMsg(err.error || 'Risultato non salvato.');
      // annulla la spunta ottimistica ricaricando lo stato reale
      const rRes = await fetchWithAuth(`${API_BASE}/tournaments/${id}/match-results`);
      if (rRes?.ok) setMatchResults((await rRes.json()).matchResults || {});
      return;
    }
    if (gameMode === 'elimination') {
      // il server fa avanzare i vincitori: ricarica il tabellone
      const bRes = await fetchWithAuth(`${API_BASE}/tournaments/${id}/brackets`);
      if (bRes?.ok) setBrackets(restructureBrackets((await bRes.json()).brackets));
    }
    // Aggiorna la classifica subito dopo il salvataggio
    if (gameMode === 'round-robin') {
      const sRes = await fetchWithAuth(`${API_BASE}/tournaments/${id}/standings`);
      if (sRes.ok) {
        const sContentType = sRes.headers.get('content-type');
        if (sContentType && sContentType.includes('application/json')) {
          const standingsData = await sRes.json();
          setStandings(Array.isArray(standingsData) ? standingsData : standingsData.standings || []);
        }
      }
    }
  };

  // --- NOMINA ARBITRO ---
  const handleNominaArbitro = async (nickname) => {
    setErrorMsg('');
    setInfoMsg('');
    try {
      const res = await fetchWithAuth(`${API_BASE}/tournaments/${id}/set-arbitro`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname }),
      });
      if (!res.ok) throw new Error('Errore nella nomina arbitro');
      setInfoMsg(`Arbitro nominato: ${nickname}`);
      // Aggiorna torneo
      const tRes = await fetchWithAuth(`${API_BASE}/tournaments/${id}`);
      if (tRes.ok && tRes.headers.get('content-type')?.includes('application/json')) {
        setTournament(await tRes.json());
      }
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  // --- ROOM MATCH: usa modello single match ---
  const openMatchRoom = (roundIndex, matchIndex, match) => {
    if (!match?.room_id) return;
    let role = 'spettatore';
    if (user.nickname === match.player1) role = 'player1';
    else if (user.nickname === match.player2) role = 'player2';
    else if (user.nickname === tournament.arbitro || user.nickname === tournament.organizer) role = 'arbitro';
    const gameType = tournament.variant || DEFAULT_GAME_TYPE;
    const finishRule = resolveFinishRule(tournament.finish_rule);
    const inRule = resolveInRule(gameType, tournament.in_rule);
    const playMode = resolvePlayMode(tournament.play_mode);
    const title = `${tournament.name} • R${roundIndex + 1}M${matchIndex + 1}`;
    const query = new URLSearchParams({
      role,
      nickname: user.nickname,
      title,
      creator: match.player1 || tournament.organizer,
      gameType,
      bestOf: String(tournament.best_of || 1),
      maxPlayers: '2',
      finishRule,
      inRule,
      playMode,
      startRule: 'random',
      settingsConfirmed: 'true'
    }).toString();
    navigate(`/single-match/${match.room_id}?${query}`);
  };

  const winTarget = Math.ceil((Number(tournament?.best_of) || 1) / 2);

  const getSlotLabel = (match, slot, roundIndex, matchIndex) => {
    const value = slot === 'player1' ? match.player1 : match.player2;
    if (value) return value;
    if (tournament?.game_mode === 'elimination' && roundIndex > 0) {
      const prevRound = roundIndex;
      const prevMatch = slot === 'player1' ? matchIndex * 2 + 1 : matchIndex * 2 + 2;
      return `Vincitore R${prevRound}M${prevMatch}`;
    }
    if ((slot === 'player1' && match.player2) || (slot === 'player2' && match.player1)) {
      return 'Riposo';
    }
    return 'Da definire';
  };

  const getWinnerName = (match, result) => {
    if (match.player1 && !match.player2) return match.player1;
    if (match.player2 && !match.player1) return match.player2;
    if (!match.player1 || !match.player2) return null;
    const p1Wins = Array.isArray(result?.player1) ? result.player1.length : 0;
    const p2Wins = Array.isArray(result?.player2) ? result.player2.length : 0;
    if (p1Wins >= winTarget) return match.player1;
    if (p2Wins >= winTarget) return match.player2;
    return null;
  };

  // --- RENDER ---

  if (loadingUser) return <p>Caricamento utente...</p>;
  if (!user) return null;
  if (error) return <p className="text-red-500">{error}</p>;
  if (!tournament) return <p>Caricamento del torneo...</p>;
  if (!Array.isArray(participants)) return <p>Caricamento dei partecipanti...</p>;

  return (
    <div className="container mx-auto px-2 py-4">
      {/* NAVBAR INFO E BOTTONI */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between bg-white rounded-lg shadow p-4 mb-6 gap-4">
        <div>
          <h1 className="text-2xl font-bold">{tournament.name}</h1>
          <div className="text-sm text-gray-600">
            <span className="mr-4">Organizzatore: <b>{tournament.organizer}</b></span>
            <span className="mr-4">Data: {new Date(tournament.start_time).toLocaleString()}</span>
            <span className="mr-4">Modalità: {tournament.game_mode === 'elimination' ? 'Eliminazione Diretta' : 'Girone All\'Italiana'}</span>
            <span>Al meglio di: {tournament.best_of}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {Array.isArray(participants) && !participants.some((p) => p.nickname === user.nickname) && (
            <button
              onClick={handleJoin}
              className="bg-green-500 hover:bg-green-600 text-white px-4 py-2 rounded-lg shadow-md"
            >
              Iscriviti al Torneo
            </button>
          )}
          {organizerChecked && isOrganizer && (
            <>
              <button
                onClick={handleGenerateBrackets}
                className="bg-blue-500 hover:bg-blue-600 text-white px-4 py-2 rounded-lg shadow-md"
                disabled={participants.length < 2}
              >
                Genera Tabelloni
              </button>
              <button
                onClick={() => setConfirmData({ type: 'tournament', target: null })}
                className="bg-red-500 hover:bg-red-600 text-white px-4 py-2 rounded-lg shadow-md"
              >
                Elimina Torneo
              </button>
              {tournament.play_mode === 'local' && (
                <>
                  <button
                    onClick={handleAddGuest}
                    className="bg-yellow-500 hover:bg-yellow-600 text-white px-3 py-1 rounded shadow"
                  >
                    Aggiungi Ospite
                  </button>
                  <button
                    onClick={handleDeleteAllGuests}
                    className="bg-gray-500 hover:bg-gray-700 text-white px-3 py-1 rounded shadow"
                  >
                    Elimina tutti gli ospiti
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* MESSAGGI */}
      {infoMsg && <div className="mb-4 p-2 bg-green-100 text-green-700 rounded">{infoMsg}</div>}
      {errorMsg && <div className="mb-4 p-2 bg-red-100 text-red-700 rounded">{errorMsg}</div>}

      {/* SEZIONE ISCRITTI E CLASSIFICA */}
      <div className="flex flex-col md:flex-row gap-6">
        {/* ISCRITTI */}
        <div className="md:w-1/2 bg-white rounded-lg shadow p-4">
          <h2 className="text-xl font-bold mb-2">Partecipanti</h2>
          <ul className="list-disc pl-6">
            {participants.map((participant) => (
              <li key={participant.id || participant.nickname} className="flex items-center gap-2">
                {participant.nickname}
                {participant.role === 'guest' ? ' 👤 Ospite' : ' ⭐ Partecipante'}
                {isOrganizer && (
                  <>
                    <button
                      onClick={() => setConfirmData({ type: 'participant', target: participant.nickname })}
                      className="ml-2 text-red-500 hover:underline text-xs"
                    >
                      Elimina
                    </button>
                    <button
                      onClick={() => handleNominaArbitro(participant.nickname)}
                      className="ml-2 text-blue-500 hover:underline text-xs"
                      disabled={tournament?.arbitro === participant.nickname}
                    >
                      {tournament?.arbitro === participant.nickname ? 'Arbitro' : 'Nomina arbitro'}
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
          {participants.length < 2 && (
            <div className="text-red-500 mb-2">
              Devi avere almeno 2 partecipanti per generare i tabelloni!
            </div>
          )}
        </div>
        {/* CLASSIFICA */}
        {gameMode === 'round-robin' && (
          <div className="md:w-1/2 bg-white rounded-lg shadow p-4">
            <h2 className="text-xl font-bold mb-2">Classifica</h2>
            {standings.length === 0 ? (
              <p className="text-gray-500 text-sm">Nessuna partita giocata.</p>
            ) : (
              <div className="space-y-2">
                {(() => {
                  const maxWins = Math.max(...standings.map(e => e.wins), 1);
                  return standings.map((entry, index) => (
                    <div
                      key={index}
                      className="flex items-center gap-2 p-1 rounded bg-gray-50 shadow-sm"
                      style={{ fontSize: '0.95rem' }}
                    >
                      <span className="w-24 truncate font-medium text-gray-700 flex items-center">
                        {index === 0 && (
                          <span className="inline-block mr-1 bg-yellow-300 text-yellow-900 rounded-full px-1 py-0.5 text-xs font-bold shadow">
                            🏆
                          </span>
                        )}
                        {entry.player}
                      </span>
                      <div className="relative flex-1 h-5 bg-gray-200 rounded overflow-hidden">
                        <div
                          className="absolute left-0 top-0 h-5 bg-gradient-to-r from-blue-400 to-indigo-500 rounded motion-safe:transition-all motion-safe:duration-500"
                          style={{
                            width: `${(entry.wins / maxWins) * 100}%`,
                            minWidth: entry.wins > 0 ? '1.5rem' : 0
                          }}
                        ></div>
                        <span className="absolute left-2 top-0 h-5 flex items-center text-white font-bold drop-shadow text-xs">
                          {entry.wins}
                        </span>
                      </div>
                      <span className="ml-1 text-gray-400 text-xs">{entry.losses} L</span>
                    </div>
                  ));
                })()}
              </div>
            )}
          </div>
        )}
      </div>

      {/* TABELLONE */}
      {Array.isArray(brackets) && brackets.length > 0 && (
        <div className="mt-6">
          <h2 className="text-2xl font-bold">Tabellone</h2>
          {tournament.game_mode === 'elimination' ? (
            <div className="bracket-grid">
              {brackets.map((round, roundIndex) => {
                const roundGap = Math.max(16, 16 * Math.pow(2, roundIndex));
                const roundClass = [
                  'bracket-round',
                  roundIndex === 0 ? 'bracket-first' : '',
                  roundIndex === brackets.length - 1 ? 'bracket-final' : ''
                ].join(' ').trim();
                return (
                  <div
                    key={roundIndex}
                    className={roundClass}
                    style={{ '--round-gap': `${roundGap}px` }}
                  >
                    <div className="bracket-round-title">Turno {roundIndex + 1}</div>
                    {(round || []).map((match, matchIndex) => {
                      const key = `${roundIndex}-${matchIndex}`;
                      const result = matchResults[key] || { player1: [], player2: [] };
                      const winner = getWinnerName(match, result);
                      const roomReady = Boolean(match?.room_id && match.player1 && match.player2);
                      const player1Label = getSlotLabel(match, 'player1', roundIndex, matchIndex);
                      const player2Label = getSlotLabel(match, 'player2', roundIndex, matchIndex);
                      const allowPlayer1 = match.player1 && match.player2 && !winner && isOrganizer;
                      const allowPlayer2 = match.player1 && match.player2 && !winner && isOrganizer;
                      return (
                        <div key={matchIndex} className="bracket-match">
                          <div className={`bracket-slot ${winner === match.player1 ? 'is-winner' : ''}`}>
                            <span className="name">{player1Label}</span>
                            {match.player1 && match.player2 && (
                              <span className="score">
                                {[...Array(Number(tournament.best_of) || 1).keys()].map(i => (
                                  <input
                                    key={`p1-${i}`}
                                    type="checkbox"
                                    checked={result.player1.includes(i)}
                                    disabled={!allowPlayer1}
                                    onChange={() => handleCheckboxChange(roundIndex, matchIndex, 'player1', i)}
                                  />
                                ))}
                              </span>
                            )}
                          </div>
                          <div className={`bracket-slot ${winner === match.player2 ? 'is-winner' : ''}`}>
                            <span className="name">{player2Label}</span>
                            {match.player1 && match.player2 && (
                              <span className="score">
                                {[...Array(Number(tournament.best_of) || 1).keys()].map(i => (
                                  <input
                                    key={`p2-${i}`}
                                    type="checkbox"
                                    checked={result.player2.includes(i)}
                                    disabled={!allowPlayer2}
                                    onChange={() => handleCheckboxChange(roundIndex, matchIndex, 'player2', i)}
                                  />
                                ))}
                              </span>
                            )}
                          </div>
                          <div className="bracket-actions">
                            {winner && (
                              <span className="bracket-winner">Vincitore: {winner}</span>
                            )}
                            <button
                              type="button"
                              className="bracket-button"
                              disabled={!roomReady}
                              onClick={() => openMatchRoom(roundIndex, matchIndex, match)}
                            >
                              {roomReady ? 'Apri match' : 'In attesa'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col gap-6">
              {brackets.map((round, roundIndex) => (
                Array.isArray(round) ? (
                  <div key={roundIndex} className="round-card flex flex-col items-center border rounded-lg shadow-md bg-white p-4">
                    <h3 className="text-xl font-bold mb-2">Turno {roundIndex + 1}</h3>
                    {round.map((match, matchIndex) => {
                      if (match.player1 && match.player2) {
                        const key = `${roundIndex}-${matchIndex}`;
                        const result = matchResults[key] || { player1: [], player2: [] };
                        const matchFinished =
                          result.player1.length >= winTarget ||
                          result.player2.length >= winTarget;
                        const player1Wins = result.player1.length;
                        const player2Wins = result.player2.length;
                        const roomReady = Boolean(match?.room_id);

                        return (
                          <div
                            key={matchIndex}
                            className="bracket-match p-2 border-b w-full flex flex-col md:flex-row md:justify-between items-center"
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-semibold">{match.player1}</span>
                              <div className="flex gap-1">
                                {[...Array(Number(tournament.best_of) || 1).keys()].map(i => (
                                  <input
                                    key={i}
                                    type="checkbox"
                                    checked={result.player1.includes(i)}
                                    disabled={matchFinished || !isOrganizer}
                                    onChange={() => handleCheckboxChange(roundIndex, matchIndex, 'player1', i)}
                                  />
                                ))}
                              </div>
                            </div>
                            <span className="text-gray-500 my-2 md:my-0">vs</span>
                            <div className="flex items-center gap-2">
                              <div className="flex gap-1">
                                {[...Array(Number(tournament.best_of) || 1).keys()].map(i => (
                                  <input
                                    key={i}
                                    type="checkbox"
                                    checked={result.player2.includes(i)}
                                    disabled={matchFinished || !isOrganizer}
                                    onChange={() => handleCheckboxChange(roundIndex, matchIndex, 'player2', i)}
                                  />
                                ))}
                              </div>
                              <span className="font-semibold">{match.player2}</span>
                            </div>
                            {matchFinished && (
                              <span className="ml-4 text-green-600 font-bold">
                                Vincitore: {player1Wins >= winTarget ? match.player1 : match.player2}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => openMatchRoom(roundIndex, matchIndex, match)}
                              className="ml-4 text-blue-500 hover:underline text-xs"
                              disabled={!roomReady}
                            >
                              {roomReady ? 'Apri match' : 'In attesa'}
                            </button>
                          </div>
                        );
                      }
                      return (
                        <div
                          key={matchIndex}
                          className="bracket-match p-2 border-b w-full flex justify-center text-gray-500"
                        >
                          {(match.player1 || match.player2)} riposa
                        </div>
                      );
                    })}
                  </div>
                ) : null
              ))}
            </div>
          )}
        </div>
      )}

      {/* MODALI di conferma */}
      {confirmData.type === 'participant' && (
        <div className="fixed inset-0 bg-black bg-opacity-40 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg shadow-lg p-6 max-w-xs w-full">
            <h3 className="text-lg font-bold mb-2">Conferma eliminazione</h3>
            <p className="mb-4">Vuoi davvero eliminare <b>{confirmData.target}</b> dal torneo?</p>
            <div className="flex justify-end gap-2">
              <button
                className="px-3 py-1 rounded bg-gray-200 hover:bg-gray-300"
                onClick={() => setConfirmData({ type: null, target: null })}
              >
                Annulla
              </button>
              <button
                className="px-3 py-1 rounded bg-red-500 text-white hover:bg-red-600"
                onClick={() => handleDeleteParticipant(confirmData.target)}
              >
                Elimina
              </button>
            </div>
          </div>
        </div>
      )}
      {confirmData.type === 'tournament' && (
        <div className="fixed inset-0 bg-black bg-opacity-40 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg shadow-lg p-6 max-w-xs w-full">
            <h3 className="text-lg font-bold mb-2">Conferma eliminazione torneo</h3>
            <p className="mb-4">Vuoi davvero eliminare questo torneo?</p>
            <div className="flex justify-end gap-2">
              <button
                className="px-3 py-1 rounded bg-gray-200 hover:bg-gray-300"
                onClick={() => setConfirmData({ type: null, target: null })}
              >
                Annulla
              </button>
              <button
                className="px-3 py-1 rounded bg-red-500 text-white hover:bg-red-600"
                onClick={handleDeleteTournament}
              >
                Elimina
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default TournamentDetails;
