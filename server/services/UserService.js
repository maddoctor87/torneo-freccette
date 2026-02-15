/**
 * UserService - Gestisce utenti online/offline e presenza
 * Estratto dal monolite video-signaling.js
 */
export class UserService {
  constructor(databaseService) {
    this.databaseService = databaseService;
    
    // Maps per tracking presenza utenti
    this.onlineSocketsByUserId = new Map(); // userId => Set(socketId)
    this.onlineUsersByUserId = new Set();   // userId (debounced presence)
    this.offlineTimersByUserId = new Map();  // userId => Timeout
    this.lastLoginNotifyAtByUserId = new Map(); // userId => epoch ms
    
    // Configurazione timing
    this.OFFLINE_GRACE_MS = Number.parseInt(process.env.ONLINE_OFFLINE_GRACE_MS || '12000', 10);
    this.LOGIN_NOTIFY_COOLDOWN_MS = Number.parseInt(process.env.LOGIN_NOTIFY_COOLDOWN_MS || '120000', 10);
    this.LOGIN_NOTIFY_STARTUP_SUPPRESS_MS = Number.parseInt(process.env.LOGIN_NOTIFY_STARTUP_SUPPRESS_MS || '5000', 10);
    
    this.startedAt = Date.now();
  }

  /**
   * Normalizza nickname per sicurezza
   */
  static normalizeNickname(value) {
    return typeof value === 'string' ? value.trim().slice(0, 50) : '';
  }

  /**
   * Cancella timer offline per utente
   */
  cancelOfflineTimer(userId) {
    const key = String(userId);
    const timer = this.offlineTimersByUserId.get(key);
    if (!timer) return;
    
    clearTimeout(timer);
    this.offlineTimersByUserId.delete(key);
  }

  /**
   * Programma utente come offline dopo grace period
   */
  scheduleUserOffline(userId, io) {
    const key = String(userId);
    
    // Se l'utente è già offline o ha già un timer, skip
    if (!this.onlineUsersByUserId.has(key)) return;
    if (this.offlineTimersByUserId.has(key)) return;
    
    const timer = setTimeout(() => {
      this.offlineTimersByUserId.delete(key);
      
      // Controlla se ha ancora socket attivi
      const sockets = this.onlineSocketsByUserId.get(key);
      if (sockets && sockets.size > 0) return;
      
      // Rimuovi da presenza
      this.onlineSocketsByUserId.delete(key);
      this.onlineUsersByUserId.delete(key);
      
      // Aggiorna database
      if (this.databaseService) {
        this.databaseService.setUserOnline(userId, false, () => {
          if (io) {
            io.emit('online-users-updated');
          }
        });
      }
    }, this.OFFLINE_GRACE_MS);
    
    this.offlineTimersByUserId.set(key, timer);
  }

  /**
   * Notifica login utente (con cooldown)
   */
  maybeNotifyLogin(userId, nickname, chatService) {
    const key = String(userId);
    const safeNick = UserService.normalizeNickname(nickname);
    if (!safeNick) return;
    
    const now = Date.now();
    
    // Sopprime notifiche durante startup
    if (now - this.startedAt < this.LOGIN_NOTIFY_STARTUP_SUPPRESS_MS) return;
    
    // Controlla cooldown
    const last = this.lastLoginNotifyAtByUserId.get(key) || 0;
    if (now - last < this.LOGIN_NOTIFY_COOLDOWN_MS) return;
    
    this.lastLoginNotifyAtByUserId.set(key, now);
    
    // Invia notifica tramite ChatService
    if (chatService) {
      chatService.addSystemMessage({
        type: 'login',
        nickname: safeNick,
        message: `${safeNick} è entrato`,
        timestamp: new Date().toISOString()
      });
    }
  }

  /**
   * Registra socket come online per utente
   */
  registerOnlineSocket(userId, socketId, nickname, io, chatService) {
    const key = String(userId);
    
    // Cancella eventuale timer offline
    this.cancelOfflineTimer(userId);
    
    // Aggiungi socket al set dell'utente
    const existing = this.onlineSocketsByUserId.get(key) || new Set();
    const wasEmpty = existing.size === 0;
    const wasOffline = !this.onlineUsersByUserId.has(key);
    
    existing.add(socketId);
    this.onlineSocketsByUserId.set(key, existing);
    
    // Se è il primo socket, segna come online nel DB
    if (wasEmpty && this.databaseService) {
      this.databaseService.setUserOnline(userId, true, () => {
        if (io) {
          io.emit('online-users-updated');
        }
      });
    }
    
    // Se era offline, aggiungi alla presenza e notifica
    if (wasOffline) {
      this.onlineUsersByUserId.add(key);
      this.maybeNotifyLogin(userId, nickname, chatService);
    }
  }

  /**
   * Rimuove socket da utente e gestisce offline
   */
  unregisterOnlineSocket(userId, socketId, io) {
    const key = String(userId);
    const existing = this.onlineSocketsByUserId.get(key);
    
    if (!existing) return;
    
    existing.delete(socketId);
    
    // Se non ha più socket attivi, programma offline
    if (existing.size === 0) {
      this.onlineSocketsByUserId.delete(key);
      this.scheduleUserOffline(userId, io);
    }
  }

  /**
   * Forza utente offline (per disconnessioni)
   */
  forceUserOffline(userId, io) {
    const key = String(userId);
    
    // Cancella timer se esiste
    this.cancelOfflineTimer(userId);
    
    // Rimuovi da tutte le mappe
    this.onlineSocketsByUserId.delete(key);
    this.onlineUsersByUserId.delete(key);
    
    // Aggiorna database
    if (this.databaseService) {
      this.databaseService.setUserOnline(userId, false, () => {
        if (io) {
          io.emit('online-users-updated');
        }
      });
    }
  }

  /**
   * Ottiene lista utenti online
   */
  getOnlineUsers() {
    return Array.from(this.onlineUsersByUserId);
  }

  /**
   * Controlla se utente è online
   */
  isUserOnline(userId) {
    const key = String(userId);
    return this.onlineUsersByUserId.has(key);
  }

  /**
   * Ottiene socket attivi per utente
   */
  getUserSockets(userId) {
    const key = String(userId);
    return this.onlineSocketsByUserId.get(key) || new Set();
  }

  /**
   * Ottiene conteggio socket per utente
   */
  getUserSocketCount(userId) {
    return this.getUserSockets(userId).size;
  }

  /**
   * Ottiene utenti con socket multipli (possibili tab multiple)
   */
  getMultiSocketUsers() {
    const multiUsers = [];
    
    for (const [userId, sockets] of this.onlineSocketsByUserId.entries()) {
      if (sockets.size > 1) {
        multiUsers.push({
          userId,
          socketCount: sockets.size,
          sockets: Array.from(sockets)
        });
      }
    }
    
    return multiUsers;
  }

  /**
   * Pulisce timer e connessioni orfane
   */
  cleanup() {
    console.log('UserService cleanup started...');
    
    // Pulisci timer scaduti
    const now = Date.now();
    let timersCleared = 0;
    
    for (const [userId, timer] of this.offlineTimersByUserId.entries()) {
      if (timer._idleStart + timer._idleTimeout < now) {
        clearTimeout(timer);
        this.offlineTimersByUserId.delete(userId);
        timersCleared++;
      }
    }
    
    // Pulisci utenti online senza socket
    let orphansRemoved = 0;
    for (const userId of this.onlineUsersByUserId) {
      const sockets = this.onlineSocketsByUserId.get(userId);
      if (!sockets || sockets.size === 0) {
        this.onlineUsersByUserId.delete(userId);
        orphansRemoved++;
      }
    }
    
    console.log(`UserService cleanup: ${timersCleared} timers cleared, ${orphansRemoved} orphans removed`);
  }

  /**
   * Ottiene statistiche servizio
   */
  getStats() {
    return {
      onlineUsers: this.onlineUsersByUserId.size,
      totalSockets: Array.from(this.onlineSocketsByUserId.values())
        .reduce((sum, sockets) => sum + sockets.size, 0),
      activeTimers: this.offlineTimersByUserId.size,
      multiSocketUsers: this.getMultiSocketUsers().length,
      uptime: Date.now() - this.startedAt,
      averageSocketsPerUser: this.onlineUsersByUserId.size > 0 ?
        Array.from(this.onlineSocketsByUserId.values())
          .reduce((sum, sockets) => sum + sockets.size, 0) / this.onlineUsersByUserId.size :
        0
    };
  }

  /**
   * Ottiene dettagli presenza utenti (per debug/admin)
   */
  getPresenceDetails() {
    const details = [];
    
    for (const userId of this.onlineUsersByUserId) {
      const sockets = this.onlineSocketsByUserId.get(userId) || new Set();
      const hasOfflineTimer = this.offlineTimersByUserId.has(userId);
      const lastLoginNotify = this.lastLoginNotifyAtByUserId.get(userId);
      
      details.push({
        userId,
        socketCount: sockets.size,
        sockets: Array.from(sockets),
        hasOfflineTimer,
        lastLoginNotify: lastLoginNotify ? new Date(lastLoginNotify).toISOString() : null
      });
    }
    
    return details.sort((a, b) => b.socketCount - a.socketCount);
  }

  /**
   * Reset completo (per restart del servizio)
   */
  reset() {
    console.log('UserService reset - clearing all presence data');
    
    // Cancella tutti i timer
    for (const timer of this.offlineTimersByUserId.values()) {
      clearTimeout(timer);
    }
    
    // Pulisci tutte le mappe
    this.onlineSocketsByUserId.clear();
    this.onlineUsersByUserId.clear();
    this.offlineTimersByUserId.clear();
    this.lastLoginNotifyAtByUserId.clear();
    
    // Reset tutti gli utenti come offline nel DB
    if (this.databaseService && this.databaseService.usersDb) {
      this.databaseService.usersDb.run('UPDATE users SET online = 0', [], (err) => {
        if (err) {
          console.error('Errore reset users online:', err);
        } else {
          console.log('All users marked offline in database');
        }
      });
    }
  }

  /**
   * Gestisce shutdown graceful
   */
  async shutdown() {
    console.log('UserService shutting down...');
    
    // Notifica tutti gli utenti
    for (const userId of this.onlineUsersByUserId) {
      this.forceUserOffline(userId);
    }
    
    this.reset();
    console.log('UserService shutdown completed');
  }
}