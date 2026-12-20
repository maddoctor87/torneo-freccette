// Singleton Socket.IO client for signaling.
//
// Rationale:
// - Avoid creating multiple sockets across components (which causes many open connections).
// - Prefer WebSocket transport (no long-polling), keeping 1 TCP connection per browser tab.

import { io } from 'socket.io-client';
import { getToken, setToken } from './AuthService';
import { getSignalingUrl } from '../config/apiConfig';

// Prefer explicit env var; otherwise use same-origin behind Nginx.
const SIGNALING_URL = getSignalingUrl();

export const signalingSocket = io(SIGNALING_URL, {
  path: '/socket.io',
  transports: ['websocket'],
  upgrade: false,
  // Always read the latest auth token when (re)connecting.
  // authToken: token usato nell'ultimo handshake (il server legge l'utente solo li')
  auth: (cb) => { const token = getToken(); signalingSocket.authToken = token; cb({ token }); },
});

export function setSignalingAuthToken(token) {
  // Socket.IO reads auth during connect; this helps for manual reconnect flows.
  if (token) {
    setToken(token); // l'auth della socket legge sempre il token corrente
  }
}
