/**
 * Normalizza i nomi e i metadati di un match per utilizzo coerente
 * tra backend e frontend.
 */
export function normalizeMatchNames(match) {
  if (!match || typeof match !== 'object') return {};

  const titleRaw = typeof match.title === 'string' ? match.title : '';
  const title = titleRaw.trim() || 'Match';

  const roomName = match.roomName || match.id || '';

  return {
    ...match,
    title,
    roomName
  };
}

