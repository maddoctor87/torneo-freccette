export function resolveSignalingUrl() {
  const env = import.meta.env.VITE_SIGNALING_URL;
  if (env) return env.replace(/\/$/, '');
  if (typeof window === 'undefined') return 'http://localhost:4000';
  const { protocol, hostname } = window.location;
  // Prefer stesso schema per evitare mixed content; porta di default 4000 per signaling
  const port = 4000;
  const scheme = protocol === 'https:' ? 'https://' : `${protocol}//`;
  return `${scheme}${hostname}:${port}`;
}
