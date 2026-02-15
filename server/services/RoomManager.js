import { computeMatchStatus } from '../../lib/matchStatus.js';

/**
 * RoomManager - Gestisce room dei match e giocatori
 * Estratto dal monolite video-signaling.js
 */
export class RoomManager {
  constructor(databaseService) {
    this.rooms = {};  // room state in memory
    this.publishedMatches = [];  // matches pubblici visibili
    this.completedMatches = [];  // matches completati per storia
    this.databaseService = databaseService;
  }

  /**
   * Normalizza e valida room ID
   */
  static normalizeRoomId(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  static isValidRoomId(value) {
    const ROOM_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
    const room = RoomManager.normalizeRoomId(value);
    return ROOM_ID_RE.test(room);
  }

  /**
   * Crea una nuova room
   */
  createRoom(roomId, creator, settings = {}) {
    if (!RoomManager.isValidRoomId(roomId)) {
      throw new Error('Invalid room ID');
    }

    const room = {
      id: roomId,
      creator,
      players: [],
      spectators: [],
      state: 'waiting',
      settings: {
        maxPlayers: 2,
        gameMode: '501',
        bestOf: 3,
        ...settings
      },
      createdAt: new Date().toISOString(),
      match: null,  // match data when game starts
      finished: false
    };

    this.rooms[roomId] = room;
    return room;
  }

  /**
   * Ottiene una room
   */
  getRoom(roomId) {
    return this.rooms[roomId] || null;
  }

  /**
   * Aggiunge un giocatore alla room
   */
  addPlayerToRoom(roomId, player) {
    const room = this.rooms[roomId];
    if (!room) {
      throw new Error('Room not found');
    }

    // Controlla se è già in room
    const existingPlayer = room.players.find(p => p.nickname === player.nickname);
    if (existingPlayer) {
      // Aggiorna info giocatore esistente
      Object.assign(existingPlayer, player);
      return existingPlayer;
    }

    // Controlla limite massimo
    if (room.players.length >= room.settings.maxPlayers) {
      throw new Error('Room full');
    }

    room.players.push(player);
    this.updatePublishedCount(roomId);
    
    // Salva stato nel database
    this.saveRoomState(roomId);
    
    return player;
  }

  /**
   * Rimuove un giocatore dalla room
   */
  removePlayerFromRoom(roomId, nickname) {
    const room = this.rooms[roomId];
    if (!room) return false;

    const initialLength = room.players.length;
    room.players = room.players.filter(p => p.nickname !== nickname);
    
    if (room.players.length < initialLength) {
      this.updatePublishedCount(roomId);
      this.saveRoomState(roomId);
      
      // Se non ci sono più giocatori, rimuovi room
      if (room.players.length === 0 && !room.finished) {
        this.deleteRoom(roomId);
      }
      return true;
    }
    
    return false;
  }

  /**
   * Aggiunge spectator alla room
   */
  addSpectatorToRoom(roomId, spectator) {
    const room = this.rooms[roomId];
    if (!room) {
      throw new Error('Room not found');
    }

    // Controlla se è già spectator
    const existing = room.spectators.find(s => s.nickname === spectator.nickname);
    if (!existing) {
      room.spectators.push(spectator);
    } else {
      Object.assign(existing, spectator);
    }
    
    return spectator;
  }

  /**
   * Rimuove spectator dalla room
   */
  removeSpectatorFromRoom(roomId, nickname) {
    const room = this.rooms[roomId];
    if (!room) return false;

    const initialLength = room.spectators.length;
    room.spectators = room.spectators.filter(s => s.nickname !== nickname);
    
    return room.spectators.length < initialLength;
  }

  /**
   * Avvia il match nella room
   */
  startMatch(roomId, matchSettings) {
    const room = this.rooms[roomId];
    if (!room) {
      throw new Error('Room not found');
    }

    if (room.players.length < 2) {
      throw new Error('Need at least 2 players to start');
    }

    room.state = 'playing';
    room.match = {
      settings: { ...room.settings, ...matchSettings },
      startedAt: new Date().toISOString(),
      scores: {},
      legs: [],
      currentLeg: null,
      finished: false
    };

    // Inizializza scores per ogni giocatore
    room.players.forEach(player => {
      room.match.scores[player.nickname] = {
        legs: 0,
        currentScore: this.getStartScore(room.match.settings.gameMode),
        darts: []
      };
    });

    this.saveRoomState(roomId);
    return room.match;
  }

  /**
   * Finisce il match nella room
   */
  finishMatch(roomId, winner, finalScores) {
    const room = this.rooms[roomId];
    if (!room || !room.match) {
      throw new Error('No active match found');
    }

    room.state = 'finished';
    room.finished = true;
    room.match.finished = true;
    room.match.finishedAt = new Date().toISOString();
    room.match.winner = winner;
    room.match.finalScores = finalScores;

    // Aggiungi ai match completati
    this.completedMatches.unshift({
      id: roomId,
      roomName: roomId,
      creator: room.creator,
      winner,
      players: room.players.map(p => p.nickname),
      legs: finalScores,
      finishedAt: room.match.finishedAt,
      duration: new Date(room.match.finishedAt) - new Date(room.match.startedAt)
    });

    // Mantieni solo ultimi 100 match completati
    if (this.completedMatches.length > 100) {
      this.completedMatches = this.completedMatches.slice(0, 100);
    }

    // Rimuovi dai match pubblicati
    this.publishedMatches = this.publishedMatches.filter(m => m.id !== roomId);
    
    this.saveRoomState(roomId);
    return room.match;
  }

  /**
   * Pubblica room nella lista pubblica
   */
  publishRoom(roomId, isPublic = true) {
    const room = this.rooms[roomId];
    if (!room) {
      throw new Error('Room not found');
    }

    if (isPublic && !room.finished) {
      // Aggiungi o aggiorna nella lista pubblicata
      const existingIndex = this.publishedMatches.findIndex(m => m.id === roomId);
      const publishedMatch = {
        id: roomId,
        roomName: roomId,
        creator: room.creator,
        maxPlayers: room.settings.maxPlayers,
        gameMode: room.settings.gameMode,
        bestOf: room.settings.bestOf,
        playersCount: room.players.length,
        createdAt: room.createdAt,
        state: room.state
      };

      if (existingIndex !== -1) {
        this.publishedMatches[existingIndex] = publishedMatch;
      } else {
        this.publishedMatches.push(publishedMatch);
      }
    } else {
      // Rimuovi dalla lista pubblicata
      this.publishedMatches = this.publishedMatches.filter(m => m.id !== roomId);
    }

    return room;
  }

  /**
   * Cancella definitivamente una room
   */
  deleteRoom(roomId) {
    const room = this.rooms[roomId];
    if (!room) return false;

    // Rimuovi dalla lista pubblicata
    this.publishedMatches = this.publishedMatches.filter(m => m.id !== roomId);
    
    // Rimuovi dalla memoria
    delete this.rooms[roomId];
    
    return true;
  }

  /**
   * Aggiorna il conteggio giocatori nei match pubblicati
   */
  updatePublishedCount(roomId) {
    const room = this.rooms[roomId];
    if (!room) return;

    const idx = this.publishedMatches.findIndex(m => m.id === roomId);
    if (idx !== -1) {
      this.publishedMatches[idx].playersCount = room.players.length;
      this.publishedMatches[idx].state = room.state;
    }
  }

  /**
   * Salva stato room nel database
   */
  saveRoomState(roomId) {
    const room = this.rooms[roomId];
    if (!room || !this.databaseService) return;

    const roomData = {
      ...room,
      status: computeMatchStatus(room)
    };

    this.databaseService.saveMatchState(roomId, roomData, (err) => {
      if (err) {
        console.error('Errore salvataggio room state:', err);
      }
    });
  }

  /**
   * Carica room state dal database
   */
  loadRoomState(roomId, callback) {
    if (!this.databaseService) {
      if (callback) callback(new Error('Database service not available'));
      return;
    }

    this.databaseService.loadMatchState(roomId, (err, data) => {
      if (err) {
        callback(err);
        return;
      }

      if (data) {
        this.rooms[roomId] = data;
        
        // Aggiungi ai pubblicati se non finito
        if (!data.finished) {
          this.publishRoom(roomId, true);
        }
      }

      callback(null, data);
    });
  }

  /**
   * Ottiene score iniziale in base alla modalità
   */
  getStartScore(gameMode) {
    switch (gameMode) {
      case '301': return 301;
      case '501': return 501;
      case '701': return 701;
      default: return 501;
    }
  }

  /**
   * Ottiene tutte le room attive
   */
  getAllRooms() {
    return { ...this.rooms };
  }

  /**
   * Ottiene match pubblicati
   */
  getPublishedMatches() {
    return [...this.publishedMatches];
  }

  /**
   * Ottiene match completati
   */
  getCompletedMatches() {
    return [...this.completedMatches];
  }

  /**
   * Statistiche generali
   */
  getStats() {
    const activeRooms = Object.values(this.rooms).filter(r => !r.finished).length;
    const totalPlayers = Object.values(this.rooms).reduce((sum, r) => sum + r.players.length, 0);
    const totalSpectators = Object.values(this.rooms).reduce((sum, r) => sum + r.spectators.length, 0);

    return {
      activeRooms,
      totalPlayers,
      totalSpectators,
      publishedMatches: this.publishedMatches.length,
      completedMatches: this.completedMatches.length
    };
  }
}