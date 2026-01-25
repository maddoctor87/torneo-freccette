import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { v4 as uuidv4 } from "uuid";
import { fetchWithAuth } from "../utils/fetchWithAuth";
import {
  DEFAULT_FINISH_RULE,
  DEFAULT_GAME_TYPE,
  DEFAULT_IN_RULE,
  DEFAULT_PLAY_MODE,
  DEFAULT_START_RULE,
  getDefaultInRule
} from "../../lib/gameRules.js";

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
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState("");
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
      // Crea il match nel database
      const response = await fetchWithAuth('/api/single-matches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title || `Match di ${nickname}`,
          gameType,
          bestOf: Number(bestOf),
          maxPlayers: playMode === "local" ? 2 : Number(maxPlayers),
          finishRule,
          startRule,
          inRule,
          playMode,
          settingsConfirmed: true
        })
      });
      
      if (!response.ok) {
        throw new Error('Errore creazione match');
      }
      
      const matchData = await response.json();
      const matchId = matchData.id;
      
      // Naviga alla room con tutti i parametri di configurazione
      const creator = playMode === "local" ? (player1Name || nickname || "Guest1").trim() : nickname;
      const safePlayer1 = playMode === "local" ? (player1Name || nickname || "Guest1").trim() : "";
      const safePlayer2 = playMode === "local" ? (player2Name || "Guest2").trim() : "";
      
      const query = new URLSearchParams({
        creator,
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
      <form className="space-y-4" onSubmit={handleSubmit}>
        <div>
          <label className="block text-sm font-semibold mb-1">Titolo</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full border rounded px-3 py-2"
          />
        </div>
        <div>
          <label className="block text-sm font-semibold mb-1">Tipo di gioco</label>
          <select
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
          <label className="block text-sm font-semibold mb-1">Al meglio di</label>
          <select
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
          <label className="block text-sm font-semibold mb-1">Numero massimo iscritti</label>
          <input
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
          <label className="block text-sm font-semibold mb-1">Tipo partita</label>
          <select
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
              <label className="block text-sm font-semibold mb-1">Player 1</label>
              <input
                type="text"
                value={player1Name}
                onChange={(e) => setPlayer1Name(e.target.value)}
                className="w-full border rounded px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold mb-1">Player 2 (Guest)</label>
              <input
                type="text"
                value={player2Name}
                onChange={(e) => setPlayer2Name(e.target.value)}
                className="w-full border rounded px-3 py-2"
              />
            </div>
          </div>
        )}
        <div>
          <label className="block text-sm font-semibold mb-1">Chiusura</label>
          <select
            value={finishRule}
            onChange={(e) => setFinishRule(e.target.value)}
            className="w-full border rounded px-3 py-2"
          >
            <option value="single-out">Single Out</option>
            <option value="double-out">Double Out</option>
          </select>
        </div>
        <div>
          <label className="block text-sm font-semibold mb-1">Inizio punteggio</label>
          <select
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
          <label className="block text-sm font-semibold mb-1">Chi inizia</label>
          <select
            value={startRule}
            onChange={(e) => setStartRule(e.target.value)}
            className="w-full border rounded px-3 py-2"
          >
            <option value="random">Random</option>
            <option value="bull-off">Bull-off / Bull-up</option>
            <option value="high-dart">High Dart</option>
          </select>
        </div>
        {error && (
          <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded">
            {error}
          </div>
        )}
        <button
          type="submit"
          className="w-full bg-green-600 text-white px-4 py-2 rounded shadow hover:bg-green-700 disabled:bg-gray-400"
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
