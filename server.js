import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'path';
import { fileURLToPath } from 'url';
import db from './database.js';
import cors from 'cors';
import helmet from 'helmet';
import http from 'http';
import { Server } from 'socket.io';

import authRoutes from './routes/auth.js';
import tournamentRoutes from './routes/tournaments.js';
import userRoutes from './routes/users.js';
import singleMatchesRoutes from './routes/singleMatches.js';
import adminRoutes from './routes/admin.js';
import assetsRoutes from './routes/assets.js';
import trainingRoutes from './routes/training.js';

const app = express();
// Dietro nginx: abilita trust proxy per rate-limit/IP reali
app.set('trust proxy', 1);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS || 'https://mad-dev.ddns.net,http://localhost:5173').split(',').map(o => o.trim()).filter(Boolean);
const corsOptions = {
  origin: (origin, callback) => {
    if (!origin) return callback(null, true); // richieste same-origin/server-side
    return ALLOWED_ORIGINS.includes(origin)
      ? callback(null, true)
      : callback(new Error('Origin non permessa dal server'));
  },
  credentials: true,
};

app.use(cors(corsOptions));
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// Healthcheck container
app.get('/healthz', (_req, res) => {
  res.status(200).json({ ok: true, service: 'darts-app' });
});

// Reindirizza la root alla SPA sotto /freccette
app.get('/', (_req, res) => res.redirect('/freccette'));
// Serviamo l'app SPA sotto /freccette
const distDir = path.join(__dirname, 'dist');
const assetsDir = path.join(distDir, 'assets');
// Cache lunga per gli asset con hash
app.use('/freccette/assets', express.static(assetsDir, { immutable: true, maxAge: '1y' }));
// HTML senza cache per evitare bundle vecchi dopo rebuild
app.use('/freccette', express.static(distDir, {
  maxAge: 0,
  etag: true,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-store');
    } else if (filePath.includes(`${path.sep}images${path.sep}`)) {
      // shortcut: immagini senza hash, 7 giorni; rinominare il file se cambia
      res.setHeader('Cache-Control', 'public, max-age=604800');
    }
  }
}));

app.use(express.text({ type: 'text/plain' }));

app.use('/api', authRoutes);
app.use('/api', tournamentRoutes);
app.use('/api', userRoutes);
app.use('/api', singleMatchesRoutes);
app.use('/api', adminRoutes);
app.use('/api', assetsRoutes);
app.use('/api', trainingRoutes);

// SPA fallback per qualsiasi percorso sotto /freccette
app.get('/freccette/*', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

// Socket.io per eventi tornei/dashboard
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: ALLOWED_ORIGINS,
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    credentials: true
  },
  path: '/socket.io'
});
app.set('io', io);
io.on('connection', (socket) => {
  // spazio per futuri eventi, per ora solo log
  console.log('Socket torneo connesso', socket.id);
});

// Error handler globale
app.use((err, req, res, next) => {
  console.error('Error:', err.stack);
  
  // CORS error
  if (err.message && err.message.includes('Origin non permessa')) {
    return res.status(403).json({ error: 'Origin non permessa dal server CORS' });
  }
  
  // Payload too large
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Payload troppo grande (max 1MB)' });
  }
  
  // JSON parse error
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'JSON malformato' });
  }
  
  // Default error response
  if (res.headersSent) {
    return next(err);
  }
  
  res.status(500).json({ 
    error: process.env.NODE_ENV === 'production' 
      ? 'Errore interno del server' 
      : err.message 
  });
});

const serverInstance = server.listen(3000, '0.0.0.0', () => {
  console.log('Server in ascolto sulla porta 3000');
});

// Graceful shutdown
const gracefulShutdown = (signal) => {
  console.log(`\n${signal} ricevuto. Chiusura graceful del server...`);
  
  serverInstance.close((err) => {
    if (err) {
      console.error('Errore durante la chiusura del server:', err);
      process.exit(1);
    }
    
    console.log('Server HTTP chiuso.');
    
    // Chiudi connessione database
    db.close((err) => {
      if (err) {
        console.error('Errore durante la chiusura del database:', err);
        process.exit(1);
      }
      console.log('Database chiuso.');
      process.exit(0);
    });
  });
  
  // Forza la chiusura dopo 10 secondi
  setTimeout(() => {
    console.error('Timeout raggiunti, forzo la chiusura...');
    process.exit(1);
  }, 10000);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
