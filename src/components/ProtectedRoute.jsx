/**
 * ProtectedRoute - Alias per RequireAuth (backwards compatibility)
 * DEPRECATO: usare RequireAuth direttamente
 * 
 * Questo componente è mantenuto per compatibilità all'indietro,
 * ma nuovo codice dovrebbe usare RequireAuth
 */
import RequireAuth from './RequireAuth';

// Esporta RequireAuth come ProtectedRoute per compatibilità
export default function ProtectedRoute({ user, children, redirectTo = '/' }) {
  return <RequireAuth user={user} redirectTo={redirectTo}>{children}</RequireAuth>;
}