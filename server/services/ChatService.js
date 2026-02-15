/**
 * ChatService - Gestisce chat pubblica, messaggi privati e notifiche sistema
 * Estratto dal monolite video-signaling.js
 */
export class ChatService {
  constructor() {
    this.dashboardChat = [];  // Chat pubblica dashboard
    this.dashboardSystem = []; // Messaggi sistema
    this.privateChats = new Map(); // Chat private: key => messages[]
    
    // Configurazione
    this.PM_MAX_MESSAGE_LEN = 300;
    this.PM_MAX_HISTORY = 200;
    this.PM_HISTORY_SLICE = 50;
    this.MAX_DASHBOARD_MESSAGES = 200;
    this.MAX_SYSTEM_MESSAGES = 200;
  }

  /**
   * Normalizza nickname per sicurezza
   */
  static normalizeNickname(value) {
    return typeof value === 'string' ? value.trim().slice(0, 50) : '';
  }

  /**
   * Genera chiave univoca per chat private tra due utenti
   */
  static pmKey(userA, userB) {
    const a = ChatService.normalizeNickname(userA);
    const b = ChatService.normalizeNickname(userB);
    return [a, b].sort((x, y) => x.localeCompare(y)).join('|');
  }

  /**
   * Aggiunge messaggio alla chat dashboard pubblica
   */
  addDashboardMessage(nickname, message, io) {
    const safeNickname = ChatService.normalizeNickname(nickname);
    const safeMessage = typeof message === 'string' ? message.trim().slice(0, 500) : '';
    
    if (!safeNickname || !safeMessage) {
      return false;
    }

    const entry = {
      nickname: safeNickname,
      message: safeMessage,
      timestamp: new Date().toISOString()
    };

    this.dashboardChat.push(entry);
    
    // Mantieni solo ultimi N messaggi
    if (this.dashboardChat.length > this.MAX_DASHBOARD_MESSAGES) {
      this.dashboardChat.splice(0, this.dashboardChat.length - this.MAX_DASHBOARD_MESSAGES);
    }

    // Emit to all dashboard listeners
    if (io) {
      io.to('dashboard-chat').emit('dashboard-chat-message', entry);
    }

    return entry;
  }

  /**
   * Aggiunge messaggio sistema alla dashboard
   */
  addSystemMessage(entry, io) {
    if (!entry || typeof entry !== 'object') {
      return false;
    }

    // Valida e normalizza entry
    const systemEntry = {
      type: entry.type || 'info',
      nickname: ChatService.normalizeNickname(entry.nickname || ''),
      message: typeof entry.message === 'string' ? entry.message.slice(0, 500) : '',
      timestamp: entry.timestamp || new Date().toISOString()
    };

    this.dashboardSystem.push(systemEntry);

    // Mantieni solo ultimi N messaggi sistema
    if (this.dashboardSystem.length > this.MAX_SYSTEM_MESSAGES) {
      this.dashboardSystem.splice(0, this.dashboardSystem.length - this.MAX_SYSTEM_MESSAGES);
    }

    // Emit to dashboard listeners
    if (io) {
      io.to('dashboard-chat').emit('dashboard-system-message', systemEntry);
    }

    return systemEntry;
  }

  /**
   * Invia messaggio privato tra due utenti
   */
  sendPrivateMessage(fromNickname, toNickname, message, io) {
    const from = ChatService.normalizeNickname(fromNickname);
    const to = ChatService.normalizeNickname(toNickname);
    const msg = typeof message === 'string' ? message.trim().slice(0, this.PM_MAX_MESSAGE_LEN) : '';

    if (!from || !to || !msg || from === to) {
      return { success: false, error: 'Invalid parameters' };
    }

    const key = ChatService.pmKey(from, to);
    const pmEntry = {
      from,
      to,
      message: msg,
      timestamp: new Date().toISOString()
    };

    // Ottieni o crea cronologia chat privata
    if (!this.privateChats.has(key)) {
      this.privateChats.set(key, []);
    }

    const history = this.privateChats.get(key);
    history.push(pmEntry);

    // Mantieni solo ultimi messaggi
    if (history.length > this.PM_MAX_HISTORY) {
      history.splice(0, history.length - this.PM_MAX_HISTORY);
    }

    // Emit ai partecipanti della chat privata
    if (io) {
      io.to(`pm:${key}`).emit('pm-message', pmEntry);
    }

    return { success: true, message: pmEntry };
  }

  /**
   * Ottiene cronologia chat privata tra due utenti
   */
  getPrivateMessageHistory(userA, userB, limit = null) {
    const key = ChatService.pmKey(userA, userB);
    const history = this.privateChats.get(key) || [];
    
    if (limit && limit > 0) {
      return history.slice(-limit);
    }
    
    return [...history];
  }

  /**
   * Unisce utente a chat privata (per Socket.IO room)
   */
  joinPrivateChat(socket, nickname, peerNickname) {
    const user = ChatService.normalizeNickname(nickname);
    const peer = ChatService.normalizeNickname(peerNickname);
    
    if (!user || !peer || user === peer) {
      return { success: false, error: 'Invalid nicknames' };
    }

    const key = ChatService.pmKey(user, peer);
    
    // Join socket alla room privata
    socket.join(`pm:${key}`);
    
    // Invia cronologia recente
    const history = this.getPrivateMessageHistory(user, peer, this.PM_HISTORY_SLICE);
    socket.emit('pm-history', { with: peer, messages: history });

    return { success: true, key, roomId: `pm:${key}` };
  }

  /**
   * Rimuove utente da chat privata
   */
  leavePrivateChat(socket, nickname, peerNickname) {
    const user = ChatService.normalizeNickname(nickname);
    const peer = ChatService.normalizeNickname(peerNickname);
    
    if (!user || !peer) {
      return false;
    }

    const key = ChatService.pmKey(user, peer);
    socket.leave(`pm:${key}`);
    
    return true;
  }

  /**
   * Unisce utente alla chat dashboard
   */
  joinDashboardChat(socket, nickname) {
    const user = ChatService.normalizeNickname(nickname);
    if (!user) {
      return { success: false, error: 'Invalid nickname' };
    }

    socket.join('dashboard-chat');
    
    // Invia cronologia recente chat
    socket.emit('dashboard-chat-history', this.dashboardChat.slice(-50));
    socket.emit('dashboard-system-history', this.dashboardSystem.slice(-20));

    return { success: true, roomId: 'dashboard-chat' };
  }

  /**
   * Rimuove utente dalla chat dashboard
   */
  leaveDashboardChat(socket) {
    socket.leave('dashboard-chat');
    return true;
  }

  /**
   * Notifica login utente
   */
  notifyUserLogin(nickname, io) {
    const user = ChatService.normalizeNickname(nickname);
    if (!user) return false;

    this.addSystemMessage({
      type: 'login',
      nickname: user,
      message: `${user} è entrato`,
      timestamp: new Date().toISOString()
    }, io);

    return true;
  }

  /**
   * Notifica logout utente
   */
  notifyUserLogout(nickname, io) {
    const user = ChatService.normalizeNickname(nickname);
    if (!user) return false;

    this.addSystemMessage({
      type: 'logout',
      nickname: user,
      message: `${user} è uscito`,
      timestamp: new Date().toISOString()
    }, io);

    return true;
  }

  /**
   * Notifica inizio match
   */
  notifyMatchStarted(roomId, players, io) {
    const playerNames = players.map(p => ChatService.normalizeNickname(p.nickname)).filter(Boolean);
    
    if (playerNames.length === 0) return false;

    this.addSystemMessage({
      type: 'match-start',
      message: `Match iniziato: ${playerNames.join(' vs ')} in room ${roomId}`,
      timestamp: new Date().toISOString()
    }, io);

    return true;
  }

  /**
   * Notifica fine match
   */
  notifyMatchFinished(roomId, winner, players, io) {
    const safeWinner = ChatService.normalizeNickname(winner);
    const playerNames = players.map(p => ChatService.normalizeNickname(p.nickname)).filter(Boolean);
    
    if (!safeWinner || playerNames.length === 0) return false;

    this.addSystemMessage({
      type: 'match-end',
      nickname: safeWinner,
      message: `${safeWinner} ha vinto il match contro ${playerNames.filter(p => p !== safeWinner).join(', ')}`,
      timestamp: new Date().toISOString()
    }, io);

    return true;
  }

  /**
   * Pulisce chat vecchie (manutenzione)
   */
  cleanup() {
    // Rimuovi chat private troppo vecchie o vuote
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - 7); // 7 giorni fa

    for (const [key, messages] of this.privateChats.entries()) {
      if (messages.length === 0) {
        this.privateChats.delete(key);
        continue;
      }

      // Rimuovi messaggi più vecchi di 7 giorni
      const recentMessages = messages.filter(msg => 
        new Date(msg.timestamp) > cutoffDate
      );

      if (recentMessages.length === 0) {
        this.privateChats.delete(key);
      } else {
        this.privateChats.set(key, recentMessages);
      }
    }

    console.log(`Chat cleanup completed. Active private chats: ${this.privateChats.size}`);
  }

  /**
   * Statistiche chat
   */
  getStats() {
    return {
      dashboardMessages: this.dashboardChat.length,
      systemMessages: this.dashboardSystem.length,
      privateChats: this.privateChats.size,
      totalPrivateMessages: Array.from(this.privateChats.values())
        .reduce((sum, messages) => sum + messages.length, 0)
    };
  }

  /**
   * Ottiene chat dashboard (per admin)
   */
  getDashboardChat(limit = 100) {
    return this.dashboardChat.slice(-limit);
  }

  /**
   * Ottiene messaggi sistema (per admin)
   */
  getSystemMessages(limit = 50) {
    return this.dashboardSystem.slice(-limit);
  }

  /**
   * Ricerca nei messaggi
   */
  searchMessages(query, type = 'all') {
    const searchQuery = query.toLowerCase();
    const results = [];

    if (type === 'all' || type === 'dashboard') {
      this.dashboardChat.forEach(msg => {
        if (msg.message.toLowerCase().includes(searchQuery) || 
            msg.nickname.toLowerCase().includes(searchQuery)) {
          results.push({ ...msg, source: 'dashboard' });
        }
      });
    }

    if (type === 'all' || type === 'system') {
      this.dashboardSystem.forEach(msg => {
        if (msg.message.toLowerCase().includes(searchQuery) || 
            msg.nickname.toLowerCase().includes(searchQuery)) {
          results.push({ ...msg, source: 'system' });
        }
      });
    }

    return results.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  }
}