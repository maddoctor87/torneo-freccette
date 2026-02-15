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
  auth: (cb) => cb({ token: getToken() }),
});

export function setSignalingAuthToken(token) {
  // Socket.IO reads auth during connect; this helps for manual reconnect flows.
  if (token) {
    setToken(token);
    signalingSocket.auth = { token };
  }
}
