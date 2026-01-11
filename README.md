# Torneo Freccette

SPA React (Vite) servita da un backend Express + Socket.IO per tornei e video-signaling. La SPA è montata sotto `/freccette` (root del dominio viene reindirizzata).

## Requisiti
- Node 18+
- SQLite (file `.db` creati automaticamente se mancanti)

## Variabili d'ambiente principali
- `JWT_SECRET` (obbligatorio): chiave per firmare i token JWT.
- `CORS_ORIGINS` (opzionale): lista di origin consentiti, separati da virgola. Default: `https://mad-dev.ddns.net,http://localhost:5173`.
- `VITE_API_URL`: URL pubblico dell'API (es. `https://mad-dev.ddns.net/api`).
- `VITE_SIGNALING_URL`: URL del signaling WebRTC (es. `https://mad-dev.ddns.net:4000`).
- `SSL_KEY_PATH` / `SSL_CERT_PATH` (signaling): percorsi ai certificati se vuoi HTTPS nativo sul servizio di signaling.

## Comandi principali
- Sviluppo frontend: `npm run dev` (Vite, ricordati di impostare `VITE_API_URL` / `VITE_SIGNALING_URL`).
- Build SPA: `npm run build` -> output in `dist/` (servito da Express sotto `/freccette`).
- Avvio backend API: `node server.js`.
- Avvio signaling server: `node server/video-signaling.js`.

## Note
- I file runtime (`*.db`, `data/single-matches`, `dist/`) sono ignorati dal VCS.
- Per l'accesso protetto, assicurati che client e server usino lo stesso `JWT_SECRET`; il server non parte se manca.
