/**
 * Wrapper di compatibilità per la vecchia posizione di apiConfig.
 * Re-esporta i valori da src/config/apiConfig.js e fornisce getApiFull().
 */
import {
  API_BASE_URL,
  SIGNALING_URL,
  API_ENDPOINTS as RAW_ENDPOINTS,
  getApiUrl,
  getSignalingUrl,
  getIceServers,
  getIcePolicy
} from '../config/apiConfig.js';

export const API_BASE = API_BASE_URL;
export const SIGNALING_BASE = SIGNALING_URL;
export const API_ENDPOINTS = RAW_ENDPOINTS;

/**
 * Backward compatibility: alias di getApiUrl().
 * Accetta sia endpoint relativi che assoluti.
 */
export function getApiFull(endpoint) {
  return getApiUrl(endpoint);
}

export {
  getApiUrl,
  getSignalingUrl,
  getIceServers,
  getIcePolicy
};

