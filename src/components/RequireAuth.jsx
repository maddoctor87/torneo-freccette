/**
 * RequireAuth - Route protection component
 * Verifica autenticazione tramite token valido
 * Supporta anche user object dal context per maggior flessibilità
 */
import React from 'react';
import { Navigate } from 'react-router-dom';
import { isTokenValid, getToken, clearToken } from '../services/AuthService';

/**
 * Componente wrapper per proteggere route che richiedono autenticazione
 * @param {React.ReactNode} children - Componenti da mostrare se autenticato
 * @param {Object} user - [Opzionale] Oggetto utente dal context (per compatibility con ProtectedRoute)
 * @param {string} redirectTo - [Opzionale] Path di reindirizzamento (default: "/")
 */
export default function RequireAuth({ children, user, redirectTo = '/' }) {
  // Se user prop è passato dal context (AppUser flow)
  if (user !== undefined) {
    // User è null = ancora caricando
    if (user === null) {
      return <p>Caricamento...</p>;
    }
    // User è falsy = non autenticato
    if (!user) {
      return <Navigate to={redirectTo} replace />;
    }
    // User è un oggetto valido = autenticato
    return children;
  }

  // Fallback: controlla il token (per route senza user prop)
  const token = getToken();
  if (!isTokenValid(token)) {
    clearToken();
    return <Navigate to={redirectTo} replace />;
  }

  return children;
}
