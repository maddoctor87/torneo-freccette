import { fetchWithAuth } from '../utils/fetchWithAuth';
import React from 'react';
import { Navigate } from 'react-router-dom';

function ProtectedRoute({ user, children }) {
  if (user === null) {
    return <p>Caricamento...</p>; // Mostra un messaggio di caricamento
  }

  if (!user) {
    console.log('Utente non autenticato, reindirizzamento al login');
    return <Navigate to="/login" replace />;
  }

  console.log('Utente autenticato, accesso consentito');
  return children;
}

export default ProtectedRoute;