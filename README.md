# Torneo Freccette

SPA React (Vite) servita da un backend Express + Socket.IO per tornei e video-signaling. La SPA è montata sotto `/freccette` (root del dominio viene reindirizzata).

## Requisiti
- Node 18+
- SQLite (file `.db` creati automaticamente se mancanti)

## Configurazione `.env` e segreti

I seguenti valori **non vanno committati**: crea un file `.env` nella root del progetto (accanto a `package.json`) e impostali lì. Il file è già ignorato da git (`.gitignore`).

### Backend API (`server.js`)
- `JWT_SECRET` (**obbligatorio**)  
  Chiave usata per firmare i token JWT (usata in `config/jwt.js`).  
  Puoi generarla con ad esempio:
  ```bash
  openssl rand -hex 32
  ```
- `CORS_ORIGINS` (opzionale)  
  Lista di origin consentiti, separati da virgola.  
  Esempio:
  ```env
  CORS_ORIGINS=http://localhost:5173,https://mio-dominio.example
  ```
- `NODE_ENV` (opzionale)  
  Usato per cookie sicuri, tipicamente `development` o `production`.

> Nota: il backend legge queste variabili dal processo Node; se usi Docker/systemd, ricordati di esportarle o montare il `.env` nel container/unit.

### Signaling WebRTC (`server/video-signaling.js`)
- `JWT_SECRET`  
  Deve essere **lo stesso valore** usato dal backend API.
- `CORS_ORIGINS` (opzionale)  
  Stessa semantica del backend.
- `SSL_KEY_PATH` / `SSL_CERT_PATH` (opzionali)  
  Percorsi a chiave e certificato per esporre il signaling in HTTPS diretto.  
  Esempio:
  ```env
  SSL_KEY_PATH=/etc/letsencrypt/live/esempio/privkey.pem
  SSL_CERT_PATH=/etc/letsencrypt/live/esempio/fullchain.pem
  ```
- `ONLINE_OFFLINE_GRACE_MS`, `LOGIN_NOTIFY_COOLDOWN_MS`, `LOGIN_NOTIFY_STARTUP_SUPPRESS_MS` (opzionali)  
  Parametri avanzati di timing per la presenza online; lasciali vuoti a meno di esigenze specifiche.

### Frontend (Vite)
Le variabili lato client devono iniziare con `VITE_` e vanno nel file `.env` o `.env.local` usato da Vite.

- `VITE_API_URL` (**consigliato**)  
  URL pubblico dell’API. Esempi:
  ```env
  # Sviluppo
  VITE_API_URL=http://localhost:3000/api
  # Produzione
  VITE_API_URL=https://mio-dominio.example/api
  ```
- `VITE_SIGNALING_URL` (opzionale ma consigliato)  
  URL pubblico del server di signaling:
  ```env
  VITE_SIGNALING_URL=https://mio-dominio.example:4000
  ```

### Esempio minimale di `.env` in sviluppo
```env
# Backend / signaling
JWT_SECRET=metti_qui_una_chiave_lunga_random
CORS_ORIGINS=http://localhost:5173

# Frontend
VITE_API_URL=http://localhost:3000/api
VITE_SIGNALING_URL=http://localhost:4000
```

## Comandi principali
- Sviluppo frontend: `npm run dev` (Vite, ricordati di impostare `VITE_API_URL` / `VITE_SIGNALING_URL`).
- Build SPA: `npm run build` -> output in `dist/` (servito da Express sotto `/freccette`).
- Avvio backend API: `node server.js`.
- Avvio signaling server: `node server/video-signaling.js`.

## Note
- I file runtime (`*.db`, `data/single-matches`, `dist/`) sono ignorati dal VCS.
- Per l'accesso protetto, assicurati che client e server usino lo stesso `JWT_SECRET`; il server non parte se manca.
