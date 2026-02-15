/**
 * AuthService - Centralizzato gestione token e autenticazione
 * Evita accessi diretti a localStorage sparsi nel codebase
 */

/**
 * Recupera il token JWT da localStorage
 * @returns {string|null} Token o null se non presente
 */
export function getToken() {
  try {
    return localStorage.getItem('token');
  } catch {
    return null;
  }
}

/**
 * Salva il token JWT in localStorage
 * @param {string} token - Token da salvare
 */
export function setToken(token) {
  try {
    if (token) {
      localStorage.setItem('token', token);
    }
  } catch {
    console.error('Errore nel salvataggio del token');
  }
}

/**
 * Elimina il token JWT da localStorage
 */
export function clearToken() {
  try {
    localStorage.removeItem('token');
  } catch {
    console.error('Errore nella cancellazione del token');
  }
}

/**
 * Verifica se il token è valido (JWT)
 * @param {string} token - [Opzionale] Token da verificare; se omesso usa quello in localStorage
 * @returns {boolean} true se valido, false altrimenti
 */
export function isTokenValid(token = getToken()) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length < 2) return false;
  try {
    // JWT usa base64url, non base64 standard
    let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const payload = JSON.parse(atob(b64));
    if (!payload || typeof payload.exp !== 'number') return false;
    return payload.exp * 1000 > Date.now();
  } catch {
    return false;
  }
}

/**
 * Ottiene il token corrente e verifica se è valido
 * @returns {boolean} true se token valido, false altrimenti
 */
export function hasValidToken() {
  const token = getToken();
  return isTokenValid(token);
}

/**
 * Invalida il token (logout)
 */
export function invalidateToken() {
  clearToken();
}

/**
 * Verifica se l'utente è autenticato
 * @returns {boolean} true se autenticato, false altrimenti
 */
export function isAuthenticated() {
  return hasValidToken();
}
