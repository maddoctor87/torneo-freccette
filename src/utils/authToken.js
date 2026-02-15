/**
 * DEPRECATO: Usare src/services/AuthService.js invece
 * Questo file mantiene le funzioni per compatibilità all'indietro
 */

import { isTokenValid as isTokenValidService, getToken } from '../services/AuthService';

/**
 * @deprecated Usare AuthService.isTokenValid() invece
 */
export function isTokenValid(token) {
  // Se passato un token, verificalo direttamente (per backward compatibility)
  if (token) {
    if (!token || typeof token !== 'string') return false;
    const parts = token.split('.');
    if (parts.length < 2) return false;
    try {
      let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const payload = JSON.parse(atob(b64));
      if (!payload || typeof payload.exp !== 'number') return false;
      return payload.exp * 1000 > Date.now();
    } catch {
      return false;
    }
  }
  // Altrimenti usa il token da localStorage (nuovo comportamento)
  return isTokenValidService();
}
