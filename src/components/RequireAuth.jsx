/**
 * RequireAuth - Route protection component
 * Token valido: mostra la pagina. Token scaduto: prova il refresh col cookie prima di
 * mandare al login. Nessun token: redirect.
 */
import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { isTokenValid, getToken, clearToken } from '../services/AuthService';
import { refreshAccessToken } from '../utils/fetchWithAuth';

/**
 * @param {React.ReactNode} children - Componenti da mostrare se autenticato
 * @param {string} redirectTo - [Opzionale] Path di reindirizzamento (default: "/")
 */
export default function RequireAuth({ children, redirectTo = '/' }) {
  const [, setRefreshed] = useState(0);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const token = getToken();
  const expired = Boolean(token) && !isTokenValid(token);

  useEffect(() => {
    if (!expired) return undefined;
    let alive = true;
    refreshAccessToken().then((fresh) => {
      if (!alive) return;
      if (fresh) setRefreshed((n) => n + 1);
      else {
        clearToken();
        setRefreshFailed(true);
      }
    });
    return () => { alive = false; };
  }, [expired]);

  if (!token || refreshFailed) return <Navigate to={redirectTo} replace />;
  if (expired) return <p>Caricamento...</p>;
  return children;
}
