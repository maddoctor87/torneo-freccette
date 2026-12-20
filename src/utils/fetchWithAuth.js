import { getToken, setToken, clearToken, isTokenValid } from '../services/AuthService';
import { getApiUrl, API_ENDPOINTS } from '../config/apiConfig';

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

function tokenMeta(token) {
  if (!token || typeof token !== 'string') return { present: false, valid: false, exp: null };
  try {
    let b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const payload = JSON.parse(atob(b64));
    return {
      present: true,
      valid: isTokenValid(token),
      exp: typeof payload?.exp === 'number' ? payload.exp * 1000 : null
    };
  } catch {
    return { present: true, valid: false, exp: null };
  }
}

const REFRESH_URL = getApiUrl(API_ENDPOINTS.REFRESH_TOKEN);
let refreshInFlight = null;

/**
 * Rinnova l'access token usando il cookie httpOnly di refresh.
 * Single-flight: il refresh token ruota a ogni uso, quindi richieste parallele
 * devono condividere lo stesso refresh (altrimenti la seconda usa un cookie già invalidato).
 * @returns {Promise<string|null>} nuovo token o null se il refresh non è possibile
 */
export function refreshAccessToken() {
  if (!refreshInFlight) {
    authDebugLog('refresh:attempt', { refreshUrl: REFRESH_URL });
    refreshInFlight = fetch(REFRESH_URL, { method: 'POST', credentials: 'include' })
      .then(async (res) => {
        authDebugLog('refresh:response', { status: res.status, ok: res.ok });
        if (!res.ok || !(res.headers.get('content-type') || '').includes('application/json')) return null;
        const data = await res.json();
        if (!data?.token) return null;
        setToken(data.token);
        authDebugLog('refresh:success', { token: tokenMeta(data.token) });
        return data.token;
      })
      .catch(() => null)
      .finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}

// L'API e il signaling rispondono 403 "Token non valido." a un token scaduto: va trattato come 401
async function isAuthTokenError(response) {
  if (response.status === 401) return true;
  if (response.status !== 403) return false;
  if (!(response.headers.get('content-type') || '').includes('application/json')) return false;
  try {
    const data = await response.clone().json();
    return data?.error === 'Token non valido.' || data?.error === 'Token mancante.';
  } catch {
    return false;
  }
}

export async function fetchWithAuth(url, options = {}) {
  let token = getToken();
  options.headers = options.headers || {};
  if (token) {
    options.headers['Authorization'] = `Bearer ${token}`;
  }
  authDebugLog('request:start', {
    url,
    method: options.method || 'GET',
    retry: !!options._retry,
    token: tokenMeta(token)
  });
  const base = (import.meta.env.BASE_URL || '/').replace(/\/$/, '');
  const redirectHome = (reason) => {
    authDebugLog('redirect:login', { reason, url });
    clearToken();
    window.location.href = `${base}/login`;
  };
  let response = await fetch(url, options); // <-- usa fetch, NON fetchWithAuth
  authDebugLog('request:response', { url, status: response.status, retry: !!options._retry });

  // Token scaduto/mancante: prova un refresh (condiviso) e ripeti una volta
  if (!options._retry && await isAuthTokenError(response)) {
    const newToken = await refreshAccessToken();
    if (!newToken) {
      redirectHome('refresh-failed');
      return;
    }
    options.headers['Authorization'] = `Bearer ${newToken}`;
    options._retry = true;
    response = await fetch(url, options); // <-- usa fetch, NON fetchWithAuth
    authDebugLog('request:retry-response', { url, status: response.status });
  }
  if (options._retry && await isAuthTokenError(response)) {
    redirectHome('retry-still-unauthorized');
    return;
  }
  authDebugLog('request:end', { url, status: response.status });
  return response;
}
