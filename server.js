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
app.use(express.json());
app.use(cookieParser());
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
    }
  }
}));

app.use('/api', authRoutes);
app.use('/api', tournamentRoutes);
app.use('/api', userRoutes);
app.use('/api', singleMatchesRoutes);
app.use('/api', adminRoutes);
app.use('/api', assetsRoutes);
app.use('/api', trainingRoutes);
app.use(express.text({ type: 'text/plain' }));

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

server.listen(3000, '0.0.0.0', () => {
  console.log('Server in ascolto sulla porta 3000');
});
