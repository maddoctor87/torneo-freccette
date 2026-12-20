/**
 * API Configuration - Centralizzato
 * Evita duplicazione di URL e configurazioni API
 */

/**
 * URL base dell'API
 */
// Le route Express sono sotto /api: normalizza anche se VITE_API_URL è solo l'origin
const RAW_API_URL = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
export const API_BASE_URL = RAW_API_URL.endsWith('/api') ? RAW_API_URL : `${RAW_API_URL}/api`;

/**
 * URL per signaling (WebRTC)
 */
export const SIGNALING_URL = import.meta.env.VITE_SIGNALING_URL || window.location.origin;

/**
 * Endpoints API
 */
export const API_ENDPOINTS = {
  // Auth
  LOGIN: '/api/login',
  REGISTER: '/api/register',
  REFRESH_TOKEN: '/api/refresh-token',
  LOGOUT: '/api/logout',
  FORGOT_PASSWORD: '/api/forgot-password',
  RESET_PASSWORD: '/api/reset-password',

  // Users
  ME: '/api/me',
  ME_DEVICES: '/api/me/devices',
  PROFILE: '/api/profile',

  // Tournaments
  TOURNAMENTS: '/api/tournaments',
  TOURNAMENTS_ACTIVE: '/api/tournaments/active',
  CREATE_TOURNAMENT: '/api/create-tournament',

  // Single Matches
  SINGLE_MATCHES: '/api/single-matches',
  SINGLE_MATCHES_LOG: (roomName) => `/api/single-matches/${roomName}/log`,

  // Training
  TRAINING_ROUTINES: '/api/training/routines',
  TRAINING_SESSIONS: '/api/training/sessions',
  TRAINING_GAMES: '/api/training/games',

  // Admin
  ADMIN_USERS: '/api/admin/users',
  ADMIN_TOURNAMENTS: '/api/admin/tournaments',
  ADMIN_DASHBOARD: '/api/admin/dashboard',
};

/**
 * Crea URL completa per API endpoint
 * @param {string} endpoint - Endpoint relativo
 * @returns {string} URL completa
 */
export function getApiUrl(endpoint) {
  const base = API_BASE_URL.replace(/\/$/, '');
  let path = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;

  // Evita doppio prefisso /api quando endpoint contiene già '/api/...'
  if (base.endsWith('/api') && path.startsWith('/api/')) {
    path = path.slice(4);
  }

  return `${base}${path}`;
}

/**
 * Crea URL completa per signaling endpoint
 * @param {string} path - Path relativo
 * @returns {string} URL completa
 */
export function getSignalingUrl(path = '') {
  const base = SIGNALING_URL.replace(/\/$/, '');
  if (!path) return base;
  const p = path.startsWith('/') ? path : `/${path}`;
  return `${base}${p}`;
}

/**
 * Configurazione ICE servers (STUN/TURN)
 */
export function getIceServers() {
  return [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' }
  ];
}

/**
 * Politica ICE per candidate gathering
 */
export function getIcePolicy() {
  return 'all';
}
