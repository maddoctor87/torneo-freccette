import React, { useEffect, useMemo, useRef, useState } from 'react';
import { signalingSocket as socket } from '../services/signalingSocket';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { fetchWithAuth, refreshAccessToken } from '../utils/fetchWithAuth';
import { isTokenValid, getToken } from '../services/AuthService';
import { getIceServers, getIcePolicy } from '../utils/iceConfig';
import { getSignalingUrl } from '../config/apiConfig';
import {
  DEFAULT_FINISH_RULE,
  DEFAULT_GAME_TYPE,
  DEFAULT_IN_RULE,
  DEFAULT_START_RULE,
  formatFinishRuleLabel,
  formatInRuleLabel,
  getDefaultInRule
} from '../../lib/gameRules.js';

const SIGNALING_URL = getSignalingUrl();
const STUN_SERVERS = getIceServers();
const ICE_POLICY = getIcePolicy();
const WAN_VIDEO_DEFAULT_WIDTH = 640;
const WAN_VIDEO_DEFAULT_HEIGHT = 360;
const WAN_VIDEO_DEFAULT_FPS = 15;
const WAN_VIDEO_MAX_BITRATE = 400000;
const WAN_AUDIO_MAX_BITRATE = 32000;
import checkoutTable from '../data/checkoutTable.json';

export default function SingleMatchRoomLocal({ user }) {
  const { roomName } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const nickname = searchParams.get('nickname');
  const creatorParam = searchParams.get('creator');
  const roleParam = searchParams.get('role');
  const titleParam = searchParams.get('title');
  const gameTypeParam = searchParams.get('gameType');
  const bestOfParam = searchParams.get('bestOf');
  const maxPlayersParam = searchParams.get('maxPlayers');
  const finishRuleParam = searchParams.get('finishRule');
  const startRuleParam = searchParams.get('startRule');
  const inRuleParam = searchParams.get('inRule');
  const settingsConfirmedParam = searchParams.get('settingsConfirmed');
  const player1NameParam = searchParams.get('player1Name');
  const player2NameParam = searchParams.get('player2Name');

  const [gameType, setGameType] = useState(DEFAULT_GAME_TYPE);
  const [bestOf, setBestOf] = useState(3);
  const [finishRule, setFinishRule] = useState(DEFAULT_FINISH_RULE);
  const [inRule, setInRule] = useState(DEFAULT_IN_RULE);
  const [startRule, setStartRule] = useState(DEFAULT_START_RULE);
  const [startWinner, setStartWinner] = useState('');
  const [startScore, setStartScore] = useState({});
  const [settingsConfirmed, setSettingsConfirmed] = useState(false);
  const [maxPlayers, setMaxPlayers] = useState(2);
  const [playMode] = useState('local');
  const [players, setPlayers] = useState([]);
  const [playerRoles, setPlayerRoles] = useState({ player1: '', player2: '' });
  const [matchStarted, setMatchStarted] = useState(false);
  const [matchEnded, setMatchEnded] = useState(false);
  const [winner, setWinner] = useState('');
  const [legs, setLegs] = useState({});
  const [legMessage, setLegMessage] = useState('');
  const [legWinner, setLegWinner] = useState('');
  const [scores, setScores] = useState({});
  const [currentTurn, setCurrentTurn] = useState(0);
  const [turnHistory, setTurnHistory] = useState([]);
  const [turnBuffer, setTurnBuffer] = useState(null);
  const [scoreError, setScoreError] = useState('');
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [matchNotFound, setMatchNotFound] = useState(false);
  const [matchLoadError, setMatchLoadError] = useState('');
  const [localStream, setLocalStream] = useState(null);
  const [remoteStreams, setRemoteStreams] = useState({}); // { peerId: { stream, nickname } }
  const [audioEnabled, setAudioEnabled] = useState(false);
  // Start muted to avoid browser autoplay blocking remote video streams.
  const [audioOutputEnabled, setAudioOutputEnabled] = useState(false);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [videoResolution, setVideoResolution] = useState('');
  const [videoFps, setVideoFps] = useState('');
  const [devices, setDevices] = useState({ audio: [], video: [] });
  const [selectedMic, setSelectedMic] = useState('');
  const [selectedCam, setSelectedCam] = useState('');
  const [showAvSettings, setShowAvSettings] = useState(false);
  const [localScores, setLocalScores] = useState(scores);
  const [inputs, setInputs] = useState({});
  const [turnThrows, setTurnThrows] = useState({});
  const [multiplier, setMultiplier] = useState(1);
  const [turnIdx, setTurnIdx] = useState(currentTurn || 0);
  const [message, setMessage] = useState('');
  const [lastScoreNotice, setLastScoreNotice] = useState('');
  const [lastScores, setLastScores] = useState({});
  const [lastThrows, setLastThrows] = useState({});
  const turnAccumRef = useRef({});
  const currentTurnRef = useRef(turnIdx);
  const inRuleTouchedRef = useRef(false);
  const roomNameRef = useRef(roomName);
  roomNameRef.current = roomName;
  // Eventi di un'altra room (socket condiviso): ignorali se il payload porta l'id room
  const isOtherRoom = (room) => !!room && room !== roomNameRef.current;
  const pendingCandidatesRef = useRef({});
  const stateRequestedRef = useRef({ room: null, requested: false });
  const isPeerClosed = (pc) => pc && (pc.signalingState === 'closed' || pc.connectionState === 'closed');
  const bucketDefs = useMemo(() => ([
    { label: "180's", min: 180, max: 180 },
    { label: '160 - 179', min: 160, max: 179 },
    { label: '140 - 159', min: 140, max: 159 },
    { label: '120 - 139', min: 120, max: 139 },
    { label: '100 - 119', min: 100, max: 119 },
    { label: '80 - 99', min: 80, max: 99 },
    { label: '60 - 79', min: 60, max: 79 },
    { label: '0 - 59', min: 0, max: 59 }
  ]), []);
  const matchStats = useMemo(() => {
    const stats = {};
    players.forEach(p => {
      stats[p] = {
        totalScored: 0,
        dartsThrown: 0,
        turnTotals: [],
        ranges: Object.fromEntries(bucketDefs.map(b => [b.label, 0])),
        highest: null,
        doublesHit: 0,
        legDarts: {},
        bestLeg: null,
        playedLegs: legs?.[p] ?? null
      };
    });
    if (!Array.isArray(turnHistory)) return stats;
    // normalizza: unisci entry consecutive dello stesso player/leg (stayOnTurn)
    const normalized = [];
    (turnHistory || []).forEach(t => {
      const last = normalized[normalized.length - 1];
      if (last && last.player === t.player && last.leg === t.leg) {
        last.scored = (Number(last.scored) || 0) + (Number(t.scored) || 0);
        const arrPrev = Array.isArray(last.throws) ? last.throws : [];
        const arrCurr = Array.isArray(t.throws) ? t.throws : [];
        last.throws = [...arrPrev, ...arrCurr];
        last.remaining = t.remaining;
        last.turnDurationMs = (Number(last.turnDurationMs) || 0) + (Number(t.turnDurationMs) || 0);
        last.timestamp = t.timestamp || last.timestamp;
      } else {
        normalized.push({ ...t });
      }
    });

    normalized.forEach(t => {
      const player = t?.player;
      if (!player || !stats[player]) return;
      const throwsArr = Array.isArray(t.throws) ? t.throws : [];
      const turnTotal = throwsArr.length > 0
        ? throwsArr.reduce((a, b) => a + (typeof b === 'object' ? (Number(b.score) || 0) : (Number(b) || 0)), 0)
        : Number(t.scored) || 0;
      const dartsInTurn = throwsArr.some(th => th?.lite) ? 3 : (throwsArr.length > 0 ? throwsArr.length : (turnTotal > 0 ? 3 : 0));
      stats[player].turnTotals.push(turnTotal);
      stats[player].totalScored += turnTotal;
      stats[player].dartsThrown += dartsInTurn;
      stats[player].highest = Math.max(stats[player].highest || 0, turnTotal);
      throwsArr.forEach(th => {
        if (typeof th === 'object' && th.multiplier === 2) stats[player].doublesHit += 1;
      });
      const bucket = bucketDefs.find(b => turnTotal >= b.min && turnTotal <= b.max);
      if (bucket) stats[player].ranges[bucket.label] = (stats[player].ranges[bucket.label] || 0) + 1;
      const legId = t.leg ?? t.legIndex;
      if (legId !== undefined && legId !== null) {
        if (!stats[player].legDarts[legId]) stats[player].legDarts[legId] = 0;
        stats[player].legDarts[legId] += dartsInTurn;
      }
    });
    players.forEach(p => {
      const s = stats[p];
      const legValues = Object.values(s.legDarts || {});
      if (legValues.length > 0) s.bestLeg = Math.min(...legValues.filter(v => v > 0));
      if (s.playedLegs == null && legValues.length > 0) s.playedLegs = legValues.length;
    });
    // fallback: aggiungi l'ultimo turno locale confermato se non presente nei log
    players.forEach(p => {
      const pendingThrows = lastThrows[p];
      if (Array.isArray(pendingThrows) && pendingThrows.length === 3) {
        const turnTotal = pendingThrows.reduce((a, b) => a + (typeof b === 'object' ? (Number(b.score) || 0) : (Number(b) || 0)), 0);
        const dartsInTurn = pendingThrows.length;
        const lastLogged = [...(turnHistory || [])].reverse().find(t => t.player === p);
        const alreadyCounted =
          lastLogged &&
          (Number(lastLogged.scored) || 0) === turnTotal &&
          (Array.isArray(lastLogged.throws) ? lastLogged.throws.length : 0) === pendingThrows.length;
        if (alreadyCounted) return;
        stats[p].turnTotals.push(turnTotal);
        stats[p].totalScored += turnTotal;
        stats[p].dartsThrown += dartsInTurn;
        stats[p].highest = Math.max(stats[p].highest || 0, turnTotal);
        const bucket = bucketDefs.find(b => turnTotal >= b.min && turnTotal <= b.max);
        if (bucket) stats[p].ranges[bucket.label] = (stats[p].ranges[bucket.label] || 0) + 1;
      }
    });
    return stats;
  }, [players, turnHistory, bucketDefs, legs, lastThrows]);
  const peerConnectionsRef = useRef({});
  const localStreamRef = useRef(null);
  const localVideoRef = useRef(null);
  const peerNicknamesRef = useRef({});
  const mainVideoRef = useRef(null);
  const overlayVideoRef = useRef(null);
  const [overlayStream, setOverlayStream] = useState(null);
  const [overlayNick, setOverlayNick] = useState('');
  const lastMainStreamRef = useRef(null);
  const lastOverlayStreamRef = useRef(null);
  // Callback ref: il <video> puo' essere (ri)montato dopo che lo stream e' gia' stato scelto (cambio layout
  // all'avvio, overlay montato condizionalmente): restava nero fino al cambio stream successivo (cambio turno).
  const attachMainVideo = (el) => { mainVideoRef.current = el; if (el && el.srcObject !== lastMainStreamRef.current) el.srcObject = lastMainStreamRef.current; };
  const attachOverlayVideo = (el) => { overlayVideoRef.current = el; if (el && el.srcObject !== lastOverlayStreamRef.current) el.srcObject = lastOverlayStreamRef.current; };
  const lastOverlayNickRef = useRef('');
  const [camFeeds, setCamFeeds] = useState({ local: null, remotes: {} }); // {local: {stream}, remotes: {peerId: {stream, nickname, role}}}
  const [layoutStyle, setLayoutStyle] = useState('local');
  useEffect(() => {
    localStreamRef.current = localStream || null;
  }, [localStream]);
  const checkoutMap = useMemo(() => {
    const map = new Map();
    (checkoutTable?.two_dart_finishes || []).forEach(item => map.set(item.score, item.checkout));
    (checkoutTable?.three_dart_finishes || []).forEach(item => map.set(item.score, item.checkout));
    return map;
  }, []);
  const [drawState, setDrawState] = useState(null); // { mode, entries, rollResults, winnerCandidate }
  const drawStartedRef = useRef(false);
  const [drawInputs, setDrawInputs] = useState({});
  const phase = useMemo(() => {
    if (matchEnded) return 'conclusa';
    if (matchStarted) return 'in_corso';
    if (!settingsConfirmed) return 'creata';
    if ((players?.length || 0) < maxPlayers) return 'postata_in_attesa';
    if (!startWinner) return 'sorteggio';
    return 'postata_avviabile';
  }, [matchEnded, matchStarted, settingsConfirmed, players, maxPlayers, startWinner]);
  const effectiveNickname = useMemo(() => {
    if (playMode === 'local') {
      return (nickname || player1NameParam || user?.nickname || '').trim();
    }
    return user?.nickname || nickname;
  }, [playMode, nickname, player1NameParam, user?.nickname]);

  const inferredInitialRole = (() => {
    if (creatorParam && effectiveNickname && creatorParam === effectiveNickname) return 'player1';
    if (roleParam) return roleParam;
    return 'spettatore';
  })();
  const [currentRole, setCurrentRole] = useState(inferredInitialRole);
  const isLocal = playMode === 'local';
  const ensureSocketAuth = () => {
    if (isLocal) {
      if (socket.disconnected) socket.connect();
      return false;
    }
    const token = getToken();
    // Non sostituire socket.auth con un token fisso: le riconnessioni automatiche userebbero quello scaduto
    const needsRefresh = socket.authToken !== token;
    if (needsRefresh && socket.connected) socket.disconnect();
    if (socket.disconnected) socket.connect();
    return needsRefresh;
  };

  useEffect(() => {
    if (isLocal || isTokenValid()) return;
    // Token scaduto: rinnova col cookie prima di arrendersi; la riconnessione fa il join (onConnect)
    refreshAccessToken().then((fresh) => {
      if (!fresh) navigate('/', { replace: true });
      else ensureSocketAuth();
    });
  }, [isLocal, navigate]);

  useEffect(() => {
    const onAuthError = ({ error }) => {
      setScoreError(error || 'Autenticazione richiesta.');
      if (!isLocal) {
        navigate('/', { replace: true });
      }
    };
    socket.on('auth-error', onAuthError);
    return () => socket.off('auth-error', onAuthError);
  }, [isLocal, navigate]);

  // Allinea il ruolo locale con le assegnazioni note dal server
  useEffect(() => {
    if (!effectiveNickname) return;
    if (playerRoles.player1 === effectiveNickname && currentRole !== 'player1') {
      setCurrentRole('player1');
    } else if (playerRoles.player2 === effectiveNickname && currentRole !== 'player2') {
      setCurrentRole('player2');
    }
  }, [playerRoles, effectiveNickname]);

  useEffect(() => {
    if (isLocal && currentRole !== 'player1') {
      setCurrentRole('player1');
    }
  }, [isLocal, currentRole]);

  // Inizializza impostazioni da query string (creazione)
  useEffect(() => {
    console.log('[SingleMatchRoomLocal] Init:', {
      player1NameParam,
      player2NameParam,
      nickname,
      'user.nickname': user?.nickname
    });
    
    if (gameTypeParam) setGameType(gameTypeParam);
    if (bestOfParam) setBestOf(Number(bestOfParam));
    if (maxPlayersParam) setMaxPlayers(Number(maxPlayersParam));
    if (finishRuleParam) setFinishRule(finishRuleParam);
    if (inRuleParam) {
      setInRule(inRuleParam);
      inRuleTouchedRef.current = true;
    }
    if (startRuleParam) setStartRule(startRuleParam);
    if (settingsConfirmedParam === 'true') setSettingsConfirmed(true);
    
    // Carica nomi dei giocatori - NON filtrare con .filter(Boolean) perché elimina 'Guest'!
    const p1 = (player1NameParam || nickname || user?.nickname || 'Guest1').trim();
    const p2 = ((player2NameParam && player2NameParam.trim()) || 'Guest2').trim();
    
    console.log('[SingleMatchRoomLocal] Players loaded:', { p1, p2 });
    
    // Sempre aggiungi entrambi i giocatori per match locale
    const nextPlayers = [p1, p2];
    setPlayers(nextPlayers);
    setPlayerRoles({ player1: p1, player2: p2 });
    setMaxPlayers(2);
    setCurrentRole('player1');
    
    if (gameTypeParam || bestOfParam || maxPlayersParam || settingsConfirmedParam || startRuleParam || inRuleParam) {
      setSettingsLoaded(true);
    }
    // eslint-disable-next-line
  }, []);

  useEffect(() => {
    if (inRuleTouchedRef.current) return;
    setInRule(getDefaultInRule(gameType));
  }, [gameType]);

  // Sincronizzazione impostazioni
  useEffect(() => {
    if (currentRole === 'player1' && settingsLoaded) {
      socket.emit('match-settings', {
        room: roomName,
        settings: { gameType, bestOf, finishRule, inRule, startRule, startWinner, settingsConfirmed, maxPlayers, players, layoutStyle, playMode, playerRoles }
      });
    }
    // eslint-disable-next-line
  }, [gameType, bestOf, finishRule, inRule, startRule, startWinner, settingsConfirmed, currentRole, layoutStyle, playMode, playerRoles]);

  useEffect(() => {
    socket.on('match-settings', ({ settings }) => {
      setGameType(settings.gameType);
      setBestOf(settings.bestOf);
      if (settings.finishRule) setFinishRule(settings.finishRule);
      if (settings.inRule) {
        setInRule(settings.inRule);
        inRuleTouchedRef.current = true;
      }
      if (settings.startRule) setStartRule(settings.startRule);
      if (settings.startWinner) setStartWinner(settings.startWinner);
      setSettingsConfirmed(settings.settingsConfirmed);
      setMaxPlayers(settings.maxPlayers || 2);
      const incoming = settings.players || [];
      if (settings.playMode === 'local' && Array.isArray(incoming) && incoming.length > 0) {
        setPlayers(incoming);
        if (settings.playerRoles) setPlayerRoles(settings.playerRoles);
      } else {
        setPlayers(prev => {
          const merged = new Set([...(prev || []), ...(incoming || [])]);
          return Array.from(merged);
        });
      }
      if (settings.playerRoles && settings.playMode !== 'local') {
        setPlayerRoles(settings.playerRoles);
      }
      setSettingsLoaded(true);
    });
    return () => socket.off('match-settings');
  }, []);

  // WebRTC e signaling
  // Gestione media e dispositivi (riusa le stesse connessioni)
  useEffect(() => {
    if (!effectiveNickname) return;
    if (!isLocal && !isTokenValid(localStorage.getItem('token'))) return;
    if (ensureSocketAuth()) return;
    socket.emit('join', { room: roomName, role: currentRole, nickname: effectiveNickname, playMode });
    socket.emit('request-state', { room: roomName });
    // eslint-disable-next-line
  }, [roomName, currentRole, effectiveNickname, playMode]);

  // Esci dalla room sul server quando si lascia la pagina o si cambia room (socket condiviso)
  useEffect(() => () => { socket.emit('leave-room', { room: roomName }); }, [roomName]);

  // Re-join e resync su reconnect
  useEffect(() => {
    if (!effectiveNickname) return;
    const onConnect = () => {
      if (!isLocal && !isTokenValid()) return;
      if (ensureSocketAuth()) return;
      socket.emit('join', { room: roomName, role: currentRole, nickname: effectiveNickname, playMode });
      socket.emit('request-state', { room: roomName });
    };
    socket.on('connect', onConnect);
    return () => socket.off('connect', onConnect);
  }, [roomName, currentRole, effectiveNickname, playMode]);

  // Carica log turni dal server per sincronizzare storico e suggerimenti live
  useEffect(() => {
    const fetchLog = async () => {
      try {
        const res = await fetchWithAuth(`${SIGNALING_URL}/single-matches/${roomName}/log`);
        if (res.ok) {
          const data = await res.json();
          if (data?.turns) setTurnHistory(data.turns);
        }
      } catch {
        // ignore
      }
    };
    fetchLog();
  }, [roomName]);

  // Acquisizione dispositivi e media locale
  useEffect(() => {
    if (isLocal) return;
    const loadDevices = async () => {
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        setDevices({
          audio: list.filter(d => d.kind === 'audioinput'),
          video: list.filter(d => d.kind === 'videoinput')
        });
      } catch {
        // ignore
      }
    };
    loadDevices();
  }, [isLocal]);

  // Recupera impostazioni AV utente
  useEffect(() => {
    if (isLocal) return;
    const fetchUserDevices = async () => {
      try {
        const res = await fetchWithAuth(`${import.meta.env.VITE_API_URL}/api/me/devices`);
        if (res?.ok) {
          const data = await res.json();
          if (data) {
            setSelectedMic(data.audioDeviceId || '');
            setSelectedCam(data.videoDeviceId || '');
            setAudioEnabled(data.mutedByDefault === false ? true : false);
            setVideoEnabled(data.videoEnabled !== false);
            setVideoResolution(data.videoResolution || '');
            setVideoFps(data.videoFps || '');
          }
        }
      } catch {
        // ignore
      }
    };
    fetchUserDevices();
  }, [isLocal]);

  const tuneSenderForWan = (sender, kind) => {
    if (!sender || !sender.getParameters || !sender.setParameters) return;
    try {
      const params = sender.getParameters() || {};
      if (!Array.isArray(params.encodings) || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      if (kind === 'video') {
        params.encodings[0].maxBitrate = WAN_VIDEO_MAX_BITRATE;
        params.encodings[0].maxFramerate = WAN_VIDEO_DEFAULT_FPS;
      } else if (kind === 'audio') {
        params.encodings[0].maxBitrate = WAN_AUDIO_MAX_BITRATE;
      } else {
        return;
      }
      Promise.resolve(sender.setParameters(params)).catch(() => {});
    } catch {
      // ignore unsupported sender parameter tuning
    }
  };

  const startLocalMedia = async () => {
    if (isLocal) return;
    const attachLocalStream = (stream) => {
      stream.getAudioTracks().forEach(track => { track.enabled = audioEnabled; });
      stream.getVideoTracks().forEach(track => { track.enabled = videoEnabled; });
      setLocalStream(stream);
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
      setCamFeeds(prev => ({ ...prev, local: { stream, role: currentRole, nickname: effectiveNickname } }));
      setScoreError('');
    };
    const buildConstraints = (usePreferredDevices) => {
      const resolution = {};
      const fpsNum = Number(videoFps);
      if (videoResolution && videoResolution.includes('x')) {
        const [w, h] = videoResolution.split('x').map(Number);
        if (w && h) {
          resolution.width = { ideal: w };
          resolution.height = { ideal: h };
        }
      } else {
        resolution.width = { ideal: WAN_VIDEO_DEFAULT_WIDTH };
        resolution.height = { ideal: WAN_VIDEO_DEFAULT_HEIGHT };
      }
      resolution.frameRate = {
        ideal: (!Number.isNaN(fpsNum) && fpsNum > 0) ? fpsNum : WAN_VIDEO_DEFAULT_FPS,
        max: (!Number.isNaN(fpsNum) && fpsNum > 0) ? fpsNum : WAN_VIDEO_DEFAULT_FPS
      };
      const useSpecific = !!usePreferredDevices;
      const audioConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      };
      if (useSpecific && selectedMic) audioConstraints.deviceId = selectedMic;
      const videoConstraints = { ...resolution };
      if (useSpecific && selectedCam) videoConstraints.deviceId = selectedCam;
      return {
        audio: audioConstraints,
        video: videoConstraints
      };
    };
    try {
      const stream = await navigator.mediaDevices.getUserMedia(buildConstraints(true));
      attachLocalStream(stream);
    } catch (err) {
      const message = String(err?.message || '');
      const name = err?.name || '';
      try {
        if (
          name === 'NotFoundError' ||
          name === 'OverconstrainedError' ||
          /not be found here/i.test(message)
        ) {
          // Device salvato non più disponibile: resetta selezioni e riprova progressivamente.
          setSelectedMic('');
          setSelectedCam('');
          const fallbackStream = await navigator.mediaDevices.getUserMedia(buildConstraints(false));
          attachLocalStream(fallbackStream);
          return;
        }
      } catch (fallbackErr) {
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          attachLocalStream(audioOnly);
          setScoreError('Video non disponibile, avviato solo audio.');
          return;
        } catch {
          try {
            const videoOnly = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
            attachLocalStream(videoOnly);
            setScoreError('Microfono non disponibile, avviato solo video.');
            return;
          } catch {
            setScoreError(`Errore accesso media: ${fallbackErr?.message || fallbackErr?.name || 'Errore sconosciuto'}`);
            return;
          }
        }
      }
      setScoreError(`Errore accesso media: ${err?.message || err?.name || 'Errore sconosciuto'}`);
    }
  };

  useEffect(() => {
    if (isLocal) return;
    const isAssignedPlayer =
      (currentRole === 'player1' || currentRole === 'player2') ||
      (effectiveNickname && players.includes(effectiveNickname));
    if (isAssignedPlayer && !localStream) {
      startLocalMedia();
    }
    // eslint-disable-next-line
  }, [currentRole, isLocal, effectiveNickname, players, localStream]);

  // Applica abilitazioni e sostituisce le tracce sui peer quando cambia lo stream o i flag AV
  useEffect(() => {
    if (isLocal) return;
    if (!localStream) return;
    localStream.getAudioTracks().forEach(t => { t.enabled = audioEnabled; });
    localStream.getVideoTracks().forEach(t => { t.enabled = videoEnabled; });
    Object.values(peerConnectionsRef.current).forEach(pc => {
      if (isPeerClosed(pc)) return;
      const audioTrack = localStream.getAudioTracks?.()[0] || null;
      const videoTrack = localStream.getVideoTracks?.()[0] || null;
      const senders = pc.getSenders ? pc.getSenders() : [];
      let hasAudioSender = false;
      let hasVideoSender = false;
      let needsOffer = false;
      senders.forEach(sender => {
        const kind = sender?.track?.kind;
        if (kind === 'audio') {
          hasAudioSender = true;
          tuneSenderForWan(sender, 'audio');
          if (audioTrack && sender.replaceTrack) {
            try { sender.replaceTrack(audioTrack); } catch { /* ignore */ }
          }
        } else if (kind === 'video') {
          hasVideoSender = true;
          tuneSenderForWan(sender, 'video');
          if (videoTrack && sender.replaceTrack) {
            try { sender.replaceTrack(videoTrack); } catch { /* ignore */ }
          }
        }
      });
      if (!hasAudioSender && audioTrack && pc.addTrack) {
        try {
          const sender = pc.addTrack(audioTrack, localStream);
          tuneSenderForWan(sender, 'audio');
          needsOffer = true;
        } catch { /* ignore */ }
      }
      if (!hasVideoSender && videoTrack && pc.addTrack) {
        try {
          const sender = pc.addTrack(videoTrack, localStream);
          tuneSenderForWan(sender, 'video');
          needsOffer = true;
        } catch { /* ignore */ }
      }
      if (needsOffer && pc.signalingState === 'stable' && pc._peerId && !pc._makingOffer) {
        pc._makingOffer = true;
        pc.createOffer()
          .then(offer => pc.setLocalDescription(offer))
          .then(() => {
            socket.emit('signal', { room: roomName, data: { to: pc._peerId, sdp: pc.localDescription, nickname: effectiveNickname } });
          })
          .catch(err => console.warn('Errore createOffer', err?.message))
          .finally(() => {
            pc._makingOffer = false;
          });
      }
    });
  }, [localStream, audioEnabled, videoEnabled, isLocal, roomName, effectiveNickname]);

  // Aggiorna video principale al cambio turno/stream, privilegiando player1/player2
  useEffect(() => {
    if (isLocal) return;
    const currentNick = players[currentTurn];
    const order = [];
    if (playerRoles.player1) order.push(playerRoles.player1);
    if (playerRoles.player2 && playerRoles.player2 !== playerRoles.player1) order.push(playerRoles.player2);
    const videoFor = (nick) => {
      if (!nick) return null;
      if (nick === effectiveNickname) return localStream;
      const remote = Object.values(remoteStreams || {}).find(s => s.nickname === nick);
      return remote?.stream || null;
    };
    let chosen = videoFor(currentNick);
    if (!chosen) {
      for (const nick of order) {
        chosen = videoFor(nick);
        if (chosen) break;
      }
    }
    if (!chosen) {
      const firstRemote = Object.values(remoteStreams || {})[0]?.stream;
      chosen = firstRemote || localStream || null;
    }
    const prevMain = lastMainStreamRef.current;
    if (!chosen && prevMain) {
      chosen = prevMain;
    }
    if (chosen !== prevMain) {
      lastMainStreamRef.current = chosen || null;
      if (mainVideoRef.current && mainVideoRef.current.srcObject !== chosen) {
        mainVideoRef.current.srcObject = chosen || null;
      }
    }
    // overlay: l'altro player (player2 se il main è player1 e viceversa)
    // overlay: scegli l'altro player dei ruoli, altrimenti il primo diverso dal current
    const otherNick = order.find(n => n && n !== currentNick) || players.find(n => n && n !== currentNick);
    const otherStream = videoFor(otherNick) || null;
    if (otherStream !== lastOverlayStreamRef.current || otherNick !== lastOverlayNickRef.current) {
      lastOverlayStreamRef.current = otherStream || null;
      lastOverlayNickRef.current = otherNick || '';
      setOverlayStream(otherStream || null);
      setOverlayNick(otherNick || '');
      if (overlayVideoRef.current && overlayVideoRef.current.srcObject !== otherStream) {
        overlayVideoRef.current.srcObject = otherStream;
      }
    }
  }, [currentTurn, remoteStreams, localStream, players, playerRoles, effectiveNickname, isLocal]);

  // Socket listeners (una sola volta)
  useEffect(() => {
    const handlePeerJoined = ({ role, nickname }) => {
      if (role === 'player1' || role === 'player2') {
        setPlayers(prev => (prev.includes(nickname) ? prev : [...prev, nickname]));
      }
    };

    socket.on('peer-joined', handlePeerJoined);

    return () => {
      socket.off('peer-joined', handlePeerJoined);
    };
    // eslint-disable-next-line
  }, []);

  // Avvia automaticamente sorteggio quando si entra nella fase sorteggio (solo creatore)
  useEffect(() => {
    if (phase === 'sorteggio' && currentRole === 'player1' && !drawState && !drawStartedRef.current) {
      drawStartedRef.current = true;
      socket.emit('start-draw', { room: roomName, mode: startRule });
    }
  }, [phase, currentRole, drawState, roomName, startRule]);

  useEffect(() => {
    socket.on('players-updated', ({ players, playerRoles }) => {
      if (players) setPlayers(players);
      if (playerRoles) setPlayerRoles(playerRoles);
    });
    return () => socket.off('players-updated');
  }, []);

  // WebRTC signaling
  useEffect(() => {
    if (isLocal) return;
    const peers = peerConnectionsRef.current;
    const shouldOffer = (peerId) => {
      const localId = socket.id || '';
      if (!localId || !peerId) return true;
      return localId.localeCompare(peerId) > 0;
    };
    const getRemoteUfrag = (pc) => {
      const sdp = pc?.remoteDescription?.sdp || '';
      const match = sdp.match(/a=ice-ufrag:([^\r\n]+)/);
      return match ? match[1] : null;
    };

    const createPeerConnection = (peerId) => {
      const pc = new RTCPeerConnection({
        iceServers: STUN_SERVERS,
        iceTransportPolicy: ICE_POLICY
      });
      pc._peerId = peerId; // keep peer id for late renegotiation
      pc._makingOffer = false;
      pc._ignoreOffer = false;
      peers[peerId] = pc;
      pendingCandidatesRef.current[peerId] = pendingCandidatesRef.current[peerId] || [];
      const stream = localStreamRef.current;
      if (stream) {
        stream.getTracks().forEach(track => {
          try {
            const sender = pc.addTrack(track, stream);
            tuneSenderForWan(sender, track.kind);
          } catch { /* ignore */ }
        });
      }
      pc.ontrack = (event) => {
        setRemoteStreams(prev => ({
          ...prev,
          [peerId]: { stream: event.streams[0], nickname: peerNicknamesRef.current[peerId] }
        }));
        setCamFeeds(prev => ({
          ...prev,
          remotes: { ...(prev.remotes || {}), [peerId]: { stream: event.streams[0], nickname: peerNicknamesRef.current[peerId], role: null } }
        }));
      };
      pc.onicecandidate = (event) => {
        if (event.candidate && !isPeerClosed(pc)) {
          socket.emit('signal', { room: roomName, data: { to: peerId, candidate: event.candidate, nickname: effectiveNickname } });
        }
      };
      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'failed') {
          try { pc.restartIce(); } catch { /* ignore */ }
        }
      };
      return pc;
    };

    const handlePeerJoinedAV = async ({ id: peerId, nickname: nick }) => {
      if (peerId === socket.id) return;
      if (nick) peerNicknamesRef.current[peerId] = nick;
      const existingPc = peers[peerId];
      if (existingPc && !isPeerClosed(existingPc)) return;
      if (existingPc && isPeerClosed(existingPc)) {
        try { existingPc.close(); } catch { /* ignore */ }
        delete peers[peerId];
      }
      const pc = createPeerConnection(peerId);
      if (!shouldOffer(peerId)) return;
      try {
        pc._makingOffer = true;
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('signal', { room: roomName, data: { to: peerId, sdp: pc.localDescription, nickname: effectiveNickname } });
      } catch (err) {
        console.warn('Errore createOffer', err?.message);
      } finally {
        pc._makingOffer = false;
      }
    };

    const handleSignal = async ({ from, data }) => {
      if (from === socket.id) return;
      if (data?.to && data.to !== socket.id) return;
      if (data?.nickname) peerNicknamesRef.current[from] = data.nickname;
      if (data?.role) {
        setCamFeeds(prev => ({
          ...prev,
          remotes: {
            ...(prev.remotes || {}),
            [from]: { ...(prev.remotes?.[from] || {}), role: data.role }
          }
        }));
      }
      let pc = peers[from];
      if (!pc || isPeerClosed(pc)) {
        if (pc && isPeerClosed(pc)) {
          try { pc.close(); } catch { /* ignore */ }
        }
        pc = createPeerConnection(from);
      }
      if (data?.sdp) {
        try {
          const isOffer = data.sdp.type === 'offer';
          if (data.sdp.type === 'answer' && pc.signalingState !== 'have-local-offer') {
            return;
          }
          const isPolite = !shouldOffer(from);
          const offerCollision = isOffer && (pc._makingOffer || pc.signalingState !== 'stable');
          pc._ignoreOffer = !isPolite && offerCollision;
          if (pc._ignoreOffer) return;
          if (offerCollision) {
            try { await pc.setLocalDescription({ type: 'rollback' }); } catch { /* ignore */ }
          }
          await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
          const queued = pendingCandidatesRef.current[from] || [];
          if (queued.length > 0) {
            const remoteUfrag = getRemoteUfrag(pc);
            for (const cand of queued) {
              const candUfrag = cand?.usernameFragment || null;
              if (remoteUfrag && candUfrag && candUfrag !== remoteUfrag) continue;
              try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch { /* ignore */ }
            }
            pendingCandidatesRef.current[from] = [];
          }
          if (isOffer) {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            socket.emit('signal', { room: roomName, data: { to: from, sdp: pc.localDescription, nickname: effectiveNickname } });
          }
        } catch (err) {
          console.warn('Errore setRemoteDescription/add answer', err?.message);
        }
      }
      if (data?.candidate) {
        try {
          if (pc._ignoreOffer) return;
          if (!pc.remoteDescription) {
            pendingCandidatesRef.current[from] = [...(pendingCandidatesRef.current[from] || []), data.candidate];
            return;
          }
          const remoteUfrag = getRemoteUfrag(pc);
          const candUfrag = data.candidate?.usernameFragment || null;
          if (remoteUfrag && candUfrag && candUfrag !== remoteUfrag) {
            return;
          }
          await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
        } catch (err) {
          console.warn('Errore addIceCandidate', err?.message);
        }
      }
      setRemoteStreams(prev => ({
        ...prev,
        [from]: { ...(prev[from] || {}), nickname: peerNicknamesRef.current[from] }
      }));
    };

    const handlePeerLeft = ({ id: peerId }) => {
      if (peers[peerId]) {
        peers[peerId].close();
        delete peers[peerId];
      }
      setRemoteStreams(prev => {
        const copy = { ...prev };
        delete copy[peerId];
        return copy;
      });
      setCamFeeds(prev => {
        const remotes = { ...(prev.remotes || {}) };
        delete remotes[peerId];
        return { ...prev, remotes };
      });
      delete peerNicknamesRef.current[peerId];
      delete pendingCandidatesRef.current[peerId];
    };

    socket.on('peer-joined', handlePeerJoinedAV);
    socket.on('signal', handleSignal);
    socket.on('peer-left', handlePeerLeft);

    return () => {
      socket.off('peer-joined', handlePeerJoinedAV);
      socket.off('signal', handleSignal);
      socket.off('peer-left', handlePeerLeft);
      Object.values(peers).forEach(pc => pc.close());
    };
    // eslint-disable-next-line
  }, [roomName, isLocal, effectiveNickname]);

  useEffect(() => {
    if (currentRole === 'player1' && effectiveNickname && !players.includes(effectiveNickname)) {
      setPlayers(prev => [...prev, effectiveNickname]);
    }
    if ((!currentRole || currentRole === 'spettatore') && creatorParam && effectiveNickname === creatorParam) {
      setCurrentRole('player1');
    } else if ((!currentRole || currentRole === 'spettatore') && effectiveNickname) {
      if (players[0] === effectiveNickname) setCurrentRole('player1');
      else if (players[1] === effectiveNickname) setCurrentRole('player2');
    }
    // eslint-disable-next-line
  }, [currentRole, effectiveNickname, players]);

  // --- Match start/scoreboard ---
  useEffect(() => {
    socket.on('match-started', ({ scores, currentTurn: incomingTurn, legs: incomingLegs, startRule: sr, startWinner: sw, resume }) => {
      setMatchStarted(true);
      setMatchEnded(false);
      setWinner('');
      setScores(scores);
      setTurnBuffer(null);
      turnAccumRef.current = {};
      if (!resume) {
        setTurnHistory([]);
      }
      setLegs(incomingLegs || {});
      if (sr) setStartRule(sr);
      if (sw) setStartWinner(sw);
      setStartScore({});
      setLegWinner('');
      setLegMessage('');
      setCurrentTurn(typeof incomingTurn === 'number' ? incomingTurn : 0);
      setScoreError('');
    });
    socket.on('score-update', ({ room, player, score }) => {
      if (isOtherRoom(room)) return;
      setScores(prev => ({ ...prev, [player]: score }));
    });
    socket.on('throw-undo', ({ player, score }) => {
      if (player && typeof score === 'number') {
        setScores(prev => ({ ...prev, [player]: score }));
      }
    });
    socket.on('turn-complete', (turn) => {
      if (!turn?.player) return;
      setTurnHistory(h => [...h, turn]);
    });
    socket.on('leg-won', ({ room, winner: legWinner, legs: updatedLegs, scores: resetScores, currentTurn: t }) => {
      if (isOtherRoom(room)) return;
      setLegs(updatedLegs || {});
      setScores(resetScores || {});
      turnAccumRef.current = {};
      setCurrentTurn(typeof t === 'number' ? t : 0);
      setLegWinner(legWinner || '');
      setLegMessage(`Leg vinto da ${legWinner}`);
    });
    socket.on('match-ended', ({ room, winner }) => {
      if (isOtherRoom(room)) return;
      setMatchEnded(true);
      setWinner(winner);
      setLegMessage('');
      setLegWinner('');
    });
    return () => {
      socket.off('match-started');
      socket.off('score-update');
      socket.off('throw-undo');
      socket.off('turn-complete');
      socket.off('leg-won');
      socket.off('match-ended');
    };
  }, []);

  useEffect(() => {
    const handleTurnChange = ({ room, currentTurn }) => {
      if (isOtherRoom(room)) return;
      const prevIdx = currentTurnRef.current;
      const prevPlayer = players[prevIdx];
      if (prevPlayer) {
        const accum = turnAccumRef.current[prevPlayer] || 0;
        setLastScores(prev => ({ ...prev, [prevPlayer]: accum || prev[prevPlayer] || 0 }));
        turnAccumRef.current[prevPlayer] = 0;
        setLastThrows(prev => ({ ...prev, [prevPlayer]: [] }));
      }
      const next = typeof currentTurn === 'number' ? currentTurn : 0;
      currentTurnRef.current = next;
      setCurrentTurn(next);
    };
    const handleScoreRejected = ({ message }) => {
      if (message) setScoreError(message);
      if (roomName) socket.emit('request-state', { room: roomName });
    };
    const handleTurnUndo = ({ currentTurn: t, scores: s, turns }) => {
      if (s) setScores(s);
      if (Array.isArray(turns)) setTurnHistory(turns);
      if (typeof t === 'number') {
        currentTurnRef.current = t;
        setCurrentTurn(t);
      }
      setScoreError('');
    };
    const handleUndoRejected = ({ message }) => {
      if (message) setScoreError(message);
    };
    socket.on('turn-change', handleTurnChange);
    socket.on('score-rejected', handleScoreRejected);
    socket.on('turn-undo', handleTurnUndo);
    socket.on('undo-rejected', handleUndoRejected);
    socket.on('draw-state', (state) => {
      setDrawState(state);
    });
    socket.on('match-closed', () => {
      setScoreError('Match chiuso dall\'organizzatore');
      setMatchEnded(true);
      setWinner('');
      navigate('/dashboard');
    });
    const applyPlayerRoles = (roles = {}, p = players) => {
      setPlayerRoles(roles);
      const ordered = [];
      if (roles.player1) ordered.push(roles.player1);
      if (roles.player2 && roles.player2 !== roles.player1) ordered.push(roles.player2);
      const rest = (p || []).filter(n => !ordered.includes(n));
      setPlayers(Array.from(new Set([...ordered, ...rest])));
    };

    socket.on('state-full', (payload) => {
      if (payload?.scores) setScores(payload.scores);
      if (payload?.playerRoles) applyPlayerRoles(payload.playerRoles, payload.players || []);
      else if (payload?.players) setPlayers(payload.players);
      if (Object.prototype.hasOwnProperty.call(payload || {}, 'turnBuffer')) {
        setTurnBuffer(payload.turnBuffer || null);
      }
      if (typeof payload?.currentTurn === 'number') {
        setCurrentTurn(payload.currentTurn);
        currentTurnRef.current = payload.currentTurn;
        setTurnIdx(payload.currentTurn);
      }
      if (payload?.legs) setLegs(payload.legs);
      if (payload?.settings?.finishRule) setFinishRule(payload.settings.finishRule);
      if (payload?.settings?.inRule) {
        setInRule(payload.settings.inRule);
        inRuleTouchedRef.current = true;
      }
      if (payload?.settings?.gameType) setGameType(payload.settings.gameType);
      if (payload?.settings?.bestOf) setBestOf(payload.settings.bestOf);
    });
    socket.on('state', ({ settings, matchStarted: started, matchEnded: ended, winner: w, scores: s, legs: l, currentTurn: t, players: p, playerRoles: roles, maxPlayers: m, startRule: sr, startWinner: sw, drawState: ds, turnBuffer: tb }) => {
      if (settings?.gameType) setGameType(settings.gameType);
      if (settings?.bestOf) setBestOf(Number(settings.bestOf));
      if (settings?.finishRule) setFinishRule(settings.finishRule);
      if (settings?.inRule) {
        setInRule(settings.inRule);
        inRuleTouchedRef.current = true;
      }
      if (settings?.startRule || sr) setStartRule(settings?.startRule || sr);
      if (settings?.startWinner || sw) setStartWinner(settings?.startWinner || sw);
      if (typeof settings?.settingsConfirmed !== 'undefined') setSettingsConfirmed(settings.settingsConfirmed);
      if (m) setMaxPlayers(m);
      if (roles) applyPlayerRoles(roles, p || []);
      else if (p) setPlayers(p);
      if (ds) setDrawState(ds);
      setTurnBuffer(tb || null);
      if (started) {
        setMatchStarted(true);
        setScores(s || {});
        setLegs(l || {});
        setCurrentTurn(typeof t === 'number' ? t : 0);
      }
      if (ended) {
        setMatchEnded(true);
        setWinner(w || '');
      } else {
        setMatchEnded(false);
        setWinner('');
      }
      setSettingsLoaded(true);
    });
    if (roomName) {
      if (stateRequestedRef.current.room !== roomName) {
        stateRequestedRef.current = { room: roomName, requested: false };
      }
      if (!stateRequestedRef.current.requested) {
        stateRequestedRef.current.requested = true;
        socket.emit('request-state', { room: roomName });
      }
    }
    return () => {
      socket.off('turn-change', handleTurnChange);
      socket.off('score-rejected', handleScoreRejected);
      socket.off('turn-undo', handleTurnUndo);
      socket.off('undo-rejected', handleUndoRejected);
      socket.off('draw-state');
      socket.off('match-closed');
      socket.off('state-full');
      socket.off('state');
    };
  }, [players, roomName, navigate]);

  const handleStartMatch = () => {
    // Se sorteggio fatto, usa il vincitore del draw
    if (!startWinner && drawState?.winnerCandidate) {
      setStartWinner(drawState.winnerCandidate);
      socket.emit('match-settings', {
        room: roomName,
        settings: { gameType, bestOf, finishRule, inRule, startRule, startWinner: drawState.winnerCandidate, settingsConfirmed, maxPlayers, players, playMode, playerRoles }
      });
    }
    if (startRule !== 'random' && !startWinner && players.length > 0) {
      setScoreError('Determina chi inizia (bull-off / high dart) prima di partire.');
      return;
    }
    if (startRule === 'random' && !startWinner && players.length > 0) {
      const randomPlayer = players[Math.floor(Math.random() * players.length)];
      setStartWinner(randomPlayer);
      socket.emit('match-settings', {
        room: roomName,
        settings: { gameType, bestOf, finishRule, inRule, startRule, startWinner: randomPlayer, settingsConfirmed, maxPlayers, players, playMode, playerRoles }
      });
    }
    setCurrentTurn(0);
    socket.emit('start-match', { room: roomName });
  };

  const handleConfirmSettings = () => {
    setSettingsLoaded(true);
    setSettingsConfirmed(true);
    socket.emit('match-settings', {
      room: roomName,
      settings: { gameType, bestOf, finishRule, inRule, settingsConfirmed: true, maxPlayers, players, playMode, playerRoles }
    });
  };

  const handleRemovePlayer = async (nicknameToRemove) => {
    try {
      const res = await fetchWithAuth(`${SIGNALING_URL}/single-matches/${encodeURIComponent(roomName)}/remove-player`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: nicknameToRemove })
      });
      if (!res?.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Errore durante la rimozione del giocatore.');
      }
    } catch (err) {
      setScoreError(err.message || 'Errore durante la rimozione del giocatore.');
    }
  };

  // --- Render ---
  const displayTitle = titleParam || (nickname ? `Match di ${nickname}` : 'Match');
  const currentPlayer = players[currentTurn] || '';
  const currentRemaining = currentPlayer ? scores[currentPlayer] : null;
  const startScoreValue = useMemo(() => {
    const n = Number(gameType);
    return Number.isFinite(n) && n > 0 ? n : 501;
  }, [gameType]);
  const checkoutSuggestion = useMemo(() => {
    if (!currentRemaining || currentRemaining > 170) return null;
    const seq = checkoutMap.get(currentRemaining);
    if (!seq) return null;
    return Array.isArray(seq) ? seq.join(' - ') : String(seq);
  }, [currentRemaining, checkoutMap]);

  const renderVideoPanel = (theme = 'light') => {
    if (isLocal) {
      return (
        <div className="bg-white rounded shadow p-4">
          <h3 className="font-semibold mb-2">Modalità locale</h3>
          <div className="text-sm text-gray-600">
            Video disattivato. Segna i punti per entrambi i giocatori nella stessa schermata.
          </div>
        </div>
      );
    }
    const isDark = theme === 'dark';
    const wrapCls = isDark
      ? 'bg-slate-900 rounded-xl shadow-xl border border-amber-500/60 p-3'
      : 'bg-white rounded shadow p-4';
    const borderCls = isDark ? 'border-amber-500' : 'border-gray-800';
    const badgeCls = isDark ? 'bg-black/70 text-amber-100' : 'bg-black/70 text-white';
    const toggleClass = (isOn) => {
      if (isDark) {
        return isOn
          ? 'bg-emerald-400/90 text-slate-900 border-emerald-300'
          : 'bg-slate-800 text-slate-200 border-slate-700';
      }
      return isOn
        ? 'bg-emerald-600 text-white border-emerald-700'
        : 'bg-gray-200 text-gray-700 border-gray-300';
    };
    return (
      <div className={wrapCls}>
        <div className="flex items-center justify-between mb-2">
          <h3 className="font-semibold">Inquadratura turno</h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAudioEnabled(prev => {
                const next = !prev;
                if (next && !localStream && !isLocal) startLocalMedia();
                return next;
              })}
              className={`text-[11px] px-2 py-1 rounded border ${toggleClass(audioEnabled)}`}
              aria-pressed={audioEnabled}
            >
              {audioEnabled ? 'Microfono ON' : 'Microfono OFF'}
            </button>
            <button
              type="button"
              onClick={() => setAudioOutputEnabled(prev => !prev)}
              className={`text-[11px] px-2 py-1 rounded border ${toggleClass(audioOutputEnabled)}`}
              aria-pressed={audioOutputEnabled}
            >
              {audioOutputEnabled ? 'Audio ON' : 'Audio OFF'}
            </button>
          </div>
        </div>
        <div className={`relative rounded-lg overflow-hidden border-4 ${borderCls} shadow-lg bg-black`} style={{ aspectRatio: '4 / 3' }}>
          <video
            ref={attachMainVideo}
            autoPlay
            playsInline
            muted={!audioOutputEnabled || players[currentTurn] === effectiveNickname}
            className="w-full h-full object-contain"
          />
          <div className={`${badgeCls} absolute bottom-0 left-0 right-0 px-3 py-2 text-sm flex items-center justify-between`}>
            <span>Turno di</span>
            <span className="font-semibold">{players[currentTurn] || '—'}</span>
          </div>
          {matchStarted && checkoutSuggestion && (
            <div className="absolute top-3 left-3 bg-emerald-900/80 border border-emerald-600 text-emerald-100 px-3 py-2 rounded shadow-lg text-sm space-y-0.5">
              <div className="text-xs uppercase tracking-wide text-emerald-200">Checkout suggerito</div>
              <div className="font-semibold">{currentRemaining}: {checkoutSuggestion}</div>
            </div>
          )}
          {matchStarted && overlayNick && (
            <div className="absolute bottom-3 right-3 w-32 rounded overflow-hidden ring-2 ring-white/70 shadow-lg bg-black" style={{ aspectRatio: '4 / 3' }}>
              {overlayStream ? (
                <video
                  ref={attachOverlayVideo}
                  autoPlay
                  playsInline
                  muted={!audioOutputEnabled || overlayNick === effectiveNickname}
                  className="w-full h-full object-contain bg-black"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-white text-[10px]">Video non disponibile</div>
              )}
              <div className={`${badgeCls} absolute bottom-0 left-0 right-0 text-[10px] px-1 py-0.5`}>
                {overlayNick || '—'}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  // --- Sorteggio helpers ---
  const computeDrawWinner = (entriesObj) => {
    const entries = entriesObj || drawState?.entries || {};
    let best = null;
    let bestScore = -Infinity;
    Object.entries(entries).forEach(([nick, val]) => {
      const num = Number(val);
      if (!Number.isNaN(num) && num > bestScore) {
        bestScore = num;
        best = nick;
      } else if (num === bestScore) {
        best = null; // parità
      }
    });
    return best;
  };

  const handleDiceRoll = () => {
    const entries = {};
    const rollResults = {};
    players.forEach(nick => {
      const d1 = Math.ceil(Math.random() * 6);
      const d2 = Math.ceil(Math.random() * 6);
      rollResults[nick] = [d1, d2];
      entries[nick] = d1 + d2;
    });
    const winnerCandidate = computeDrawWinner(entries);
    socket.emit('draw-entry', { room: roomName, entries, rollResults, winnerCandidate });
  };

  const handleDrawInputChange = (nick, value) => {
    setDrawInputs(prev => ({ ...prev, [nick]: value }));
    socket.emit('draw-entry', { room: roomName, entries: { [nick]: value } });
  };

  const confirmDraw = () => {
    const candidate = drawState?.winnerCandidate || computeDrawWinner();
    if (!candidate) {
      setScoreError('Serve un vincitore per iniziare.');
      return;
    }
    socket.emit('draw-set-winner', { room: roomName, winner: candidate });
    socket.emit('confirm-draw', { room: roomName });
    setStartWinner(candidate);
  };

  const triggerDiceRoll = () => {
    if (!players || players.length < 2) return;
    const a = Math.floor(Math.random() * 6) + 1;
    const b = Math.floor(Math.random() * 6) + 1;
    const entries = {
      [players[0]]: a,
      [players[1]]: b
    };
    const rollResults = {
      [players[0]]: [a],
      [players[1]]: [b]
    };
    const winnerCandidate = a === b ? null : a > b ? players[0] : players[1];
    socket.emit('draw-entry', { room: roomName, entries, rollResults, winnerCandidate });
    if (winnerCandidate) {
      socket.emit('draw-set-winner', { room: roomName, winner: winnerCandidate });
    }
  };

  const handleMatchEndContinue = () => {
    navigate('/dashboard', { replace: true });
  };

  const assetBase = (import.meta.env.BASE_URL || '/').replace(/\/$/, '');
  const victoryImg = `${assetBase}/vittoria.png`;
  const defeatImg = `${assetBase}/sconfitta.png`;

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-gray-100 py-6">
      <h2 className="text-xl font-bold mb-1">{displayTitle} ({currentRole})</h2>
      <div className="text-xs text-gray-600 mb-3">Codice stanza: {roomName}</div>
      {matchStarted && (
        <div className="mb-2 text-sm text-gray-700">
          Turno attuale: <span className="font-semibold">{players[currentTurn] || '-'}</span>
        </div>
      )}
      {phase === 'sorteggio' && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4">
          <div className="bg-white rounded-lg shadow-2xl p-5 max-w-2xl w-full relative">
            <h3 className="text-xl font-bold mb-2">Sorteggio: chi inizia?</h3>
            <p className="text-sm text-gray-600 mb-3">Modalità: {startRule || 'random'}</p>
            {startRule === 'random' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between border rounded p-3">
                  <div className="text-sm text-gray-700 space-y-1">
                    <div>{players[0]}: {drawState?.entries?.[players[0]] ?? '—'}</div>
                    <div>{players[1]}: {drawState?.entries?.[players[1]] ?? '—'}</div>
                    <div className="text-xs text-gray-500">I valori sono estratti casualmente (dadi virtuali)</div>
                  </div>
                  <button
                    onClick={triggerDiceRoll}
                    className="bg-indigo-600 text-white px-4 py-2 rounded shadow"
                    disabled={currentRole !== 'player1'}
                  >
                    Lancia i dadi
                  </button>
                </div>
                <div className="text-sm text-gray-700">
                  Proposta: {drawState?.winnerCandidate || computeDrawWinner() || '—'}
                </div>
              </div>
            )}
            {(startRule === 'bull-off' || startRule === 'high-dart') && (
              <div className="space-y-3">
                <p className="text-sm text-gray-600">Inserisci il punteggio/tentativo per ciascun giocatore.</p>
                <div className="grid grid-cols-2 gap-3">
                  {players.map(p => (
                    <div key={p} className="border rounded p-2 text-sm">
                      <div className="font-semibold mb-1">{p}</div>
                      <input
                        type="number"
                        className="w-full border rounded px-2 py-1"
                        value={drawInputs[p] ?? drawState?.entries?.[p] ?? ''}
                        onChange={e => handleDrawInputChange(p, e.target.value)}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="mt-4 flex items-center justify-between">
              <div className="text-sm text-gray-700">
                Proposta: <span className="font-semibold">{drawState?.winnerCandidate || computeDrawWinner() || '—'}</span>
              </div>
              {currentRole === 'player1' && (
                <button
                  onClick={confirmDraw}
                  className="bg-green-600 text-white px-4 py-2 rounded shadow"
                >
                  Conferma chi inizia
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {matchStarted && (
        <div className="w-full max-w-6xl space-y-3 mb-4">
          <div className="flex justify-end">
            <label htmlFor="singlematchroomlocal-f1" className="text-sm text-gray-700 mr-2">Layout scoreboard:</label>
            <select id="singlematchroomlocal-f1"
              value={layoutStyle}
              onChange={e => setLayoutStyle(e.target.value)}
              className="border rounded px-2 py-1 text-sm"
            >
              <option value="local">Locale (classico)</option>
              <option value="lite">Lite Scoring (veloce)</option>
            </select>
          </div>
          <LayoutBeta00
            roomName={roomName}
            players={players}
            scores={scores}
            socket={socket}
            currentRole={currentRole}
            nickname={effectiveNickname}
            currentTurn={currentTurn}
            onLocalTurnChange={setCurrentTurn}
            scoreError={scoreError}
            setScoreError={setScoreError}
            creator={creatorParam}
            matchEnded={matchEnded}
            finishRule={finishRule}
            inRule={inRule}
            legs={legs}
            targetLegs={Math.ceil(bestOf / 2)}
            legLocked={!!legMessage && !matchEnded}
            turnHistory={turnHistory}
            turnBuffer={turnBuffer}
            startScore={startScoreValue}
            layoutVariant={layoutStyle}
            gameType={gameType}
            matchStats={matchStats}
            bucketDefs={bucketDefs}
            playMode={playMode}
          />
        </div>
      )}
      {/* Impostazioni match: solo player1 può modificarle, tutti le vedono */}
      {!matchStarted && !settingsConfirmed && currentRole === 'player1' && (
        <div className="mb-6 p-4 bg-white rounded shadow">
          <h3 className="font-bold mb-2">Imposta il Match</h3>
          <div className="mb-2">
            <label htmlFor="singlematchroomlocal-f2" className="mr-2">Tipo di gioco:</label>
            <select id="singlematchroomlocal-f2" value={gameType} onChange={e => setGameType(e.target.value)} className="border rounded px-2 py-1">
              <option value="501">501</option>
              <option value="301">301</option>
              <option value="701">701</option>
              <option value="801">801</option>
              <option value="cricket">Cricket</option>
            </select>
          </div>
          <div className="mb-2">
            <label htmlFor="singlematchroomlocal-f3" className="mr-2">Chiusura:</label>
            <select id="singlematchroomlocal-f3" value={finishRule} onChange={e => setFinishRule(e.target.value)} className="border rounded px-2 py-1">
              <option value="single-out">Single Out</option>
              <option value="double-out">Double Out</option>
            </select>
          </div>
          <div className="mb-2">
            <label htmlFor="singlematchroomlocal-f4" className="mr-2">Inizio punteggio:</label>
            <select id="singlematchroomlocal-f4"
              value={inRule}
              onChange={e => {
                inRuleTouchedRef.current = true;
                setInRule(e.target.value);
              }}
              className="border rounded px-2 py-1"
            >
              <option value="any-in">Any In</option>
              <option value="double-in">Double In</option>
            </select>
          </div>
          <div className="mb-2">
            <label htmlFor="singlematchroomlocal-f5" className="mr-2">Chi inizia:</label>
            <select id="singlematchroomlocal-f5" value={startRule} onChange={e => setStartRule(e.target.value)} className="border rounded px-2 py-1">
              <option value="random">Random</option>
              <option value="bull-off">Bull-off/Bull-up</option>
              <option value="high-dart">High Dart</option>
            </select>
          </div>
          <div className="mb-2">
            <label htmlFor="singlematchroomlocal-f6" className="mr-2">Al meglio di:</label>
            <select id="singlematchroomlocal-f6" value={bestOf} onChange={e => setBestOf(Number(e.target.value))} className="border rounded px-2 py-1">
              <option value={1}>1</option>
              <option value={3}>3</option>
              <option value={5}>5</option>
              <option value={7}>7</option>
            </select>
          </div>
          <div className="mb-2">
            <label htmlFor="singlematchroomlocal-f7" className="mr-2">Numero massimo iscritti:</label>
            <input id="singlematchroomlocal-f7"
              type="number"
              min={2}
              max={8}
              value={maxPlayers}
              onChange={e => setMaxPlayers(Number(e.target.value))}
              className="border rounded px-2 py-1 w-20"
            />
          </div>
          <button
            className="bg-green-600 text-white px-4 py-2 rounded mt-2"
            onClick={handleConfirmSettings}
          >
            Conferma impostazioni
          </button>
        </div>
      )}
      {/* Mostra impostazioni a tutti */}
      {settingsConfirmed && !matchStarted && (
        <div className="mb-4">
          <span className="font-semibold">Gioco:</span> {gameType} &nbsp;|&nbsp;
          <span className="font-semibold">Al meglio di:</span> {bestOf} &nbsp;|&nbsp;
          <span className="font-semibold">Max Giocatori:</span> {maxPlayers} &nbsp;|&nbsp;
          <span className="font-semibold">Modalità:</span> {playMode === 'local' ? 'Locale' : 'Online'} &nbsp;|&nbsp;
          <span className="font-semibold">Chiusura:</span> {formatFinishRuleLabel(finishRule)} &nbsp;|&nbsp;
          <span className="font-semibold">Inizio:</span> {formatInRuleLabel(inRule)} &nbsp;|&nbsp;
          <span className="font-semibold">Chi inizia:</span> {{
            'random': 'Random',
            'bull-off': 'Bull-off/Bull-up',
            'high-dart': 'High Dart'
          }[startRule] || 'Random'}
          {startWinner && (
            <> &nbsp;|&nbsp; <span className="font-semibold">Starter:</span> {startWinner}</>
          )}
        </div>
      )}
      {currentRole === 'arbitro' && (
        <div className="mt-4">
          {/* Qui i controlli per segnare punti/vittorie */}
          <button className="bg-blue-500 text-white px-4 py-2 rounded">Segna Punto</button>
        </div>
      )}
      {currentRole === 'spettatore' && !isLocal && (
        <div className="mt-4 text-gray-500">Sei spettatore: puoi solo guardare.</div>
      )}
      {settingsConfirmed && !isLocal && effectiveNickname && !players.includes(effectiveNickname) && players.length < maxPlayers && (
        <button
          className="bg-blue-600 text-white px-4 py-2 rounded mb-4"
          onClick={() => {
            socket.emit('player-joined', { room: roomName, nickname: effectiveNickname });
            setCurrentRole('player2');
            setPlayers(prev => [...prev, effectiveNickname]);
          }}
        >
          Iscriviti alla partita
        </button>
      )}
      {settingsConfirmed && !matchStarted && (
        <div className="mb-4">
          <span className="font-semibold">Iscritti ({players.length}/{maxPlayers}):</span>
          <ul className="mt-1 space-y-1">
            {(() => {
              const ordered = [];
              if (playerRoles.player1) ordered.push(playerRoles.player1);
              if (playerRoles.player2 && playerRoles.player2 !== playerRoles.player1) ordered.push(playerRoles.player2);
              const rest = (players || []).filter(p => !ordered.includes(p));
              const displayPlayers = [...ordered, ...rest];
              const isCreator = effectiveNickname && (effectiveNickname === creatorParam || effectiveNickname === playerRoles.player1);
              return displayPlayers.map((nick, idx) => {
                const isCreatorNick = nick === playerRoles.player1 || nick === creatorParam;
                const canRemove =
                  !isCreatorNick &&
                  (user?.role === 'admin' || isCreator || nick === effectiveNickname);
                return (
                  <li key={nick} className="flex items-center gap-2">
                    <span>{`Player ${idx + 1}: ${nick}`}</span>
                    {canRemove && (
                      <button
                        onClick={() => handleRemovePlayer(nick)}
                        className="text-red-600 underline text-sm"
                      >
                        Annulla
                      </button>
                    )}
                  </li>
                );
              });
            })()}
          </ul>
        </div>
      )}
      {settingsConfirmed && !matchStarted && players.length >= 2 && (
        <div className="mb-4 w-full max-w-xl bg-white rounded shadow p-4">
          <h4 className="font-semibold mb-2">Determinazione giocatore che inizia</h4>
          <div className="text-sm text-gray-700 mb-2">Regola: {{
            'random': 'Random',
            'bull-off': 'Bull-off/Bull-up',
            'high-dart': 'High Dart'
          }[startRule] || 'Random'}</div>
          {startRule === 'random' && (
            <button
              className="bg-indigo-600 text-white px-3 py-1 rounded"
              onClick={() => {
                const chosen = players[Math.floor(Math.random() * players.length)];
                setStartWinner(chosen);
                socket.emit('match-settings', {
                  room: roomName,
                  settings: { gameType, bestOf, finishRule, inRule, startRule, startWinner: chosen, settingsConfirmed, maxPlayers, players, playMode, playerRoles }
                });
              }}
            >
              Decidi casuale
            </button>
          )}
          {(startRule === 'bull-off' || startRule === 'high-dart') && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {players.slice(0, 2).map(p => (
                <div key={p} className="flex items-center gap-2">
                  <span className="text-sm w-24 truncate">{p}</span>
                  <input
                    type="number"
                    min="0"
                    max={startRule === 'bull-off' ? 50 : 180}
                    placeholder={startRule === 'bull-off' ? '0-50 (bull)' : '0-180'}
                    className="border rounded px-2 py-1 w-28"
                    value={startScore[p] ?? ''}
                    onChange={e => {
                      setStartScore(prev => ({ ...prev, [p]: e.target.value === '' ? '' : Number(e.target.value) }));
                    }}
                  />
                </div>
              ))}
              <div className="md:col-span-2">
                <button
                  className="bg-indigo-600 text-white px-3 py-1 rounded"
                  onClick={() => {
                    const p1 = players[0], p2 = players[1];
                    const raw1 = startScore[p1];
                    const raw2 = startScore[p2];
                    const s1 = typeof raw1 === 'number' && !Number.isNaN(raw1) ? raw1 : 0;
                    const s2 = typeof raw2 === 'number' && !Number.isNaN(raw2) ? raw2 : 0;
                    if (s1 === s2) {
                      setScoreError('Pari: rilancia e reinserisci i valori.');
                      return;
                    }
                    let winnerCalc = '';
                    if (startRule === 'bull-off') {
                      winnerCalc = s1 > s2 ? p1 : p2;
                    } else {
                      winnerCalc = s1 > s2 ? p1 : p2;
                    }
                    setStartWinner(winnerCalc);
                    setScoreError('');
                    socket.emit('match-settings', {
                      room: roomName,
                      settings: { gameType, bestOf, finishRule, inRule, startRule, startWinner: winnerCalc, settingsConfirmed, maxPlayers, players, playMode, playerRoles }
                    });
                  }}
                >
                  Calcola vincitore
                </button>
              </div>
            </div>
          )}
          {startWinner && (
            <div className="mt-2 text-sm text-green-700">
              Inizia: <span className="font-semibold">{startWinner}</span>
            </div>
          )}
        </div>
      )}
      {/* Pulsante Avvia partita */}
      {settingsConfirmed && players.length === maxPlayers && currentRole === 'player1' && !matchStarted && (
        <button
          className="bg-red-600 text-white px-4 py-2 rounded mb-4"
          onClick={handleStartMatch}
        >
          Avvia partita
        </button>
      )}
      {matchStarted && (
        <div className="w-full max-w-4xl mt-4">
          {matchEnded && (
            <div className="mb-3 bg-lime-900/60 border border-lime-600 text-lime-200 px-4 py-2 rounded text-center font-semibold">
              Vittoria di {winner || '—'}!
            </div>
          )}
          {!matchEnded && legMessage && (
            <div className="mb-3 bg-amber-900/60 border border-amber-600 text-amber-100 px-4 py-2 rounded text-center font-semibold flex flex-col md:flex-row items-center justify-center gap-3">
              <span>{legMessage}</span>
              {legWinner && currentRole !== 'spettatore' && effectiveNickname && effectiveNickname !== legWinner && (
                <button
                  className="bg-white text-amber-900 font-semibold px-3 py-1 rounded shadow"
                  onClick={() => {
                    setLegMessage('');
                    setLegWinner('');
                    setScoreError('');
                    socket.emit('request-state', { room: roomName });
                  }}
                >
                  Continua
                </button>
              )}
            </div>
          )}
          {legMessage && !matchEnded && (
            <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4">
              <div className="bg-white rounded-lg shadow-2xl p-5 max-w-md w-full text-center space-y-3">
                <div className="text-lg font-bold">Leg vinta da {legWinner || '—'}</div>
                <div className="text-sm text-gray-700">{legMessage}</div>
                <button
                  className="bg-green-600 text-white px-4 py-2 rounded shadow"
                  onClick={() => {
                    setLegMessage('');
                    setLegWinner('');
                    setScoreError('');
                    socket.emit('request-state', { room: roomName });
                  }}
                >
                  Continua
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {matchEnded && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4">
          <div className="bg-white rounded-lg shadow-2xl p-5 max-w-lg w-full text-center space-y-4">
            <div className="text-xl font-bold">Partita conclusa</div>
            {winner && (
              <div className="text-sm text-gray-700">
                Vincitore: <span className="font-semibold">{winner}</span>
              </div>
            )}
            <div className="flex items-center justify-center">
              <img
                src={winner && winner === effectiveNickname ? victoryImg : defeatImg}
                alt={winner && winner === effectiveNickname ? 'Vittoria' : 'Sconfitta'}
                className="max-h-48 object-contain"
              />
            </div>
            <button
              className="bg-blue-600 text-white px-5 py-2 rounded shadow"
              onClick={handleMatchEndContinue}
            >
              Continua
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function StatsPanel({ players, stats, bucketDefs }) {
  return (
    <div className="w-full bg-slate-900 border border-slate-800 rounded-xl p-4 text-sm text-gray-100 mt-2">
      <div className="grid md:grid-cols-2 gap-6">
        {players.map(player => {
          const s = stats?.[player] || {};
          const avg3 = s.dartsThrown > 0 ? (s.totalScored / s.dartsThrown) * 3 : null;
          const avg1 = s.dartsThrown > 0 ? (s.totalScored / s.dartsThrown) : null;
          return (
            <div key={player} className="grid grid-cols-[1.2fr_1fr] gap-3 border border-slate-800 rounded-lg p-3 bg-slate-950">
              <div className="space-y-3">
                <div>
                  <div className="text-xs uppercase text-gray-400 tracking-wide">Game Averages</div>
                  <div className="flex justify-between text-sm">
                    <span>3 dart</span>
                    <span>{avg3 ? avg3.toFixed(1) : '0'}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>1 dart</span>
                    <span>{avg1 ? avg1.toFixed(2) : '0'}</span>
                  </div>
                </div>
                <div>
                  <div className="text-xs uppercase text-gray-400 tracking-wide">Finish</div>
                  <div className="flex justify-between text-sm">
                    <span>Highest</span>
                    <span>{s.highest != null ? s.highest : 'N.A.'}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>Doubles hit</span>
                    <span>{s.doublesHit != null ? s.doublesHit : 'N.A.'}</span>
                  </div>
                </div>
                <div>
                  <div className="text-xs uppercase text-gray-400 tracking-wide">Legs</div>
                  <div className="flex justify-between text-sm">
                    <span>Darts thrown</span>
                    <span>{s.dartsThrown != null ? s.dartsThrown : 'N.A.'}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>Best leg out in</span>
                    <span>{s.bestLeg != null ? s.bestLeg : 'N.A.'}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>Played legs</span>
                    <span>{s.playedLegs != null ? s.playedLegs : 'N.A.'}</span>
                  </div>
                </div>
              </div>
              <div>
                <div className="text-xs uppercase text-gray-400 tracking-wide mb-1">Amount</div>
                <div className="space-y-1">
                  {bucketDefs.map(b => (
                    <div key={b.label} className="flex justify-between text-sm">
                      <span>{b.label}</span>
                      <span>{(s.ranges && s.ranges[b.label] !== undefined) ? s.ranges[b.label] : 0}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Layout Beta 0.0: scoreboard classico stile darts-score
function LayoutBeta00({
  roomName,
  players,
  scores,
  socket,
  currentRole,
  nickname,
  currentTurn,
  onLocalTurnChange,
  scoreError,
  setScoreError,
  creator,
  matchEnded,
  finishRule,
  inRule,
  legs,
  targetLegs,
  legLocked,
  turnHistory = [],
  turnBuffer = null,
  startScore,
  layoutVariant = 'beta00',
  videoSlot = null,
  gameType,
  matchStats,
  bucketDefs,
  playMode
}) {
  const checkoutMap = useMemo(() => {
    const map = new Map();
    (checkoutTable.two_dart_finishes || []).forEach(item => map.set(item.score, item.checkout));
    (checkoutTable.three_dart_finishes || []).forEach(item => map.set(item.score, item.checkout));
    return map;
  }, []);
  const inRuleLabel = formatInRuleLabel(inRule);
  const finishRuleLabel = formatFinishRuleLabel(finishRule);
  const [localScores, setLocalScores] = useState(scores);
  const [inputs, setInputs] = useState({});
  const [turnThrows, setTurnThrows] = useState({});
  const [multiplier, setMultiplier] = useState(1);
  const [turnIdx, setTurnIdx] = useState(currentTurn || 0);
  const [message, setMessage] = useState('');
  const [lastScoreNotice, setLastScoreNotice] = useState('');
  const [lastScores, setLastScores] = useState({});
  const [lastThrows, setLastThrows] = useState({});
  const [liteInput, setLiteInput] = useState('');
  const turnAccumRef = useRef({});
  // Timer "Rete lenta" fuori da turnAccumRef: i reset di fine turno (score-update/turn-complete
  // arrivano prima dell'ack) perdevano la mappa e il timer scattava anche con ack ricevuto.
  const ackTimersRef = useRef(new Map());
  const currentTurnRef = useRef(turnIdx);

  useEffect(() => {
    setLocalScores(scores || {});
    turnAccumRef.current = {};
  }, [scores]);

  useEffect(() => {
    return () => {
      const ackTimers = ackTimersRef.current;
      if (ackTimers instanceof Map) {
        ackTimers.forEach((timerId) => window.clearTimeout(timerId));
        ackTimers.clear();
      }
    };
  }, []);

  // Ricevi aggiornamenti dagli altri client
  useEffect(() => {
    const onScore = ({ room, player, score, scored, throws, turnThrows, bust }) => {
      if (room && room !== roomName) return;
      setLocalScores(prev => ({ ...prev, [player]: score }));
      const incoming = Array.isArray(turnThrows)
        ? turnThrows
        : (Array.isArray(throws) && throws.length > 0 ? throws : null);
      if (incoming) {
        setTurnThrows(prev => ({ ...prev, [player]: incoming }));
        setLastThrows(prev => ({ ...prev, [player]: incoming }));
      }
      if (bust) {
        turnAccumRef.current[player] = 0;
        setTurnThrows(prev => ({ ...prev, [player]: [] }));
        setLastScores(prev => ({ ...prev, [player]: 0 }));
        setLastThrows(prev => ({ ...prev, [player]: [] }));
        return;
      }
      if (typeof scored === 'number') {
        const accum = (turnAccumRef.current[player] || 0) + scored;
        turnAccumRef.current[player] = accum;
        setLastScores(prev => ({ ...prev, [player]: accum }));
      }
      if (Array.isArray(throws)) {
        if (!incoming) {
          setLastThrows(prev => ({ ...prev, [player]: throws }));
        }
      }
    };
    const onThrowUndo = ({ player, score, turnThrows }) => {
      if (!player) return;
      if (typeof score === 'number') {
        setLocalScores(prev => ({ ...prev, [player]: score }));
      }
      if (Array.isArray(turnThrows)) {
        setTurnThrows(prev => ({ ...prev, [player]: turnThrows }));
        setLastThrows(prev => ({ ...prev, [player]: turnThrows }));
        const accum = turnThrows.reduce((sum, t) => {
          const val = typeof t === 'object' ? Number(t?.score ?? 0) : Number(t);
          return sum + (Number.isFinite(val) ? val : 0);
        }, 0);
        turnAccumRef.current[player] = accum;
        setLastScores(prev => ({ ...prev, [player]: accum }));
      }
    };
    socket.on('score-update', onScore);
    socket.on('throw-undo', onThrowUndo);
    return () => {
      socket.off('score-update', onScore);
      socket.off('throw-undo', onThrowUndo);
    };
  }, [socket, roomName]);

  useEffect(() => {
    if (!Array.isArray(turnHistory) || turnHistory.length === 0) {
      setLastScores({});
      setLastThrows({});
      return;
    }
    const latest = {};
    turnHistory.forEach(t => {
      if (t?.player) latest[t.player] = t;
    });
    const nextScores = {};
    const nextThrows = {};
    Object.entries(latest).forEach(([player, t]) => {
      const throwsArr = Array.isArray(t.throws) ? t.throws : [];
      const total = throwsArr.length > 0
        ? throwsArr.reduce((a, b) => a + (typeof b === 'object' ? (Number(b.score) || 0) : (Number(b) || 0)), 0)
        : (Number(t.scored) || 0);
      nextScores[player] = total;
      nextThrows[player] = throwsArr;
    });
    setLastScores(nextScores);
    setLastThrows(nextThrows);
    turnAccumRef.current = {};
  }, [turnHistory]);

  useEffect(() => {
    setTurnIdx(typeof currentTurn === 'number' ? currentTurn : 0);
    currentTurnRef.current = typeof currentTurn === 'number' ? currentTurn : 0;
  }, [currentTurn]);

  const lastBufferTurnRef = useRef(null);
  // Quando cambia il turno, resetta i lanci salvo buffer server (refresh in corso turno)
  useEffect(() => {
    const player = players[turnIdx];
    if (!player) return;
    const turnChanged = lastBufferTurnRef.current !== turnIdx;
    lastBufferTurnRef.current = turnIdx;
    const bufferForPlayer = turnBuffer?.player === player && Array.isArray(turnBuffer?.throws)
      ? turnBuffer.throws
      : null;
    // A snapshot from request-state can be older than the throws already echoed:
    // within the same turn it may only add throws (undo has its own handler).
    setTurnThrows(prev => {
      const cur = prev[player] || [];
      if (!turnChanged && (!bufferForPlayer || bufferForPlayer.length <= cur.length)) return prev;
      return { ...prev, [player]: bufferForPlayer || [] };
    });
    if (bufferForPlayer && bufferForPlayer.length > 0 && turnChanged) {
      setLastThrows(prev => ({ ...prev, [player]: bufferForPlayer }));
    }
    turnAccumRef.current[player] = turnAccumRef.current[player] || 0;
    currentTurnRef.current = turnIdx;
  }, [turnIdx, players, turnBuffer]);

  useEffect(() => {
    if (scoreError) setMessage(scoreError);
  }, [scoreError]);

  const isCreator = creator && nickname && creator === nickname;
  const isLocal = playMode === 'local';
  const canScore = (isLocal || currentRole === 'player1' || currentRole === 'player2' || isCreator) && !matchEnded && !legLocked;
  const currentPlayer = players[turnIdx] || '';
  const isMyTurn = canScore && (isLocal ? !!currentPlayer : (nickname && nickname === currentPlayer));
  const pendingForCurrent = turnThrows[currentPlayer] || [];
  const hasHistory = Array.isArray(turnHistory) && turnHistory.length > 0;
  const canUndoTurn = isMyTurn && !matchEnded && !legLocked && (pendingForCurrent.length > 0 || hasHistory);
  const maxFor = (player) => Math.min(180, localScores[player] ?? 0);
  const currentRemaining = currentPlayer ? localScores[currentPlayer] : null;
  const suggestion = useMemo(() => {
    if (!currentRemaining || currentRemaining > 170) return null;
    const seq = checkoutMap.get(currentRemaining);
    if (!seq) return null;
    return Array.isArray(seq) ? seq.join(' - ') : String(seq);
  }, [currentRemaining, checkoutMap]);

  const statsByPlayer = useMemo(() => {
    const out = {};
    (players || []).forEach((player) => {
      const turns = (turnHistory || []).filter(t => t.player === player);
      const dartValues = [];
      turns.forEach(t => {
        const vals = Array.isArray(t.throws) && t.throws.length > 0 && !t.throws.some(th => th?.lite)
          ? t.throws
          : new Array(3).fill((Number(t.scored) || 0) / 3);
        vals.forEach(v => {
          const valNum = typeof v === 'object' ? Number(v?.score ?? 0) : Number(v);
          dartValues.push(Number.isFinite(valNum) ? valNum : 0);
        });
      });
      const totalDarts = dartValues.length;
      const totalScored = dartValues.reduce((a, b) => a + b, 0);
      const avg = totalDarts > 0 ? (totalScored / totalDarts) * 3 : null;
      const dartsUsed = Math.min(9, totalDarts);
      const first9Points = dartValues.slice(0, 9).reduce((a, b) => a + b, 0);
      const first9Avg = dartsUsed > 0 ? (first9Points / dartsUsed) * 3 : null;
      out[player] = { avg, first9Avg };
    });
    return out;
  }, [players, turnHistory]);

  const computeStats = (player) => statsByPlayer[player] || { avg: null, first9Avg: null };
  const SLOW_SYNC_MESSAGE = 'Rete lenta: sincronizzazione lancio in corso...';
  const ACK_SLOW_TIMEOUT_MS = 3500;
  const ACK_REQUIRED_THROWS = 3;

  const addThrow = (player, value) => {
    const now = Date.now();
    const lastTapAt = Number(turnAccumRef.current.__lastScoreTapAt || 0);
    if (now - lastTapAt < 120) return;
    turnAccumRef.current.__lastScoreTapAt = now;
    if (!isMyTurn || !canScore || matchEnded) {
      setMessage('Attendi il tuo turno per segnare.');
      return;
    }
    if (!socket?.connected) {
      setMessage('Connessione in corso, riprova tra un istante.');
      try { socket.connect(); } catch { /* ignore */ }
      return;
    }
    let didApply = false;
    let appliedScore = 0;
    let nextThrows = null;
    let previousThrows = null;
    const previousScore = Number(localScores[player] ?? 0);
    const throwId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setTurnThrows(prev => {
      const arr = prev[player] || [];
      if (arr.length >= 3) return prev;
      const isBull = value === 25 || value === 50;
      const appliedMultiplier = isBull ? (value === 50 ? 2 : 1) : multiplier;
      const applied = isBull ? value : value * multiplier;
      const nextArr = [...arr, { score: applied, multiplier: appliedMultiplier, clientThrowId: throwId }];
      didApply = true;
      appliedScore = applied;
      nextThrows = nextArr;
      previousThrows = arr;
      const shouldWaitAck = nextArr.length >= ACK_REQUIRED_THROWS;
      const payload = {
        room: roomName,
        player,
        scored: applied,
        throws: [{ score: applied, multiplier: appliedMultiplier, clientThrowId: throwId }],
        nextTurn: turnIdx,
        stayOnTurn: true
      };
      if (!shouldWaitAck) {
        socket.emit('score-update', payload);
      } else {
        socket.emit('score-update', payload, (ack) => {
          const ackTimers = ackTimersRef.current;
          const timerId = ackTimers instanceof Map ? ackTimers.get(throwId) : null;
          if (timerId) {
            window.clearTimeout(timerId);
            ackTimers.delete(throwId);
          }
          setMessage(prev => (prev === SLOW_SYNC_MESSAGE ? '' : prev));
          if (!ack || ack.ok === false) {
            const restoreThrows = previousThrows || [];
            const restoreTotal = restoreThrows.reduce((sum, t) => {
              const val = typeof t === 'object' ? Number(t?.score ?? 0) : Number(t);
              return sum + (Number.isFinite(val) ? val : 0);
            }, 0);
            setMessage(ack?.error || 'Lancio non confermato dal server.');
            setTurnThrows(prev => ({ ...prev, [player]: restoreThrows }));
            setLastThrows(prev => ({ ...prev, [player]: restoreThrows }));
            setLastScores(prev => ({ ...prev, [player]: restoreTotal }));
            turnAccumRef.current[player] = restoreTotal;
            setLocalScores(prev => ({ ...prev, [player]: previousScore }));
            if (Number.isFinite(ack?.currentTurn)) {
              setTurnIdx(ack.currentTurn);
              onLocalTurnChange?.(ack.currentTurn);
            }
            return;
          }
          if (Number.isFinite(ack?.score)) {
            setLocalScores(prev => ({ ...prev, [player]: ack.score }));
          }
          if (ack?.bust) {
            turnAccumRef.current[player] = 0;
            setTurnThrows(prev => ({ ...prev, [player]: [] }));
            setLastThrows(prev => ({ ...prev, [player]: [] }));
            setLastScores(prev => ({ ...prev, [player]: 0 }));
          }
          if (Number.isFinite(ack?.currentTurn) && ack.currentTurn !== currentTurnRef.current) {
            setTurnIdx(ack.currentTurn);
            onLocalTurnChange?.(ack.currentTurn);
          }
        });
        const ackTimer = window.setTimeout(() => {
          const ackTimers = ackTimersRef.current;
          if (ackTimers instanceof Map) ackTimers.delete(throwId);
          setMessage(prev => (prev && prev !== SLOW_SYNC_MESSAGE ? prev : SLOW_SYNC_MESSAGE));
        }, ACK_SLOW_TIMEOUT_MS);
        ackTimersRef.current.set(throwId, ackTimer);
      }
      return { ...prev, [player]: nextArr };
    });
    if (didApply) {
      setLocalScores(prev => ({ ...prev, [player]: Math.max(0, (prev[player] ?? 0) - appliedScore) }));
      turnAccumRef.current[player] = (turnAccumRef.current[player] || 0) + appliedScore;
      setLastScores(prev => ({ ...prev, [player]: turnAccumRef.current[player] }));
      if (nextThrows) {
        setLastThrows(prev => ({ ...prev, [player]: nextThrows }));
      }
    }
    setMultiplier(1);
  };

  const undoLastThrow = (player) => {
    const currentArr = turnThrows[player] || [];
    if (currentArr.length === 0) return;
    const last = currentArr[currentArr.length - 1];
    const lastScore = typeof last === 'object' ? Number(last?.score ?? 0) : Number(last);
    setTurnThrows(prev => {
      const arr = prev[player] || [];
      if (arr.length === 0) return prev;
      const nextArr = arr.slice(0, -1);
      return { ...prev, [player]: nextArr };
    });
    if (Number.isFinite(lastScore)) {
      setLocalScores(prev => ({ ...prev, [player]: (prev[player] ?? 0) + lastScore }));
      const accum = Math.max(0, (turnAccumRef.current[player] || 0) - lastScore);
      turnAccumRef.current[player] = accum;
      setLastScores(prev => ({ ...prev, [player]: accum }));
    }
    setMultiplier(1);
    socket.emit('undo-throw', { room: roomName, player });
  };

  const handleUndo = () => {
    if (!canUndoTurn) return;
    if ((pendingForCurrent || []).length > 0) {
      undoLastThrow(currentPlayer);
      return;
    }
    if (hasHistory) {
      socket.emit('undo-turn', { room: roomName });
      return;
    }
    setMessage('Nessun turno da annullare.');
  };

  const confirmThrows = (player) => {
    const arr = (turnThrows[player] && turnThrows[player].length > 0)
      ? turnThrows[player]
      : (lastThrows[player] || []);
    if (arr.length === 0) {
      setMessage('Inserisci almeno un lancio.');
      return;
    }
    if (arr.length < 3) {
      setMessage('Inserisci tutti e 3 i lanci per chiudere il turno.');
      return;
    }
    // Passa il turno senza sommare altro: i punti sono già stati inviati per singolo lancio
    setLastThrows(prev => ({ ...prev, [player]: arr }));
    const total = arr.reduce((a, b) => a + (b?.score ?? b), 0);
    setLastScores(prev => ({ ...prev, [player]: total }));
    setLastScoreNotice(`${player} ha segnato ${total} nel turno`);
    setTimeout(() => setLastScoreNotice(''), 4000);
    turnAccumRef.current[player] = 0;
    const nextTurn = players.length > 0 ? (turnIdx + 1) % players.length : 0;
    socket.emit('turn-change', { room: roomName, currentTurn: nextTurn });
    setTurnIdx(nextTurn);
    onLocalTurnChange?.(nextTurn);
    setTurnThrows(prev => ({ ...prev, [player]: [] }));
  };

  const submitLiteTurn = (player, totalStr) => {
    const total = parseInt(totalStr, 10);
    if (!Number.isFinite(total) || total < 0 || total > 180) {
      setMessage('Inserisci un valore tra 0 e 180.');
      return;
    }
    if (!isMyTurn || !canScore || matchEnded) {
      setMessage('Attendi il tuo turno per segnare.');
      return;
    }
    if (!socket?.connected) {
      setMessage('Connessione in corso, riprova tra un istante.');
      try { socket.connect(); } catch { /* ignore */ }
      return;
    }
    const throwId = `${Date.now()}-lite-${Math.random().toString(36).slice(2, 6)}`;
    setLocalScores(prev => ({ ...prev, [player]: Math.max(0, (prev[player] ?? 0) - total) }));
    setLastScores(prev => ({ ...prev, [player]: total }));
    setLastScoreNotice(`${player} ha segnato ${total} nel turno`);
    setTimeout(() => setLastScoreNotice(''), 4000);
    turnAccumRef.current[player] = 0;
    socket.emit('score-update', {
      room: roomName,
      player,
      scored: total,
      throws: [{ score: total, multiplier: 1, clientThrowId: throwId, lite: true }],
    });
    const nextTurn = players.length > 0 ? (turnIdx + 1) % players.length : 0;
    setTurnIdx(nextTurn);
    onLocalTurnChange?.(nextTurn);
    setLiteInput('');
    setMessage('');
  };

  if (layoutVariant === 'lite') {
    const liteQuickValues = [0, 26, 41, 45, 60, 85, 100, 140, 180];
    const liteKeypad = (
      <div className="rounded-xl bg-slate-900 border border-green-700/50 p-4 space-y-3">
        <div className="text-sm font-semibold text-green-100">Totale turno (0–180)</div>
        <div className="flex flex-wrap gap-2">
          {liteQuickValues.map(v => (
            <button
              key={v}
              disabled={!isMyTurn || matchEnded}
              onClick={() => setLiteInput(String(v))}
              className="px-3 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 border border-slate-600 text-white text-sm font-semibold disabled:opacity-40"
            >
              {v}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {[1,2,3,4,5,6,7,8,9,'←',0,'OK'].map((k, i) => (
            <button
              key={i}
              disabled={(!isMyTurn || matchEnded) && k !== '←'}
              onClick={() => {
                if (k === '←') {
                  setLiteInput(prev => prev.slice(0, -1));
                } else if (k === 'OK') {
                  submitLiteTurn(currentPlayer, liteInput);
                } else {
                  setLiteInput(prev => {
                    const next = prev + String(k);
                    if (parseInt(next, 10) > 180) return prev;
                    return next;
                  });
                }
              }}
              className={`rounded-xl py-3 text-lg font-bold border ${
                k === 'OK' ? 'bg-green-600 hover:bg-green-500 border-green-400 text-white' :
                k === '←' ? 'bg-red-800 hover:bg-red-700 border-red-600 text-white' :
                'bg-slate-700 hover:bg-slate-600 border-slate-600 text-white'
              } disabled:opacity-40`}
            >
              {k}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            type="number"
            min="0"
            max="180"
            value={liteInput}
            onChange={e => {
              const val = e.target.value;
              if (val === '' || (Number(val) >= 0 && Number(val) <= 180)) setLiteInput(val);
            }}
            onKeyDown={e => { if (e.key === 'Enter') submitLiteTurn(currentPlayer, liteInput); }}
            className="flex-1 bg-slate-800 border border-slate-600 text-white text-xl font-bold rounded-lg px-4 py-2 focus:outline-none focus:border-green-500"
            placeholder="0"
            disabled={!isMyTurn || matchEnded}
          />
          <button
            disabled={!isMyTurn || matchEnded || liteInput === ''}
            onClick={() => submitLiteTurn(currentPlayer, liteInput)}
            className="px-6 py-2 rounded-lg bg-green-600 hover:bg-green-500 text-white font-bold border border-green-400 disabled:opacity-40"
          >
            Conferma
          </button>
        </div>
        <button
          className="w-full px-3 py-2 rounded-lg text-sm font-semibold bg-red-800 hover:bg-red-700 text-white border border-red-600 disabled:opacity-40"
          disabled={!canUndoTurn}
          onClick={handleUndo}
        >
          Annulla ultimo turno
        </button>
      </div>
    );

    return (
      <div className="w-full bg-slate-950 text-white rounded-xl shadow-xl p-4 border border-green-800/40 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="text-sm font-semibold text-green-100">Lite Scoring</div>
          <div className="text-sm text-slate-300">Turno di: <span className="font-bold text-green-400">{currentPlayer || '—'}</span></div>
          <div className="text-xs text-slate-400">{gameType} · In: {inRuleLabel} · Out: {finishRuleLabel}</div>
        </div>
        {suggestion && (
          <div className="bg-emerald-900/70 border border-emerald-600 text-emerald-100 px-3 py-2 rounded text-sm">
            Checkout: {suggestion} ({currentRemaining})
          </div>
        )}
        {lastScoreNotice && <div className="bg-blue-900/60 border border-blue-700 text-blue-100 px-3 py-2 rounded text-sm">{lastScoreNotice}</div>}
        {message && <div className="bg-red-900/60 border border-red-700 text-red-200 px-3 py-2 rounded text-sm">{message}</div>}
        <div className="grid md:grid-cols-2 gap-3">
          {players.map(player => {
            const isTurnCard = player === currentPlayer;
            const remaining = localScores[player] ?? 0;
            const legWon = legs?.[player] || 0;
            return (
              <div key={player} className={`rounded-xl p-4 border ${isTurnCard ? 'border-green-400 ring-2 ring-green-400/50 bg-slate-800' : 'border-slate-700 bg-slate-900'}`}>
                <div className="flex justify-between mb-1 text-xs text-slate-300 uppercase">
                  <span className="font-semibold">{player}</span>
                  <span>Leg: {legWon}</span>
                </div>
                <div className={`text-5xl font-extrabold ${isTurnCard ? 'text-green-400' : 'text-white'}`}>{remaining}</div>
                <div className="text-xs text-slate-400 mt-1">Ultimo turno: {lastScores[player] ?? '—'}</div>
              </div>
            );
          })}
        </div>
        {liteKeypad}
        <div className="text-center text-xs text-slate-500">Room: {roomName}</div>
      </div>
    );
  }

  if (layoutVariant === 'local') {
    const activeThrows = turnThrows[currentPlayer] || [];
    const activeTurnTotal = activeThrows.reduce((a, b) => a + (typeof b === 'object' ? b.score : b), 0);
      const effectiveThrows = activeThrows.length > 0 ? activeThrows : (lastThrows[currentPlayer] || []);
    const renderCard = (player, idx) => {
      if (!player) {
        return (
          <div key={`empty-${idx}`} className="rounded-xl border border-amber-200 bg-white/70 p-4 text-sm text-slate-500">
            Posto libero
          </div>
        );
      }
      const remaining = localScores[player] ?? startScore ?? 0;
      const pending = turnThrows[player] || [];
      const displayThrows = pending.length > 0 ? pending : (lastThrows[player] || []);
      const lastTotal = displayThrows.length > 0
        ? displayThrows.reduce((a, b) => a + (typeof b === 'object' ? b.score : b), 0)
        : (lastScores[player] || 0);
      const stats = (matchStats && matchStats[player]) || {};
      const avg3 = stats.dartsThrown > 0 ? (stats.totalScored / stats.dartsThrown) * 3 : null;
      const legsWon = legs?.[player] || 0;
      const isTurnCard = player === currentPlayer;
      return (
        <div
          key={player}
          className={`rounded-2xl border p-4 shadow-lg ${
            isTurnCard ? 'border-amber-500 bg-amber-50' : 'border-amber-200 bg-white/80'
          }`}
        >
          <div className="flex items-center justify-between text-xs uppercase tracking-wide text-amber-700">
            <span className="font-semibold">{player}</span>
            <span>Leg: {legsWon}/{targetLegs}</span>
          </div>
          <div className="mt-3 flex items-end justify-between gap-4">
            <div>
              <div className="text-[11px] text-slate-500 uppercase">Rimanenti</div>
              <div className="text-5xl font-extrabold text-slate-900">{remaining}</div>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-slate-500 uppercase">Ultimo turno</div>
              <div className="text-2xl font-bold text-amber-700">{lastTotal || '—'}</div>
              <div className="text-[11px] text-slate-500">Frecce: {displayThrows.length || 0}/3</div>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-1 text-xs text-slate-600">
            {(displayThrows.length > 0 ? displayThrows : []).map((t, i) => (
              <span key={`${player}-${i}`} className="px-2 py-1 rounded-full bg-amber-100 border border-amber-200">
                {typeof t === 'object' ? t.score : t}
              </span>
            ))}
            {displayThrows.length === 0 && <span className="text-slate-400">Nessun lancio</span>}
          </div>
          <div className="mt-3 text-xs text-slate-600">
            Avg 3D: <span className="font-semibold">{avg3 ? avg3.toFixed(1) : '—'}</span>
          </div>
        </div>
      );
    };

    return (
      <div className="w-full bg-gradient-to-br from-amber-50 via-white to-amber-100 text-slate-900 rounded-2xl shadow-xl border border-amber-300 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs uppercase tracking-wide text-amber-700">Modalità locale</div>
          <div className="text-sm text-slate-700">
            Game {gameType} · Best Of {targetLegs * 2 - 1} · In {inRuleLabel} · Out {finishRuleLabel}
          </div>
          <div className="text-sm font-semibold text-slate-800">
            Turno: <span className="text-amber-700">{currentPlayer || '—'}</span>
          </div>
        </div>
        {suggestion && (
          <div className="bg-emerald-100 border border-emerald-300 text-emerald-900 px-3 py-2 rounded text-sm">
            Checkout suggerito: <span className="font-semibold">{currentRemaining}: {suggestion}</span>
          </div>
        )}
        {lastScoreNotice && (
          <div className="bg-amber-100 border border-amber-300 text-amber-900 px-3 py-2 rounded text-sm">
            {lastScoreNotice}
          </div>
        )}
        {message && (
          <div className="bg-red-100 border border-red-300 text-red-800 px-3 py-2 rounded text-sm">
            {message}
          </div>
        )}
        <div className="grid md:grid-cols-2 gap-4">
          {renderCard(players[0], 0)}
          {renderCard(players[1], 1)}
        </div>
        <div className="grid lg:grid-cols-[1.25fr_1fr] gap-4">
          <div className="rounded-2xl border border-amber-200 bg-white/80 p-4 shadow space-y-3">
            <div className="text-sm font-semibold text-amber-800">Inserisci i lanci (3 per turno)</div>
            <div className="text-xs text-slate-600">
              Frecce inserite: {effectiveThrows.length}/3
              {effectiveThrows.length > 0 && <span className="ml-2">Totale turno: {activeTurnTotal}</span>}
            </div>
            <div className="grid grid-cols-5 gap-2">
              {[...Array(20)].map((_, idx) => {
                const val = idx + 1;
                return (
                  <button
                    key={val}
                    disabled={!isMyTurn || matchEnded}
                    onClick={() => addThrow(currentPlayer, val)}
                    className="rounded-lg py-2 text-sm font-semibold bg-amber-200 hover:bg-amber-300 border border-amber-300 disabled:opacity-40"
                  >
                    {val}
                  </button>
                );
              })}
              <button
                disabled={!isMyTurn || matchEnded}
                onClick={() => addThrow(currentPlayer, 0)}
                className="rounded-lg py-2 text-sm font-semibold bg-slate-700 hover:bg-slate-600 text-white border border-slate-700 disabled:opacity-40"
              >
                Miss (0)
              </button>
              <button
                disabled={!isMyTurn || matchEnded}
                onClick={() => addThrow(currentPlayer, 25)}
                className="rounded-lg py-2 text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-500 disabled:opacity-40"
              >
                SBull
              </button>
              <button
                disabled={!isMyTurn || matchEnded}
                onClick={() => addThrow(currentPlayer, 50)}
                className="rounded-lg py-2 text-sm font-semibold bg-red-600 hover:bg-red-500 text-white border border-red-500 disabled:opacity-40"
              >
                Bull
              </button>
            </div>
            <div className="flex gap-2">
              <button
                disabled={!isMyTurn || matchEnded}
                onClick={() => setMultiplier(2)}
                className={`flex-1 rounded-lg py-2 text-sm font-semibold border ${
                  multiplier === 2 ? 'bg-amber-500 text-white border-amber-400' : 'bg-white text-slate-800 border-amber-200 hover:bg-amber-50'
                }`}
              >
                Doppio
              </button>
              <button
                disabled={!isMyTurn || matchEnded}
                onClick={() => setMultiplier(3)}
                className={`flex-1 rounded-lg py-2 text-sm font-semibold border ${
                  multiplier === 3 ? 'bg-amber-500 text-white border-amber-400' : 'bg-white text-slate-800 border-amber-200 hover:bg-amber-50'
                }`}
              >
                Triplo
              </button>
            </div>
            <div className="flex gap-2">
              <button
                className="flex-1 px-3 py-2 rounded-lg text-sm font-semibold bg-red-700 hover:bg-red-600 text-white border border-red-600 disabled:bg-slate-200 disabled:text-slate-400 disabled:border-slate-200"
                disabled={!canUndoTurn}
                onClick={handleUndo}
              >
                Annulla ultimo/turno
              </button>
            </div>
            <div className="text-xs text-slate-500">
              Moltiplicatore attivo: {multiplier === 1 ? 'Singolo' : multiplier === 2 ? 'Doppio' : 'Triplo'}.
            </div>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-white/80 p-4 shadow space-y-3 text-sm text-slate-700">
            <div className="font-semibold text-amber-800">Riepilogo turno</div>
            <div>Giocatore attuale: <span className="font-semibold">{currentPlayer || '—'}</span></div>
            <div>Rimanenti: <span className="font-semibold">{currentRemaining ?? '—'}</span></div>
            <div>Ultimo turno: <span className="font-semibold">{lastScores[currentPlayer] ?? '—'}</span></div>
            <div className="pt-2 border-t border-amber-200">
              <div className="text-xs uppercase tracking-wide text-amber-700 mb-2">Lanci inseriti</div>
              <div className="flex flex-wrap gap-1">
                {effectiveThrows.length > 0 ? effectiveThrows.map((t, i) => (
                  <span key={`turn-${i}`} className="px-2 py-1 rounded-full bg-amber-100 border border-amber-200 text-xs">
                    {typeof t === 'object' ? t.score : t}
                  </span>
                )) : (
                  <span className="text-slate-400 text-xs">Nessun lancio</span>
                )}
              </div>
            </div>
          </div>
        </div>
        <div className="text-center text-xs text-slate-500">Room: {roomName}</div>
      </div>
    );
  }

  if (layoutVariant === 'beta01') {
    const activeThrows = turnThrows[currentPlayer] || [];
    const activeTurnTotal = activeThrows.reduce((a, b) => a + (typeof b === 'object' ? b.score : b), 0);
    const canUndo = canUndoTurn;

    const keypad = (
      <div className="rounded-xl bg-slate-950 border border-indigo-800/60 p-4 shadow-lg space-y-3">
        <div className="text-sm font-semibold text-indigo-100">Inserisci i lanci (3 per turno)</div>
        <div className="text-xs text-indigo-200">
          Frecce inserite: {activeThrows.length}/3
          {activeThrows.length > 0 && <span className="ml-2 text-gray-300">Totale turno: {activeTurnTotal}</span>}
        </div>
        <div className="grid grid-cols-5 gap-2">
          {[...Array(20)].map((_, idx) => {
            const val = idx + 1;
            return (
              <button
                key={val}
                disabled={!isMyTurn || matchEnded}
                onClick={() => addThrow(currentPlayer, val)}
                className="rounded-lg py-2 text-sm font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-indigo-50 disabled:opacity-40"
              >
                {val}
              </button>
            );
          })}
          <button
            disabled={!isMyTurn || matchEnded}
            onClick={() => addThrow(currentPlayer, 0)}
            className="rounded-lg py-2 text-sm font-semibold bg-purple-700 hover:bg-purple-600 text-white border border-purple-500 disabled:opacity-40"
          >
            Miss (0)
          </button>
          <button
            disabled={!isMyTurn || matchEnded}
            onClick={() => addThrow(currentPlayer, 25)}
            className="rounded-lg py-2 text-sm font-semibold bg-emerald-700 hover:bg-emerald-600 text-white border border-emerald-500 disabled:opacity-40"
          >
            SBull
          </button>
          <button
            disabled={!isMyTurn || matchEnded}
            onClick={() => addThrow(currentPlayer, 50)}
            className="rounded-lg py-2 text-sm font-semibold bg-red-700 hover:bg-red-600 text-white border border-red-500 disabled:opacity-40"
          >
            Bull
          </button>
        </div>
        <div className="flex gap-2">
          <button
            disabled={!isMyTurn || matchEnded}
            onClick={() => setMultiplier(2)}
            className={`flex-1 rounded-lg py-2 text-sm font-semibold border ${multiplier === 2 ? 'bg-indigo-500 text-white border-indigo-300' : 'bg-slate-800 text-white border-slate-700 hover:bg-slate-700'}`}
          >
            Doppio
          </button>
          <button
            disabled={!isMyTurn || matchEnded}
            onClick={() => setMultiplier(3)}
            className={`flex-1 rounded-lg py-2 text-sm font-semibold border ${multiplier === 3 ? 'bg-indigo-500 text-white border-indigo-300' : 'bg-slate-800 text-white border-slate-700 hover:bg-slate-700'}`}
          >
            Triplo
          </button>
        </div>
        <div className="flex gap-2">
          <button
            className="flex-1 px-3 py-2 rounded-lg text-sm font-semibold bg-red-800 hover:bg-red-700 text-white border border-red-600 disabled:bg-slate-800 disabled:text-slate-500 disabled:border-slate-700"
            disabled={!canUndo}
            onClick={handleUndo}
          >
            Annulla ultimo/turno
          </button>
        </div>
      </div>
    );

    const buildCard = (player, idx) => {
      const isTurnCard = player === currentPlayer;
      const remaining = localScores[player] ?? 0;
      const pendingThrows = turnThrows[player] || [];
      const displayThrows = pendingThrows.length > 0 ? pendingThrows : lastThrows[player] || [];
      const turnTotal = displayThrows.length > 0
        ? displayThrows.reduce((a, b) => a + (typeof b === 'object' ? b.score : b), 0)
        : (lastScores[player] || 0);
      const stats = computeStats(player);
      const statFull = (matchStats && matchStats[player]) || {};
      const avg3 = statFull.dartsThrown > 0 ? (statFull.totalScored / statFull.dartsThrown) * 3 : stats.avg;
      const avg1 = statFull.dartsThrown > 0 ? (statFull.totalScored / statFull.dartsThrown) : (stats.avg ? stats.avg / 3 : null);
      const legWon = legs?.[player] || 0;
      return (
        <div
          key={player || idx}
          className={`relative overflow-hidden rounded-xl p-4 border shadow-lg h-full ${
            isTurnCard ? 'border-indigo-400/80 ring-2 ring-indigo-400/70 bg-gradient-to-br from-indigo-900/70 via-slate-900 to-slate-950' : 'border-slate-700 bg-gradient-to-br from-slate-900 via-slate-950 to-slate-950'
          }`}
        >
          <div className="flex items-center justify-between mb-2 text-xs uppercase tracking-wide text-indigo-100/80">
            <span className="font-semibold">{player || '—'}</span>
            <span>Leg vinti: {legWon}</span>
          </div>
          <div className="flex items-end justify-between mb-3 gap-3">
            <div>
              <div className="text-[11px] text-indigo-200/70 uppercase">Score</div>
              <div className="text-6xl font-extrabold drop-shadow text-lime-400">{remaining || startScore || 0}</div>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-indigo-200/70 uppercase">Turno</div>
              <div className="text-2xl font-bold text-white">{turnTotal || '—'}</div>
              <div className="text-[11px] text-indigo-200/70">Frecce: {displayThrows.length || 0}/3</div>
            </div>
          </div>
          <div className="mb-2 text-xs text-indigo-100 flex flex-wrap gap-1">
            {displayThrows.length === 0 ? (
              <span className="text-indigo-300/70">Nessun lancio</span>
            ) : displayThrows.map((v, idx2) => {
              const val = typeof v === 'object' ? v.score : v;
              return (
                <span key={idx2} className="px-2 py-1 rounded-full bg-slate-800 border border-slate-700 shadow-sm">
                  {val}
                </span>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11px] text-indigo-100/80">
            <div>Avg 3D: <strong>{avg3 ? avg3.toFixed(1) : '—'}</strong></div>
            <div>Avg 1D: <strong>{avg1 ? avg1.toFixed(2) : '—'}</strong></div>
            <div>Highest: <strong>{statFull.highest ?? '—'}</strong></div>
            <div>Doubles: <strong>{statFull.doublesHit ?? '—'}</strong></div>
            <div>Darts: <strong>{statFull.dartsThrown ?? '—'}</strong></div>
            <div>Best leg: <strong>{statFull.bestLeg ?? '—'}</strong></div>
            <div className="col-span-2 text-[10px] text-indigo-200">
              {bucketDefs.map(b => (
                <span key={b.label} className="inline-block mr-2 mb-1">
                  {b.label}: <strong>{(statFull.ranges && statFull.ranges[b.label] !== undefined) ? statFull.ranges[b.label] : 0}</strong>
                </span>
              ))}
            </div>
          </div>
        </div>
      );
    };

    const cards = players.map(buildCard);
    const cardLeft = cards[0] || buildCard('', 0);
    const cardRight = cards[1] || buildCard('', 1);
    const extraCards = cards.slice(2);
    const videoContent = videoSlot || (
      <div className="rounded-xl overflow-hidden border-4 border-slate-800 bg-black shadow-lg flex items-center justify-center text-slate-200" style={{ aspectRatio: '4 / 3' }}>
        Video non disponibile
      </div>
    );

    return (
      <div className="w-full bg-gradient-to-b from-slate-950 via-slate-900 to-slate-900 text-white rounded-2xl shadow-2xl p-6 border border-indigo-900 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="text-lg font-semibold text-indigo-100">LayoutBeta0.1 · Stile Dart Score</div>
          <div className="text-sm text-gray-300">Turno di: <span className="font-bold text-indigo-50">{currentPlayer || '—'}</span></div>
          <div className="text-xs text-gray-400">Leg alla vittoria: {targetLegs} · In: {inRuleLabel} · Out: {finishRuleLabel}</div>
        </div>
        {suggestion && (
          <div className="bg-emerald-900/70 border border-emerald-600 text-emerald-100 px-4 py-2 rounded-lg text-sm shadow">
            Checkout suggerito ({currentRemaining}): {suggestion}
          </div>
        )}
        {lastScoreNotice && (
          <div className="bg-blue-900/60 border border-blue-700 text-blue-100 px-4 py-2 rounded-lg text-sm">{lastScoreNotice}</div>
        )}
        {message && (
          <div className="bg-red-900/60 border border-red-700 text-red-200 px-4 py-2 rounded-lg text-sm">{message}</div>
        )}
        <div className="grid lg:grid-cols-[0.85fr_1.5fr_0.85fr] gap-3 items-start">
          {cardLeft}
          <div className="h-full">
            <div className="mb-3">{videoContent}</div>
            <div className="bg-slate-900/80 border border-indigo-800 rounded-xl p-3 text-xs text-indigo-100">
              <div className="text-[11px] uppercase text-indigo-300 tracking-wide mb-2">Game Averages (sommario)</div>
              {players.map(p => {
                const s = (matchStats && matchStats[p]) || {};
                const avg3 = s.dartsThrown > 0 ? (s.totalScored / s.dartsThrown) * 3 : null;
                const avg1 = s.dartsThrown > 0 ? (s.totalScored / s.dartsThrown) : null;
                return (
                  <div key={p} className="border-t border-indigo-800 pt-2 mt-2 first:mt-0 first:pt-0 first:border-t-0">
                    <div className="flex justify-between"><span>{p}</span><span>3D: {avg3 ? avg3.toFixed(1) : '—'} / 1D: {avg1 ? avg1.toFixed(2) : '—'}</span></div>
                    <div className="flex flex-wrap gap-2 text-[10px] text-indigo-200 mt-1">
                      <span>Highest: {s.highest ?? '—'}</span>
                      <span>Doubles: {s.doublesHit ?? '—'}</span>
                      <span>Darts: {s.dartsThrown ?? '—'}</span>
                      <span>Best leg: {s.bestLeg ?? '—'}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          {cardRight}
        </div>
        {extraCards.length > 0 && (
          <div className="grid md:grid-cols-2 gap-3">
          {extraCards}
        </div>
      )}
      <div className="max-w-4xl mx-auto w-full">{keypad}</div>
      <div className="text-center text-[11px] text-indigo-200/70">Room: {roomName}</div>
    </div>
  );
}

  if (layoutVariant === 'dartscore') {
    const activeThrows = turnThrows[currentPlayer] || [];
    const activeTurnTotal = activeThrows.reduce((a, b) => a + (typeof b === 'object' ? b.score : b), 0);
    const canUndo = canUndoTurn;

    const keypad = (
      <div className="rounded-2xl bg-slate-900 border border-amber-500/40 shadow-xl p-4 space-y-3">
        <div className="flex items-center justify-between text-sm text-amber-100">
          <span>Lanci inseriti: {activeThrows.length}/3</span>
          <span className="text-gray-200">Totale turno: {activeTurnTotal || '—'}</span>
        </div>
        <div className="grid grid-cols-5 gap-2">
          {[...Array(20)].map((_, idx) => {
            const val = idx + 1;
            return (
              <button
                key={val}
                disabled={!isMyTurn || matchEnded}
                onClick={() => addThrow(currentPlayer, val)}
                className="rounded-lg py-2 text-sm font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-amber-50 disabled:opacity-40"
              >
                {val}
              </button>
            );
          })}
          <button
            disabled={!isMyTurn || matchEnded}
            onClick={() => addThrow(currentPlayer, 0)}
            className="rounded-lg py-2 text-sm font-semibold bg-purple-700 hover:bg-purple-600 text-white border border-purple-500 disabled:opacity-40"
          >
            Miss (0)
          </button>
          <button
            disabled={!isMyTurn || matchEnded}
            onClick={() => addThrow(currentPlayer, 25)}
            className="rounded-lg py-2 text-sm font-semibold bg-emerald-700 hover:bg-emerald-600 text-white border border-emerald-500 disabled:opacity-40"
          >
            SBull
          </button>
          <button
            disabled={!isMyTurn || matchEnded}
            onClick={() => addThrow(currentPlayer, 50)}
            className="rounded-lg py-2 text-sm font-semibold bg-red-700 hover:bg-red-600 text-white border border-red-500 disabled:opacity-40"
          >
            Bull
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            disabled={!isMyTurn || matchEnded}
            onClick={() => setMultiplier(2)}
            className={`rounded-lg py-2 text-sm font-semibold border ${multiplier === 2 ? 'bg-amber-500 text-slate-900 border-amber-300' : 'bg-slate-800 text-white border-slate-700 hover:bg-slate-700'}`}
          >
            Doppio
          </button>
          <button
            disabled={!isMyTurn || matchEnded}
            onClick={() => setMultiplier(3)}
            className={`rounded-lg py-2 text-sm font-semibold border ${multiplier === 3 ? 'bg-amber-500 text-slate-900 border-amber-300' : 'bg-slate-800 text-white border-slate-700 hover:bg-slate-700'}`}
          >
            Triplo
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            className="px-3 py-2 rounded-lg text-sm font-semibold bg-red-800 hover:bg-red-700 text-white border border-red-600 disabled:bg-slate-800 disabled:text-slate-500 disabled:border-slate-700"
            disabled={!canUndo}
            onClick={handleUndo}
          >
            Annulla ultimo/turno
          </button>
        </div>
        <div className="text-[11px] text-amber-100/80">
          Moltiplicatore attivo: {multiplier === 1 ? 'Singolo' : multiplier === 2 ? 'Doppio' : 'Triplo'}. Dopo aver premuto un numero torna a singolo.
        </div>
      </div>
    );

    const buildCard = (player, idx) => {
      const isTurnCard = player === currentPlayer;
      const remaining = localScores[player] ?? startScore ?? 0;
      const pendingThrows = turnThrows[player] || [];
      const displayThrows = pendingThrows.length > 0 ? pendingThrows : lastThrows[player] || [];
      const turnTotal = displayThrows.length > 0
        ? displayThrows.reduce((a, b) => a + (typeof b === 'object' ? b.score : b), 0)
        : (lastScores[player] || 0);
      const stats = computeStats(player);
      const legWon = legs?.[player] || 0;
      return (
        <div
          key={player || idx}
          className={`relative overflow-hidden rounded-2xl p-4 border shadow-xl h-full ${
            isTurnCard ? 'border-amber-400/70 ring-2 ring-amber-400/60 bg-gradient-to-b from-slate-900 via-slate-950 to-black' : 'border-slate-800 bg-gradient-to-b from-slate-950 to-slate-900'
          }`}
        >
          <div className="flex items-center justify-between mb-2 text-xs uppercase tracking-wide text-amber-100/80">
            <span className="font-semibold">{player || '—'}</span>
            <span>Leg vinti: {legWon}</span>
          </div>
          <div className="flex items-end justify-between mb-3 gap-3">
            <div>
              <div className="text-[11px] text-amber-200/70 uppercase">Score</div>
              <div className="text-6xl font-extrabold drop-shadow text-amber-400">{remaining}</div>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-amber-200/70 uppercase">Turno</div>
              <div className="text-2xl font-bold text-white">{turnTotal || '—'}</div>
              <div className="text-[11px] text-amber-200/70">Frecce: {displayThrows.length || 0}/3</div>
            </div>
          </div>
          <div className="mb-2 text-xs text-amber-100 flex flex-wrap gap-1">
            {displayThrows.length === 0 ? (
              <span className="text-amber-300/70">Nessun lancio</span>
            ) : displayThrows.map((v, idx2) => {
              const val = typeof v === 'object' ? v.score : v;
              return (
                <span key={idx2} className="px-2 py-1 rounded-full bg-slate-800 border border-slate-700 shadow-sm">
                  {val}
                </span>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11px] text-amber-100/80">
            <div>AVG: <strong>{stats.avg ? stats.avg.toFixed(1) : '—'}</strong></div>
            <div>First9: <strong>{stats.first9Avg ? stats.first9Avg.toFixed(1) : '—'}</strong></div>
          </div>
        </div>
      );
    };

    const cards = players.map(buildCard);
    const cardLeft = cards[0] || buildCard('', 0);
    const cardRight = cards[1] || buildCard('', 1);
    const extraCards = cards.slice(2);
    const videoContent = videoSlot ? (
      <div className="rounded-2xl bg-black/40 border border-amber-500/50 shadow-2xl p-1">
        {videoSlot}
      </div>
    ) : (
      <div className="rounded-2xl bg-gradient-to-b from-slate-800 to-slate-900 border border-amber-500/40 shadow-2xl flex items-center justify-center text-amber-200" style={{ aspectRatio: '4 / 3' }}>
        Video non disponibile
      </div>
    );

    return (
      <div className="w-full bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 text-white rounded-2xl shadow-2xl p-6 border border-amber-500/30 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="text-lg font-semibold text-amber-100">Layout Darts-Scoring</div>
          <div className="text-sm text-amber-100">Turno di: <span className="font-bold text-amber-300">{currentPlayer || '—'}</span></div>
          <div className="text-xs text-amber-200/80">Game: {gameType} · Best Of: {targetLegs} · In: {inRuleLabel} · Out: {finishRuleLabel}</div>
        </div>
        {suggestion && (
          <div className="bg-emerald-900/70 border border-emerald-600 text-emerald-100 px-4 py-2 rounded-lg text-sm shadow">
            Checkout suggerito ({currentRemaining}): {suggestion}
          </div>
        )}
        {lastScoreNotice && (
          <div className="bg-blue-900/60 border border-blue-700 text-blue-100 px-4 py-2 rounded-lg text-sm">{lastScoreNotice}</div>
        )}
        {message && (
          <div className="bg-red-900/60 border border-red-700 text-red-200 px-4 py-2 rounded-lg text-sm">{message}</div>
        )}
        <div className="grid lg:grid-cols-[1fr_1.2fr_1fr] gap-4 items-start">
          {cardLeft}
          <div className="space-y-4">
            {videoContent}
            {keypad}
          </div>
          {cardRight}
        </div>
        {extraCards.length > 0 && (
          <div className="grid md:grid-cols-2 gap-3">
            {extraCards}
          </div>
        )}
        <div className="text-center text-[11px] text-amber-200/70">Room: {roomName}</div>
      </div>
    );
  }

  return (
    <div className="w-full bg-gray-900 text-white rounded-xl shadow-xl p-6 border border-gray-800">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <h2 className="text-2xl font-bold tracking-wide">Scoreboard</h2>
        <div className="text-sm text-lime-300">
          Turno di: <span className="font-semibold">{currentPlayer || '—'}</span>
        </div>
        <div className="text-sm text-gray-300">
          Leg alla vittoria: {targetLegs || 1} · In: {inRuleLabel} · Out: {finishRuleLabel}
        </div>
      </div>
      {suggestion && (
        <div className="mb-3 bg-emerald-900/60 border border-emerald-600 text-emerald-100 px-3 py-2 rounded text-sm">
          Checkout suggerito ({currentRemaining}): {suggestion}
        </div>
      )}
      {lastScoreNotice && (
        <div className="mb-3 bg-blue-900/60 border border-blue-700 text-blue-100 px-3 py-2 rounded text-sm">
          {lastScoreNotice}
        </div>
      )}
      {message && (
        <div className="mb-3 bg-red-900/60 border border-red-700 text-red-200 px-3 py-2 rounded">
          {message}
        </div>
      )}
      <div className="grid gap-4">
        <div className="grid md:grid-cols-2 gap-4">
          {players.map(player => {
            const isTurnCard = player === currentPlayer;
            const remaining = localScores[player] ?? 0;
            const pendingThrows = turnThrows[player] || [];
            const displayThrows = (pendingThrows.length > 0 ? pendingThrows : lastThrows[player] || []);
            const stats = computeStats(player);
            return (
              <div
                key={player}
                className={`rounded-lg p-4 flex flex-col border shadow-inner ${
                  isTurnCard ? 'bg-gradient-to-b from-gray-800 to-gray-900 border-lime-400' : 'bg-gray-800 border-gray-700'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm uppercase tracking-wide text-gray-300">{player}</span>
                  <span className="text-xs text-gray-400">Leg vinti: {legs?.[player] || 0}</span>
                </div>
                <div className="flex items-end justify-between mb-3">
                  <span className={`text-5xl font-extrabold drop-shadow ${isTurnCard ? 'text-lime-400' : 'text-white'}`}>
                    {remaining}
                  </span>
                  <div className="text-xs text-gray-300 text-right">
                    Ultimo punteggio: {lastScores[player] ?? '—'}
                  </div>
                </div>
                <div className="text-xs text-gray-300 mb-2">
                  Lanci: {displayThrows.length === 0 ? '—' : displayThrows.map((v, idx) => {
                    const val = typeof v === 'object' ? v.score : v;
                    return (
                      <span key={idx} className="inline-block px-2 py-1 bg-gray-700 rounded mr-1">{val}</span>
                    );
                  })}
                </div>
                <div className="text-xs text-gray-300 mb-2 space-y-0.5">
                  <div>AVG: {stats.avg ? stats.avg.toFixed(1) : '—'}</div>
                  <div>First 9: {stats.first9Avg ? stats.first9Avg.toFixed(1) : '—'}</div>
                </div>
              </div>
            );
          })}
        </div>
        <div className="bg-gray-800 border border-gray-700 rounded-lg p-4 flex flex-col gap-3">
          <div className="text-sm text-gray-300 font-semibold">Tastiera lanci (tre frecce a turno)</div>
          <div className="grid grid-cols-5 gap-2">
            {[...Array(20)].map((_, idx) => {
              const val = idx + 1;
              return (
                <button
                  key={val}
                  disabled={!isMyTurn || matchEnded}
                  onClick={() => addThrow(currentPlayer, val)}
                  className="bg-gray-700 hover:bg-gray-600 rounded py-2 text-sm font-semibold disabled:opacity-50"
                >
                  {val}
                </button>
              );
            })}
            <button
              disabled={!isMyTurn || matchEnded}
              onClick={() => addThrow(currentPlayer, 0)}
              className="bg-purple-700 hover:bg-purple-600 rounded py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              Miss
            </button>
            <button
              disabled={!isMyTurn || matchEnded}
              onClick={() => addThrow(currentPlayer, 25)}
              className="bg-emerald-700 hover:bg-emerald-600 rounded py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              SBull
            </button>
            <button
              disabled={!isMyTurn || matchEnded}
              onClick={() => addThrow(currentPlayer, 50)}
              className="bg-red-700 hover:bg-red-600 rounded py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              Bull
            </button>
          </div>
          <div className="flex gap-2">
            <button
              disabled={!isMyTurn || matchEnded}
              onClick={() => setMultiplier(2)}
              className={`flex-1 rounded py-2 text-sm font-semibold ${multiplier === 2 ? 'bg-indigo-500 text-white' : 'bg-gray-700 text-white hover:bg-gray-600'}`}
            >
              D
            </button>
            <button
              disabled={!isMyTurn || matchEnded}
              onClick={() => setMultiplier(3)}
              className={`flex-1 rounded py-2 text-sm font-semibold ${multiplier === 3 ? 'bg-indigo-500 text-white' : 'bg-gray-700 text-white hover:bg-gray-600'}`}
            >
              T
            </button>
          </div>
          <div className="flex gap-2">
            <button
              className="flex-1 px-3 py-2 rounded text-sm font-semibold bg-red-700 hover:bg-red-600 disabled:bg-gray-700 disabled:text-gray-400"
              disabled={!canUndoTurn}
              onClick={handleUndo}
            >
              Annulla ultimo/turno
            </button>
          </div>
          <div className="text-xs text-gray-400">
            Moltiplicatore attivo: {multiplier === 1 ? 'S (singolo)' : multiplier === 2 ? 'D (doppio)' : 'T (triplo)'}. Dopo la pressione di un numero, torna a singolo.
          </div>
        </div>
      </div>
      <div className="text-center text-xs text-gray-400 mt-3">Room: {roomName}</div>
    </div>
  );
}
