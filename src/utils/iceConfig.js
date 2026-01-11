export function getIceServers() {
  const servers = [{ urls: 'stun:stun.l.google.com:19302' }];
  const turnUrl = import.meta.env.VITE_TURN_URL;
  const turnUser = import.meta.env.VITE_TURN_USER;
  const turnPass = import.meta.env.VITE_TURN_PASS;
  if (turnUrl) {
    const withParams = turnUrl.includes('?') ? turnUrl : `${turnUrl}?transport=udp`;
    // Prova anche la variante TLS sulla 5349
    const tlsBase = turnUrl
      .replace(/^turn:/, 'turns:')
      .replace(':3478', ':5349');
    const tlsUrl = tlsBase.includes('?') ? tlsBase : `${tlsBase}?transport=tcp`;
    servers.push({
      urls: [withParams, tlsUrl],
      username: turnUser || undefined,
      credential: turnPass || undefined
    });
  }
  return servers;
}

export function getIcePolicy() {
  const forceTurn = String(import.meta.env.VITE_FORCE_TURN || '').toLowerCase();
  return forceTurn === 'true' || forceTurn === '1' ? 'relay' : 'all';
}
