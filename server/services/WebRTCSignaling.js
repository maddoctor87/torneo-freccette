/**
 * WebRTCSignaling - Gestisce signaling WebRTC per video/audio
 * Estratto dal monolite video-signaling.js
 */
export class WebRTCSignaling {
  constructor() {
    this.rooms = new Map();  // roomId => { participants: Set, config: {} }
    this.socketToRoom = new Map(); // socketId => roomId
    this.socketToUser = new Map();  // socketId => { userId, nickname }
  }

  /**
   * Normalizza room ID
   */
  static normalizeRoomId(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  /**
   * Valida room ID
   */
  static isValidRoomId(value) {
    const ROOM_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
    const room = WebRTCSignaling.normalizeRoomId(value);
    return ROOM_ID_RE.test(room);
  }

  /**
   * Crea o ottiene una room WebRTC
   */
  getOrCreateRoom(roomId, config = {}) {
    if (!WebRTCSignaling.isValidRoomId(roomId)) {
      throw new Error('Invalid room ID');
    }

    if (!this.rooms.has(roomId)) {
      this.rooms.set(roomId, {
        participants: new Set(),
        config: {
          maxParticipants: 10,
          audioEnabled: true,
          videoEnabled: true,
          screenShareEnabled: true,
          ...config
        },
        createdAt: new Date().toISOString(),
        metadata: {}
      });
    }

    return this.rooms.get(roomId);
  }

  /**
   * Unisce utente alla room WebRTC
   */
  joinRoom(socket, roomId, userInfo) {
    if (!WebRTCSignaling.isValidRoomId(roomId)) {
      throw new Error('Invalid room ID');
    }

    const room = this.getOrCreateRoom(roomId);
    
    // Controlla limite partecipanti
    if (room.participants.size >= room.config.maxParticipants) {
      throw new Error('Room full');
    }

    // Registra socket
    this.socketToRoom.set(socket.id, roomId);
    this.socketToUser.set(socket.id, {
      userId: userInfo.userId,
      nickname: userInfo.nickname,
      role: userInfo.role || 'participant'
    });

    // Aggiungi alla room
    room.participants.add(socket.id);
    socket.join(roomId);

    // Notifica altri partecipanti
    socket.to(roomId).emit('webrtc-user-joined', {
      socketId: socket.id,
      userInfo: this.socketToUser.get(socket.id),
      participantCount: room.participants.size
    });

    // Invia lista partecipanti esistenti al nuovo utente
    const existingParticipants = Array.from(room.participants)
      .filter(id => id !== socket.id)
      .map(id => ({
        socketId: id,
        userInfo: this.socketToUser.get(id)
      }));

    socket.emit('webrtc-room-joined', {
      roomId,
      participants: existingParticipants,
      config: room.config
    });

    console.log(`WebRTC: ${userInfo.nickname} joined room ${roomId}`);
    
    return room;
  }

  /**
   * Rimuove utente dalla room WebRTC
   */
  leaveRoom(socket, notifyOthers = true) {
    const roomId = this.socketToRoom.get(socket.id);
    if (!roomId) return false;

    const room = this.rooms.get(roomId);
    if (!room) return false;

    const userInfo = this.socketToUser.get(socket.id);
    
    // Rimuovi dalla room
    room.participants.delete(socket.id);
    socket.leave(roomId);

    // Notifica altri partecipanti
    if (notifyOthers) {
      socket.to(roomId).emit('webrtc-user-left', {
        socketId: socket.id,
        userInfo,
        participantCount: room.participants.size
      });
    }

    // Cleanup socket maps
    this.socketToRoom.delete(socket.id);
    this.socketToUser.delete(socket.id);

    // Rimuovi room se vuota
    if (room.participants.size === 0) {
      this.rooms.delete(roomId);
      console.log(`WebRTC: Room ${roomId} deleted (empty)`);
    }

    if (userInfo) {
      console.log(`WebRTC: ${userInfo.nickname} left room ${roomId}`);
    }

    return true;
  }

  /**
   * Gestisce offer WebRTC
   */
  handleOffer(socket, data) {
    const { targetSocketId, offer, mediaTypes } = data;
    const roomId = this.socketToRoom.get(socket.id);
    const senderInfo = this.socketToUser.get(socket.id);

    if (!roomId || !targetSocketId || !offer) {
      socket.emit('webrtc-error', { error: 'Invalid offer data' });
      return;
    }

    // Verifica che target sia nella stessa room
    const targetRoomId = this.socketToRoom.get(targetSocketId);
    if (targetRoomId !== roomId) {
      socket.emit('webrtc-error', { error: 'Target not in same room' });
      return;
    }

    // Inoltra offer al target
    socket.to(targetSocketId).emit('webrtc-offer', {
      fromSocketId: socket.id,
      offer,
      mediaTypes,
      senderInfo
    });

    console.log(`WebRTC: Offer forwarded from ${senderInfo?.nickname} to target in room ${roomId}`);
  }

  /**
   * Gestisce answer WebRTC
   */
  handleAnswer(socket, data) {
    const { targetSocketId, answer } = data;
    const roomId = this.socketToRoom.get(socket.id);
    const senderInfo = this.socketToUser.get(socket.id);

    if (!roomId || !targetSocketId || !answer) {
      socket.emit('webrtc-error', { error: 'Invalid answer data' });
      return;
    }

    // Verifica che target sia nella stessa room
    const targetRoomId = this.socketToRoom.get(targetSocketId);
    if (targetRoomId !== roomId) {
      socket.emit('webrtc-error', { error: 'Target not in same room' });
      return;
    }

    // Inoltra answer al target
    socket.to(targetSocketId).emit('webrtc-answer', {
      fromSocketId: socket.id,
      answer,
      senderInfo
    });

    console.log(`WebRTC: Answer forwarded from ${senderInfo?.nickname} to target in room ${roomId}`);
  }

  /**
   * Gestisce ICE candidates
   */
  handleIceCandidate(socket, data) {
    const { targetSocketId, candidate } = data;
    const roomId = this.socketToRoom.get(socket.id);

    if (!roomId || !targetSocketId || !candidate) {
      socket.emit('webrtc-error', { error: 'Invalid ICE candidate data' });
      return;
    }

    // Verifica che target sia nella stessa room
    const targetRoomId = this.socketToRoom.get(targetSocketId);
    if (targetRoomId !== roomId) {
      socket.emit('webrtc-error', { error: 'Target not in same room' });
      return;
    }

    // Inoltra ICE candidate al target
    socket.to(targetSocketId).emit('webrtc-ice-candidate', {
      fromSocketId: socket.id,
      candidate
    });
  }

  /**
   * Gestisce condivisione schermo
   */
  handleScreenShare(socket, data) {
    const { action, metadata } = data; // action: 'start' | 'stop'
    const roomId = this.socketToRoom.get(socket.id);
    const userInfo = this.socketToUser.get(socket.id);

    if (!roomId) {
      socket.emit('webrtc-error', { error: 'Not in room' });
      return;
    }

    const room = this.rooms.get(roomId);
    if (!room || !room.config.screenShareEnabled) {
      socket.emit('webrtc-error', { error: 'Screen sharing not enabled' });
      return;
    }

    // Notifica altri partecipanti
    socket.to(roomId).emit('webrtc-screen-share', {
      fromSocketId: socket.id,
      userInfo,
      action,
      metadata
    });

    console.log(`WebRTC: Screen share ${action} by ${userInfo?.nickname} in room ${roomId}`);
  }

  /**
   * Gestisce mute/unmute audio
   */
  handleAudioToggle(socket, data) {
    const { muted } = data;
    const roomId = this.socketToRoom.get(socket.id);
    const userInfo = this.socketToUser.get(socket.id);

    if (!roomId) return;

    // Notifica altri partecipanti
    socket.to(roomId).emit('webrtc-audio-toggle', {
      fromSocketId: socket.id,
      userInfo,
      muted
    });

    console.log(`WebRTC: Audio ${muted ? 'muted' : 'unmuted'} by ${userInfo?.nickname} in room ${roomId}`);
  }

  /**
   * Gestisce on/off video
   */
  handleVideoToggle(socket, data) {
    const { enabled } = data;
    const roomId = this.socketToRoom.get(socket.id);
    const userInfo = this.socketToUser.get(socket.id);

    if (!roomId) return;

    // Notifica altri partecipanti
    socket.to(roomId).emit('webrtc-video-toggle', {
      fromSocketId: socket.id,
      userInfo,
      enabled
    });

    console.log(`WebRTC: Video ${enabled ? 'enabled' : 'disabled'} by ${userInfo?.nickname} in room ${roomId}`);
  }

  /**
   * Configura event handlers per socket
   */
  setupSocketHandlers(socket) {
    // Join room WebRTC
    socket.on('webrtc-join-room', (data) => {
      try {
        this.joinRoom(socket, data.roomId, data.userInfo);
      } catch (error) {
        socket.emit('webrtc-error', { error: error.message });
      }
    });

    // Leave room WebRTC
    socket.on('webrtc-leave-room', () => {
      this.leaveRoom(socket);
    });

    // WebRTC signaling
    socket.on('webrtc-offer', (data) => this.handleOffer(socket, data));
    socket.on('webrtc-answer', (data) => this.handleAnswer(socket, data));
    socket.on('webrtc-ice-candidate', (data) => this.handleIceCandidate(socket, data));

    // Media controls
    socket.on('webrtc-screen-share', (data) => this.handleScreenShare(socket, data));
    socket.on('webrtc-audio-toggle', (data) => this.handleAudioToggle(socket, data));
    socket.on('webrtc-video-toggle', (data) => this.handleVideoToggle(socket, data));

    // Disconnessione
    socket.on('disconnect', () => {
      this.leaveRoom(socket, true);
    });
  }

  /**
   * Ottiene info room WebRTC
   */
  getRoomInfo(roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return null;

    return {
      roomId,
      participantCount: room.participants.size,
      participants: Array.from(room.participants).map(socketId => 
        this.socketToUser.get(socketId)
      ).filter(Boolean),
      config: room.config,
      createdAt: room.createdAt
    };
  }

  /**
   * Ottiene statistiche WebRTC
   */
  getStats() {
    const rooms = Array.from(this.rooms.entries()).map(([roomId, room]) => ({
      roomId,
      participantCount: room.participants.size,
      createdAt: room.createdAt
    }));

    return {
      activeRooms: this.rooms.size,
      totalParticipants: Array.from(this.rooms.values())
        .reduce((sum, room) => sum + room.participants.size, 0),
      rooms,
      connectedSockets: this.socketToRoom.size
    };
  }

  /**
   * Forza disconnessione da room
   */
  forceLeaveRoom(socketId) {
    const roomId = this.socketToRoom.get(socketId);
    if (!roomId) return false;

    const room = this.rooms.get(roomId);
    if (!room) return false;

    // Rimuovi dalla room
    room.participants.delete(socketId);
    
    // Cleanup maps
    this.socketToRoom.delete(socketId);
    this.socketToUser.delete(socketId);

    // Rimuovi room se vuota
    if (room.participants.size === 0) {
      this.rooms.delete(roomId);
    }

    return true;
  }

  /**
   * Cleanup completo
   */
  cleanup() {
    console.log('WebRTCSignaling cleanup started...');
    
    // Rimuovi room vuote
    for (const [roomId, room] of this.rooms.entries()) {
      if (room.participants.size === 0) {
        this.rooms.delete(roomId);
      }
    }

    // Cleanup socket orfani
    for (const [socketId, roomId] of this.socketToRoom.entries()) {
      const room = this.rooms.get(roomId);
      if (!room || !room.participants.has(socketId)) {
        this.socketToRoom.delete(socketId);
        this.socketToUser.delete(socketId);
      }
    }

    console.log(`WebRTCSignaling cleanup completed. Active rooms: ${this.rooms.size}`);
  }

  /**
   * Reset completo
   */
  reset() {
    console.log('WebRTCSignaling reset - clearing all data');
    
    this.rooms.clear();
    this.socketToRoom.clear();
    this.socketToUser.clear();
  }
}