// Singleton Socket.IO client for signaling.
//
// Rationale:
// - Avoid creating multiple sockets across components (which causes many open connections).
// - Prefer WebSocket transport (no long-polling), keeping 1 TCP connection per browser tab.

import { io } from 'socket.io-client';

// Prefer explicit env var; otherwise use same-origin behind Nginx.
const SIGNALING_URL = import.meta.env.VITE_SIGNALING_URL || window.location.origin;

export const signalingSocket = io(SIGNALING_URL, {
  // Signaling server is exposed by nginx under /socket.io → darts-signaling
  path: '/socket.io',
  transports: ['websocket'],
  upgrade: false,
  // Always read the latest auth token when (re)connecting.
  auth: (cb) => cb({ token: localStorage.getItem('token') }),
});

export function setSignalingAuthToken(token) {
  // Socket.IO reads auth during connect; this helps for manual reconnect flows.
  signalingSocket.auth = { token };
}
