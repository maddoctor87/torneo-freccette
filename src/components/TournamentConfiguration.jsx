import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { fetchWithAuth } from '../utils/fetchWithAuth';
import {
  DEFAULT_FINISH_RULE,
  DEFAULT_IN_RULE,
  DEFAULT_PLAY_MODE,
  getDefaultInRule
} from '../../lib/gameRules.js';

const API_URL = import.meta.env.VITE_API_URL;
const API_BASE = API_URL.endsWith('/api') ? API_URL : `${API_URL}/api`;

function TournamentConfiguration({ user, setUser }) {
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [startHour, setStartHour] = useState('');
  const [numPlayers, setNumPlayers] = useState(2);
  const [tournamentType, setTournamentType] = useState('elimination');
  const [gameMode, setGameMode] = useState('');
  const [bestOf, setBestOf] = useState('');
  const [playMode, setPlayMode] = useState(DEFAULT_PLAY_MODE);
  const [finishRule, setFinishRule] = useState(DEFAULT_FINISH_RULE);
  const [inRule, setInRule] = useState(DEFAULT_IN_RULE);
  const inRuleTouchedRef = useRef(false);
  const [tournamentId, setTournamentId] = useState(null);
  const navigate = useNavigate();

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      setUser(null);
      return;
    }
    fetchWithAuth(`${API_BASE}/me`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(res => {
        const contentType = res.headers.get('content-type');
        if (res.ok && contentType && contentType.includes('application/json')) return res.json();
        if (res.status === 401 || res.status === 403) {
          return fetchWithAuth(`${API_BASE}/refresh-token`, {
            method: 'POST',
            credentials: 'include',
          })
            .then(r => {
              const contentType = r.headers.get('content-type');
              if (r.ok && contentType && contentType.includes('application/json')) return r.json();
              return null;
            })
            .then(data => {
              if (data && data.token) {
                localStorage.setItem('token', data.token);
                setUser(data.user);
                return data.user;
              } else {
                setUser(null);
                localStorage.removeItem('token');
                return null;
              }
            });
        }
        return null;
      })
      .then(data => {
        if (data && !user) setUser(data);
        else if (!data) {
          setUser(null);
          localStorage.removeItem('token');
        }
      })
      .catch(() => {
        setUser(null);
        localStorage.removeItem('token');
      });
    // eslint-disable-next-line
  }, []);

  useEffect(() => {
    if (inRuleTouchedRef.current) return;
    setInRule(getDefaultInRule(gameMode));
  }, [gameMode]);

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (bestOf % 2 === 0) {
      alert('Il numero di partite al meglio di deve essere dispari.');
      return;
    }

    const structure = numPlayers > 2 ? tournamentType : 'single';
    // Combina data e ora in formato ISO
    const startTime = startDate && startHour ? `${startDate}T${startHour}` : '';

    try {
      const response = await fetchWithAuth(`${API_BASE}/create-tournament`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('token')}`,
        },
        body: JSON.stringify({
          name,
          startTime,
          numPlayers,
          gameMode: structure,
          variant: gameMode,
          bestOf,
          finishRule,
          inRule,
          playMode,
          organizerNickname: user.nickname,
        }),
      });

      const contentType = response.headers.get('content-type');
      if (!response.ok) throw new Error('Errore durante la creazione del torneo.');
      if (!contentType || !contentType.includes('application/json')) {
        throw new Error('Risposta non valida dal server (non JSON).');
      }

      const data = await response.json();
      setTournamentId(data.id);
      alert('Torneo creato con successo!');
    } catch (error) {
      console.error('Errore:', error.message);
      alert('Errore durante la creazione del torneo.');
    }
  };

  const handlePublish = async () => {
    if (!tournamentId) {
      alert('Devi prima creare il torneo.');
      return;
    }
    try {
      const response = await fetchWithAuth(
        `${API_BASE}/tournaments/${tournamentId}/publish`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${localStorage.getItem('token')}`,
          },
        }
      );
      const contentType = response.headers.get('content-type');
      if (!response.ok) throw new Error('Errore durante la pubblicazione del torneo.');
      if (!contentType || !contentType.includes('application/json')) {
        throw new Error('Risposta non valida dal server (non JSON).');
      }
      alert('Torneo pubblicato con successo!');
      navigate('/dashboard');
    } catch (error) {
      console.error('Errore:', error.message);
      alert('Errore durante la pubblicazione del torneo.');
    }
  };

  return (
    <div className="container mx-auto px-4 py-6">
      <h1 className="text-3xl font-bold mb-4">Configura il tuo Torneo</h1>
      <form onSubmit={handleSubmit} className="bg-white p-6 rounded-lg shadow-md">
        {/* Nome torneo */}
        <div className="mb-4">
          <label htmlFor="name" className="block text-sm font-medium text-gray-700">
            Nome del Torneo
          </label>
          <input
            type="text"
            id="name"
            value={name}
            onChange={e => setName(e.target.value)}
            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm"
            required
          />
        </div>
        {/* Data */}
        <div className="mb-4">
          <label htmlFor="startDate" className="block text-sm font-medium text-gray-700">
            Data di Inizio
          </label>
          <input
            type="date"
            id="startDate"
            value={startDate}
            onChange={e => setStartDate(e.target.value)}
            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm"
            required
          />
        </div>
        {/* Ora */}
        <div className="mb-4">
          <label htmlFor="startHour" className="block text-sm font-medium text-gray-700">
            Orario di Inizio
          </label>
          <input
            type="time"
            id="startHour"
            value={startHour}
            onChange={e => setStartHour(e.target.value)}
            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm"
            required
          />
        </div>
        {startDate && startHour && (
          <div className="mb-4 text-green-700 text-sm">
            Inizio torneo: {startDate} alle {startHour}
          </div>
        )}
        <div className="mb-4">
          <label htmlFor="numPlayers" className="block text-sm font-medium text-gray-700">
            Numero di Giocatori
          </label>
          <input
            type="number"
            id="numPlayers"
            min={2}
            value={numPlayers}
            onChange={e => setNumPlayers(Number(e.target.value))}
            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm"
            required
          />
        </div>

        {numPlayers > 2 && (
          <div className="mb-4">
            <label htmlFor="tournamentType" className="block text-sm font-medium text-gray-700">
              Tipo di Torneo
            </label>
            <select
              id="tournamentType"
              value={tournamentType}
              onChange={e => setTournamentType(e.target.value)}
              className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm"
              required
            >
              <option value="elimination">Eliminazione Diretta</option>
              <option value="round-robin">Girone All'Italiana</option>
              <option value="groups-elimination">Gironi + Eliminazione</option>
            </select>
          </div>
        )}

        <div className="mb-4">
          <label htmlFor="gameMode" className="block text-sm font-medium text-gray-700">
            Modalità di Gioco
          </label>
          <select
            id="gameMode"
            value={gameMode}
            onChange={e => setGameMode(e.target.value)}
            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm"
            required
          >
            <option value="">Seleziona una modalità</option>
            <option value="501">501</option>
            <option value="301">301</option>
            <option value="801">801</option>
            <option value="cricket">Cricket</option>
            <option value="cutthroat_cricket">Cut Throat Cricket</option>
            <option value="shanghai">Shanghai</option>
            <option value="killer">Killer</option>
            <option value="around_the_clock">Around the Clock</option>
            <option value="halve_it">Halve It</option>
            <option value="mickey_mouse">Mickey Mouse</option>
            <option value="baseball">Baseball</option>
            <option value="golf">Golf</option>
            <option value="football">Football</option>
            <option value="hare_and_hounds">Hare and Hounds</option>
            <option value="round_the_board">Round the Board</option>
            <option value="treble_twenty">Treble Twenty</option>
            <option value="fives">Fives</option>
            <option value="noughts_and_crosses">Noughts and Crosses</option>
            <option value="hare_and_tortoise">Hare and Tortoise</option>
            <option value="tactics">Tactics</option>
            <option value="other">Altro</option>
          </select>
        </div>
        <div className="mb-4">
          <label htmlFor="bestOf" className="block text-sm font-medium text-gray-700">
            Partite al Meglio di
          </label>
          <input
            type="number"
            id="bestOf"
            min={1}
            step={2}
            value={bestOf}
            onChange={e => setBestOf(e.target.value)}
            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm"
            required
          />
        </div>
        <div className="mb-4">
          <label htmlFor="playMode" className="block text-sm font-medium text-gray-700">
            Tipo partita
          </label>
          <select
            id="playMode"
            value={playMode}
            onChange={e => setPlayMode(e.target.value)}
            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm"
          >
            <option value="online">Online</option>
            <option value="local">Locale (senza video)</option>
          </select>
        </div>
        <div className="mb-4">
          <label htmlFor="finishRule" className="block text-sm font-medium text-gray-700">
            Chiusura (01)
          </label>
          <select
            id="finishRule"
            value={finishRule}
            onChange={e => setFinishRule(e.target.value)}
            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm"
          >
            <option value="single-out">Single Out</option>
            <option value="double-out">Double Out</option>
          </select>
        </div>
        <div className="mb-4">
          <label htmlFor="inRule" className="block text-sm font-medium text-gray-700">
            Inizio (01)
          </label>
          <select
            id="inRule"
            value={inRule}
            onChange={e => {
              inRuleTouchedRef.current = true;
              setInRule(e.target.value);
            }}
            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm"
          >
            <option value="any-in">Any In</option>
            <option value="double-in">Double In</option>
          </select>
        </div>
        <button
          type="submit"
          className="w-full bg-indigo-500 hover:bg-indigo-600 text-white py-2 px-4 rounded-md shadow-md"
        >
          Salva Configurazione
        </button>
      </form>
      {tournamentId && (
        <button
          onClick={handlePublish}
          className="mt-4 w-full bg-green-500 hover:bg-green-600 text-white py-2 px-4 rounded-md shadow-md"
        >
          Pubblica Torneo
        </button>
      )}
    </div>
  );
}

export default TournamentConfiguration;
