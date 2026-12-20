import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { v4 as uuidv4 } from "uuid";
import { getToken } from "../services/AuthService";
import {
  DEFAULT_FINISH_RULE,
  DEFAULT_GAME_TYPE,
  DEFAULT_IN_RULE,
  DEFAULT_PLAY_MODE,
  DEFAULT_START_RULE,
  getDefaultInRule
} from "../../lib/gameRules.js";

function isAuthDebugEnabled() {
  if (import.meta.env.VITE_AUTH_DEBUG === 'true') return true;
  try {
    return localStorage.getItem('authDebug') === '1';
  } catch {
    return false;
  }
}

function authDebugLog(event, details = {}) {
  if (!isAuthDebugEnabled()) return;
  const timestamp = new Date().toISOString();
  console.info(`[AUTH_DEBUG][${timestamp}] ${event}`, details);
}

export default function SingleMatchCreate({ user }) {
  const navigate = useNavigate();
  const nickname = user?.nickname || "player1";
  const [gameType, setGameType] = useState(DEFAULT_GAME_TYPE);
  const [bestOf, setBestOf] = useState(3);
  const [maxPlayers, setMaxPlayers] = useState(2);
  const [finishRule, setFinishRule] = useState(DEFAULT_FINISH_RULE);
  const [inRule, setInRule] = useState(DEFAULT_IN_RULE);
  const [startRule, setStartRule] = useState(DEFAULT_START_RULE);
  const [title, setTitle] = useState(`Match di ${nickname}`);
  const [playMode, setPlayMode] = useState(DEFAULT_PLAY_MODE);
  const [player1Name, setPlayer1Name] = useState(user?.nickname || "Guest1");
  const [player2Name, setPlayer2Name] = useState("Guest2");
  const [error, setError] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const inRuleTouchedRef = useRef(false);

  useEffect(() => {
    if (user?.nickname) {
      setPlayer1Name(user.nickname);
      setTitle((prev) => prev || `Match di ${user.nickname}`);
    }
  }, [user]);

  useEffect(() => {
    if (playMode === "local") {
      setMaxPlayers(2);
    }
  }, [playMode]);

  useEffect(() => {
    if (inRuleTouchedRef.current) return;
    setInRule(getDefaultInRule(gameType));
  }, [gameType]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    
    if (playMode === "online" && !user?.nickname) {
      setError("Per la modalità online devi essere loggato.");
      return;
    }
    
    setIsCreating(true);
    
    try {
      // Percorso semplificato per match locali: nessuna chiamata API, solo navigazione con parametri
      if (playMode === "local") {
        const creator = (player1Name || nickname || "Guest1").trim();
        const player2 = (player2Name || "Guest2").trim();
        const matchId = uuidv4().slice(0, 8);

        const query = new URLSearchParams({
          creator,
          gameType,
          bestOf: String(bestOf),
          maxPlayers: '2',
          finishRule,
          inRule,
          startRule,
          settingsConfirmed: 'true',
          playMode,
          nickname: nickname || user?.nickname || '',
          player1Name: creator,
          player2Name: player2
        }).toString();

        console.log('[SingleMatchCreate] Navigating (local mode) with params:', {
          creator,
          player2,
          playMode,
          queryString: query
        });

        navigate(`/single-match/${matchId}?${query}`, { replace: true });
        return;
      }

      // Crea il match online nel database (richiede autenticazione)
      const creator = nickname;
      const url = `${import.meta.env.VITE_API_URL}/api/single-matches`;
      const token = getToken();

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: 'include',
        body: JSON.stringify({
          title: title || `Match di ${nickname}`,
          gameType,
          bestOf: Number(bestOf),
          maxPlayers: Number(maxPlayers),
          finishRule,
          startRule,
          inRule,
          playMode,
          settingsConfirmed: true,
          player1Name: "",
          player2Name: ""
        })
      });
      authDebugLog('single-match:create-response', {
        status: response.status,
        ok: response.ok,
        hasToken: !!token,
        userNickname: user?.nickname || null
      });
      
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          authDebugLog('single-match:create-auth-failed', {
            status: response.status
          });
          setError("Sessione scaduta o non valida. Effettua di nuovo il login.");
          return;
        }
        throw new Error('Errore creazione match');
      }
      
      const matchData = await response.json();
      const matchId = matchData.id;
      
      // Naviga alla room con tutti i parametri di configurazione  
      const safePlayer1 = playMode === "local" ? (player1Name || nickname || "Guest1").trim() : "";
      const safePlayer2 = playMode === "local" ? (player2Name || "Guest2").trim() : "";
      
      const query = new URLSearchParams({
        creator: safePlayer1 || nickname,
        gameType,
        bestOf: String(bestOf),
        maxPlayers: playMode === "local" ? '2' : String(maxPlayers),
        finishRule,
        inRule,
        startRule,
        settingsConfirmed: 'true',
        playMode,
        nickname: nickname || user?.nickname || '',
        player1Name: safePlayer1,
        player2Name: safePlayer2
      }).toString();
      
      console.log('[SingleMatchCreate] Navigating with params:', {
        safePlayer1,
        safePlayer2,
        playMode,
        queryString: query
      });
      
      navigate(`/single-match/${matchId}?${query}`, { replace: true });
    } catch (err) {
      setError(err.message || 'Errore nella creazione del match.');
      console.error('Errore creazione match:', err);
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div className="max-w-xl mx-auto bg-white rounded shadow p-6 mt-8">
      <h1 className="text-2xl font-bold mb-4">Crea Match Singolo</h1>
      {error && (
        <div className="mb-4 p-3 bg-red-100 text-red-700 rounded">
          {error}
        </div>
      )}
      <form className="space-y-4" onSubmit={handleSubmit}>
        <div>
          <label htmlFor="singlematchcreate-f1" className="block text-sm font-semibold mb-1">Titolo</label>
          <input id="singlematchcreate-f1"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full border rounded px-3 py-2"
          />
        </div>
        <div>
          <label htmlFor="singlematchcreate-f2" className="block text-sm font-semibold mb-1">Tipo di gioco</label>
          <select id="singlematchcreate-f2"
            value={gameType}
            onChange={(e) => setGameType(e.target.value)}
            className="w-full border rounded px-3 py-2"
          >
            <option value="501">501</option>
            <option value="301">301</option>
            <option value="701">701</option>
            <option value="801">801</option>
            <option value="cricket">Cricket</option>
          </select>
        </div>
        <div>
          <label htmlFor="singlematchcreate-f3" className="block text-sm font-semibold mb-1">Al meglio di</label>
          <select id="singlematchcreate-f3"
            value={bestOf}
            onChange={(e) => setBestOf(Number(e.target.value))}
            className="w-full border rounded px-3 py-2"
          >
            <option value={1}>1</option>
            <option value={3}>3</option>
            <option value={5}>5</option>
            <option value={7}>7</option>
          </select>
        </div>
        <div>
          <label htmlFor="singlematchcreate-f4" className="block text-sm font-semibold mb-1">Numero massimo iscritti</label>
          <input id="singlematchcreate-f4"
            type="number"
            min={2}
            max={8}
            value={maxPlayers}
            onChange={(e) => setMaxPlayers(Number(e.target.value))}
            className="w-full border rounded px-3 py-2"
            disabled={playMode === "local"}
          />
        </div>
        <div>
          <label htmlFor="singlematchcreate-f5" className="block text-sm font-semibold mb-1">Tipo partita</label>
          <select id="singlematchcreate-f5"
            value={playMode}
            onChange={(e) => setPlayMode(e.target.value)}
            className="w-full border rounded px-3 py-2"
          >
            <option value="online">Online (video)</option>
            <option value="local">Locale (senza video)</option>
          </select>
        </div>
        {playMode === "local" && (
          <div className="space-y-3">
            <div>
              <label htmlFor="singlematchcreate-f6" className="block text-sm font-semibold mb-1">Player 1</label>
              <input id="singlematchcreate-f6"
                type="text"
                value={player1Name}
                onChange={(e) => setPlayer1Name(e.target.value)}
                className="w-full border rounded px-3 py-2"
              />
            </div>
            <div>
              <label htmlFor="singlematchcreate-f7" className="block text-sm font-semibold mb-1">Player 2 (Guest)</label>
              <input id="singlematchcreate-f7"
                type="text"
                value={player2Name}
                onChange={(e) => setPlayer2Name(e.target.value)}
                className="w-full border rounded px-3 py-2"
              />
            </div>
          </div>
        )}
        <div>
          <label htmlFor="singlematchcreate-f8" className="block text-sm font-semibold mb-1">Chiusura</label>
          <select id="singlematchcreate-f8"
            value={finishRule}
            onChange={(e) => setFinishRule(e.target.value)}
            className="w-full border rounded px-3 py-2"
          >
            <option value="single-out">Single Out</option>
            <option value="double-out">Double Out</option>
          </select>
        </div>
        <div>
          <label htmlFor="singlematchcreate-f9" className="block text-sm font-semibold mb-1">Inizio punteggio</label>
          <select id="singlematchcreate-f9"
            value={inRule}
            onChange={(e) => {
              inRuleTouchedRef.current = true;
              setInRule(e.target.value);
            }}
            className="w-full border rounded px-3 py-2"
          >
            <option value="any-in">Any In</option>
            <option value="double-in">Double In</option>
          </select>
        </div>
        <div>
          <label htmlFor="singlematchcreate-f10" className="block text-sm font-semibold mb-1">Chi inizia</label>
          <select id="singlematchcreate-f10"
            value={startRule}
            onChange={(e) => setStartRule(e.target.value)}
            className="w-full border rounded px-3 py-2"
          >
            <option value="random">Random</option>
            <option value="bull-off">Bull-off / Bull-up</option>
            <option value="high-dart">High Dart</option>
          </select>
        </div>
        <button
          type="submit"
          className="bg-green-600 text-white px-4 py-2 rounded shadow disabled:opacity-50"
          disabled={isCreating || (playMode === "online" && !user?.nickname)}
        >
          {isCreating ? "Creazione in corso..." : "Conferma impostazioni e crea"}
        </button>
        {playMode === "online" && !user?.nickname && (
          <div className="text-sm text-red-600">Per la modalità online devi essere loggato.</div>
        )}
      </form>
    </div>
  );
}
