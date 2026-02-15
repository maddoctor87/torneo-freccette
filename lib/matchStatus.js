/**
 * Calcola lo stato logico di un match a partire dallo stato completo.
 * Mantiene compatibilità con la logica esistente in video-signaling.
 */
export function computeMatchStatus(state) {
  if (!state?.settings?.settingsConfirmed) return 'creata';
  if (state.matchEnded) return 'conclusa';
  if (state.matchStarted) return 'in_corso';

  const playersCount = state.players?.length || 0;
  const maxPlayers = state.maxPlayers || state.settings?.maxPlayers || 2;
  if (playersCount < maxPlayers) return 'postata_in_attesa';

  // Giocatori completi: se non è stato deciso chi inizia, fase "sorteggio"
  if (!state.settings?.startWinner) return 'sorteggio';
  return 'postata_avviabile';
}

/**
 * Restituisce la lista completa degli stati validi per un match.
 * Utile per validare input lato API.
 */
export function getAllValidStates() {
  return [
    'creata',
    'postata',
    'postata_in_attesa',
    'postata_avviabile',
    'sorteggio',
    'in_corso',
    'conclusa'
  ];
}

