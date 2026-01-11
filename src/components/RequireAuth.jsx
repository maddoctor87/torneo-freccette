// RequireAuth.jsx
import React from 'react';
import { Navigate } from 'react-router-dom';
import { isTokenValid } from '../utils/authToken';

export default function RequireAuth({ children }) {
  const token = localStorage.getItem('token');
  if (!isTokenValid(token)) {
    localStorage.removeItem('token');
    return <Navigate to="/" replace />;
  }
  return children;
}
