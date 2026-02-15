import fs from 'fs';
import path from 'path';
import http from 'http';
import https from 'https';
import express from 'express';
import helmet from 'helmet';
import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';

// Importa i servizi refactorizzati
import { DatabaseService } from './services/DatabaseService.js';
import { RoomManager } from './services/RoomManager.js';
import { ChatService } from './services/ChatService.js';
import { UserService } from './services/UserService.js';
import { WebRTCSignaling } from './services/WebRTCSignaling.js';
import { MatchService } from './services/MatchService.js';

// Configurazione esistente mantenuta
import { JWT_SECRET } from '../config/jwt.js';
import {
  DEFAULT_GAME_TYPE,
  DEFAULT_START_RULE,
  getStartScore,
  resolveFinishRule,
  resolveInRule,
  resolveStartRule
} from '../lib/gameRules.js';
import { computeMatchStatus } from '../lib/matchStatus.js';
import { extractBearerToken } from '../middlewares/extractBearerToken.js';
import { handleRefreshToken } from '../config/refreshToken.js';

/**
 * Video-Signaling Server Refactorizzato
 * 
 * FASE 1 REFACTORING COMPLETATA:
 * - Monolite di 2300 righe diviso in 6 moduli separati
 * - Mantenuta la stessa interfaccia Socket.IO e API REST
 * - Codice più manutenibile e testabile
 */

// Configurazione SSL
const keyPath = process.env.SSL_KEY_PATH || '/etc/letsencrypt/live/mad-dev.ddns.net/privkey.pem';
const certPath = process.env.SSL_CERT_PATH || '/etc/letsencrypt/live/mad-dev.ddns.net/fullchain.pem';

let server;
let usingHttps = false;
let ioGlobal;

// Configurazione CORS
const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS || 'https://mad-dev.ddns.net,http://localhost:5173')
  .split(',').map(o => o.trim()).filter(Boolean);

// Inizializza servizi
const databaseService = new DatabaseService();
const roomManager = new RoomManager(databaseService);
const chatService = new ChatService();
const userService = new UserService(databaseService);
const webrtcSignaling = new WebRTCSignaling();
const matchService = new MatchService(databaseService);

// Express App Setup
const app = express();
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));
app.use(express.json({ limit: '1mb' })); // FASE 3: Aggiunto limite size
app.use(cookieParser());

// Rate Limiting migliorato (FASE 3)
const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minuti
  max: 60,
  standardHeaders: true,
  legacyHeaders: false
});

// Login rate limiting più strict (FASE 3)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5, // Ridotto da 20 a 5 tentativi
  skipSuccessfulRequests: true,
  message: { error: 'Troppi tentativi di login. Riprova tra 15 minuti.' }
});

// API Routes usando i servizi

/**
 * GET /single-matches/:id/log
 * Ottiene log di un match
 */
app.get('/single-matches/:id/log', (req, res) => {
  const { id } = req.params;
  
  if (!RoomManager.isValidRoomId(id)) {
    return res.status(400).json({ error: 'Invalid room ID' });
  }

  const room = roomManager.getRoom(id);
  if (!room) {
    return res.status(404).json({ error: 'Room not found' });
  }

  // Per ora restituiamo log base - può essere espanso
  const logData = {
    roomId: id,
    players: room.players,
    state: room.state,
    createdAt: room.createdAt,
    match: room.match
  };

  res.json(logData);
});

/**
 * GET /leaderboard
 * Ottiene leaderboard con rating
 */
app.get('/leaderboard', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const leaderboard = await matchService.getLeaderboard(limit);
    res.json(leaderboard);
  } catch (error) {
    console.error('Errore leaderboard:', error);
    res.status(500).json({ error: 'Errore interno del server' });
  }
});

/**
 * POST /refresh-token
 * Gestisce refresh del token JWT
 */
app.post('/refresh-token', refreshLimiter, loginLimiter, (req, res) => {
  handleRefreshToken(req, res);
});

/**
 * GET /single-matches
 * Ottiene lista match pubblicati
 */
app.get('/single-matches', (req, res) => {
  const publishedMatches = roomManager.getPublishedMatches();
  res.json(publishedMatches);
});

/**
 * GET /single-matches/completed
 * Ottiene match completati
 */
app.get('/single-matches/completed', (req, res) => {
  const completedMatches = roomManager.getCompletedMatches();
  res.json(completedMatches);
});

/**
 * POST /tournament-matches
 * Crea nuovo match torneo (mantenuta per compatibilità)
 */
app.post('/tournament-matches', (req, res) => {
  try {
    const { roomId, creator, settings } = req.body;
    
    if (!roomId || !creator) {
      return res.status(400).json({ error: 'roomId and creator required' });
    }

    const room = roomManager.createRoom(roomId, creator, settings);
    roomManager.publishRoom(roomId, true);
    
    res.json({ 
      success: true, 
      roomId,
      room: {
        id: room.id,
        creator: room.creator,
        settings: room.settings,
        createdAt: room.createdAt
      }
    });
  } catch (error) {
    console.error('Errore creazione match:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /single-matches/:id/remove-player
 * Rimuove giocatore da match
 */
app.post('/single-matches/:id/remove-player', (req, res) => {
  try {
    const { id } = req.params;
    const { nickname } = req.body;
    
    if (!nickname) {
      return res.status(400).json({ error: 'nickname required' });
    }

    const removed = roomManager.removePlayerFromRoom(id, nickname);
    
    if (removed) {
      // Notifica via Socket.IO
      if (ioGlobal) {
        ioGlobal.to(id).emit('player-removed', { nickname });
      }
      res.json({ success: true });
    } else {
      res.status(404).json({ error: 'Player not found or room not found' });
    }
  } catch (error) {
    console.error('Errore rimozione giocatore:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * DELETE /single-matches/:id
 * Cancella match
 */
app.delete('/single-matches/:id', (req, res) => {
  try {
    const { id } = req.params;
    const deleted = roomManager.deleteRoom(id);
    
    if (deleted) {
      // Notifica via Socket.IO
      if (ioGlobal) {
        ioGlobal.to(id).emit('room-deleted', { roomId: id });
      }
      res.json({ success: true });
    } else {
      res.status(404).json({ error: 'Room not found' });
    }
  } catch (error) {
    console.error('Errore cancellazione room:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * Configura Socket.IO event handlers
 */
function setupSocketHandlers(io) {
  io.on('connection', (socket) => {
    console.log(`Socket connected: ${socket.id}`);

    // Event handlers per Chat
    socket.on('join-dashboard-chat', ({ nickname }) => {
      const result = chatService.joinDashboardChat(socket, nickname);
      if (!result.success) {
        socket.emit('error', { message: result.error });
      }
    });

    socket.on('dashboard-chat-message', ({ nickname, message }) => {
      chatService.addDashboardMessage(nickname, message, io);
    });

    socket.on('pm-join', ({ with: peerNickname }) => {
      const nickname = socket.data?.nickname;
      if (!nickname) return;
      
      const result = chatService.joinPrivateChat(socket, nickname, peerNickname);
      if (!result.success) {
        socket.emit('error', { message: result.error });
      }
    });

    socket.on('pm-message', ({ to, message }) => {
      const from = socket.data?.nickname;
      if (!from) return;
      
      chatService.sendPrivateMessage(from, to, message, io);
    });

    // Event handlers per Room Management
    socket.on('join', ({ room, role, nickname, playMode }) => {
      try {
        if (!RoomManager.isValidRoomId(room)) {
          socket.emit('error', { message: 'Invalid room ID' });
          return;
        }

        // Salva info utente nel socket
        socket.data = { nickname, role, playMode };
        socket.join(room);

        // Ottieni o crea room
        let roomData = roomManager.getRoom(room);
        if (!roomData) {
          roomData = roomManager.createRoom(room, nickname);
        }

        if (role === 'player') {
          roomManager.addPlayerToRoom(room, { nickname, role, playMode });
        } else if (role === 'spectator') {
          roomManager.addSpectatorToRoom(room, { nickname, role });
        }

        // Registra utente come online se autenticato
        if (socket.userId) {
          userService.registerOnlineSocket(socket.userId, socket.id, nickname, io, chatService);
        }

        socket.emit('joined', {
          room,
          role,
          nickname,
          roomData: {
            players: roomData.players,
            spectators: roomData.spectators,
            state: roomData.state,
            settings: roomData.settings
          }
        });

        // Notifica altri nella room
        socket.to(room).emit('user-joined', { nickname, role });

      } catch (error) {
        console.error('Errore join room:', error);
        socket.emit('error', { message: error.message });
      }
    });

    socket.on('player-joined', ({ room, nickname }) => {
      try {
        roomManager.addPlayerToRoom(room, { nickname });
        io.to(room).emit('player-list-updated', {
          players: roomManager.getRoom(room)?.players || []
        });
      } catch (error) {
        console.error('Errore player joined:', error);
        socket.emit('error', { message: error.message });
      }
    });

    socket.on('match-settings', ({ room, settings }) => {
      try {
        const roomData = roomManager.getRoom(room);
        if (roomData) {
          Object.assign(roomData.settings, settings);
          roomManager.saveRoomState(room);
          io.to(room).emit('settings-updated', { settings: roomData.settings });
        }
      } catch (error) {
        console.error('Errore aggiornamento settings:', error);
        socket.emit('error', { message: error.message });
      }
    });

    // Event handlers per Match
    socket.on('start-match', ({ room }) => {
      try {
        const match = roomManager.startMatch(room, {});
        io.to(room).emit('match-started', { match });
        
        // Notifica sistema
        const roomData = roomManager.getRoom(room);
        if (roomData) {
          chatService.notifyMatchStarted(room, roomData.players, io);
        }
      } catch (error) {
        console.error('Errore start match:', error);
        socket.emit('error', { message: error.message });
      }
    });

    socket.on('finish-match', async ({ room, winner, scores }) => {
      try {
        const roomData = roomManager.getRoom(room);
        if (!roomData || !roomData.match) return;

        const match = roomManager.finishMatch(room, winner, scores);
        io.to(room).emit('match-finished', { match });

        // Aggiorna rating se match valido
        if (roomData.players.length >= 2 && winner) {
          try {
            const gameMode = roomData.settings?.gameMode || '501';
            const player1 = roomData.players[0].nickname;
            const player2 = roomData.players[1].nickname;
            
            const matchStats = matchService.calculateMatchStats(roomData.match);
            await matchService.updateRatings(player1, player2, winner, gameMode, matchStats);
            
            console.log(`Rating aggiornati per match ${room}: vincitore ${winner}`);
          } catch (ratingError) {
            console.error('Errore aggiornamento rating:', ratingError);
          }
        }

        // Notifica sistema
        chatService.notifyMatchFinished(room, winner, roomData.players, io);

      } catch (error) {
        console.error('Errore finish match:', error);
        socket.emit('error', { message: error.message });
      }
    });

    // Setup WebRTC signaling handlers
    webrtcSignaling.setupSocketHandlers(socket);

    // Disconnessione
    socket.on('disconnect', () => {
      console.log(`Socket disconnected: ${socket.id}`);
      
      // Cleanup user presence
      if (socket.userId) {
        userService.unregisterOnlineSocket(socket.userId, socket.id, io);
      }

      // Cleanup WebRTC
      webrtcSignaling.leaveRoom(socket, true);

      // Rimuovi da room se necessario
      const rooms = Object.keys(socket.rooms);
      rooms.forEach(room => {
        if (room !== socket.id) { // Skip default room
          const nickname = socket.data?.nickname;
          if (nickname) {
            roomManager.removePlayerFromRoom(room, nickname);
            roomManager.removeSpectatorFromRoom(room, nickname);
            socket.to(room).emit('user-left', { nickname });
          }
        }
      });
    });
  });
}

/**
 * Inizializza il server
 */
async function initServer() {
  try {
    console.log('🚀 Inizializzazione Video-Signaling Server Refactorizzato...');

    // Inizializza database
    await databaseService.initStorage();
    console.log('✅ Database inizializzato');

    // Configura server HTTPS/HTTP
    try {
      if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
        const options = {
          key: fs.readFileSync(keyPath),
          cert: fs.readFileSync(certPath),
        };
        server = https.createServer(options, app);
        usingHttps = true;
        console.log('✅ Server HTTPS configurato');
      } else {
        server = http.createServer(app);
        console.log('⚠️  Server HTTP (certificati SSL non trovati)');
      }
    } catch (sslError) {
      console.warn('⚠️  Errore SSL, fallback HTTP:', sslError.message);
      server = http.createServer(app);
    }

    // Configura Socket.IO
    const io = new Server(server, {
      cors: {
        origin: ALLOWED_ORIGINS,
        methods: ['GET', 'POST'],
        credentials: true,
      },
      transports: ['websocket', 'polling'],
    });

    ioGlobal = io;

    // Setup Socket.IO handlers
    setupSocketHandlers(io);

    // Error Handler Globale (FASE 3)
    app.use((err, req, res, next) => {
      console.error('Global error:', err);
      if (err.name === 'ValidationError') {
        return res.status(400).json({ error: 'Dati non validi' });
      }
      res.status(500).json({ error: 'Errore interno del server' });
    });

    // Avvia server
    const PORT = process.env.SIGNALING_PORT || 8080;
    const HOST = process.env.HOST || '0.0.0.0';

    server.listen(PORT, HOST, () => {
      const protocol = usingHttps ? 'https' : 'http';
      console.log(`🎯 Video-Signaling Server running on ${protocol}://${HOST}:${PORT}`);
      console.log(`📡 Socket.IO ready for connections`);
      console.log('🔧 Servizi attivi:');
      console.log('   ✓ DatabaseService');
      console.log('   ✓ RoomManager'); 
      console.log('   ✓ ChatService');
      console.log('   ✓ UserService');
      console.log('   ✓ WebRTCSignaling');
      console.log('   ✓ MatchService');
    });

    // Cleanup periodico
    setInterval(() => {
      userService.cleanup();
      chatService.cleanup();
      webrtcSignaling.cleanup();
      matchService.cleanupCache();
    }, 15 * 60 * 1000); // Ogni 15 minuti

  } catch (error) {
    console.error('❌ Errore inizializzazione server:', error);
    process.exit(1);
  }
}

// Graceful Shutdown (FASE 3)
process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);

async function gracefulShutdown(signal) {
  console.log(`\n🛑 Ricevuto ${signal}. Graceful shutdown...`);
  
  try {
    // Notifica tutti i client
    if (ioGlobal) {
      ioGlobal.emit('server-shutdown', { message: 'Server shutting down...' });
      await new Promise(resolve => setTimeout(resolve, 1000)); // Aspetta 1 secondo
    }

    // Chiudi server HTTP
    if (server) {
      server.close(() => {
        console.log('✅ HTTP server closed.');
      });
    }

    // Shutdown servizi
    await userService.shutdown();
    databaseService.close();
    
    console.log('✅ Graceful shutdown completato');
    process.exit(0);
  } catch (error) {
    console.error('❌ Errore durante shutdown:', error);
    process.exit(1);
  }
}

// Gestione errori non catturati (FASE 3)
process.on('uncaughtException', (err) => {
  console.error('🚨 Uncaught Exception:', err);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('🚨 Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

// Avvia server
initServer();

export default app;