import { getToken, setToken, clearToken, isTokenValid } from '../services/AuthService';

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

  // Se token scaduto, prova a refreshare
  if (response.status === 401 && !options._retry) {
    authDebugLog('refresh:attempt', { url, refreshUrl: `${import.meta.env.VITE_API_URL}/api/refresh-token` });
    const refreshRes = await fetch(`${import.meta.env.VITE_API_URL}/api/refresh-token`, {
      method: 'POST',
      credentials: 'include'
    });
    authDebugLog('refresh:response', { status: refreshRes.status, ok: refreshRes.ok });
    if (refreshRes.ok) {
      const contentType = refreshRes.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        redirectHome('refresh-non-json');
        return;
      }
      const data = await refreshRes.json();
      setToken(data.token);
      authDebugLog('refresh:success', { token: tokenMeta(data.token) });
      options.headers['Authorization'] = `Bearer ${data.token}`;
      options._retry = true;
      response = await fetch(url, options); // <-- usa fetch, NON fetchWithAuth
      authDebugLog('request:retry-response', { url, status: response.status });
    } else {
      redirectHome('refresh-failed');
      return;
    }
  }
  if (response.status === 403) {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        const data = await response.clone().json();
        authDebugLog('request:403-json', { url, error: data?.error || null });
        if (data?.error === 'Token non valido.' || data?.error === 'Token mancante.') {
          redirectHome(data.error);
        }
      } catch {
        authDebugLog('request:403-json-parse-failed', { url });
        // ignore
      }
    }
  }
  authDebugLog('request:end', { url, status: response.status });
  return response;
}
