import React, { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import { resolveSignalingUrl } from '../utils/resolveSignalingUrl';
import { getIceServers, getIcePolicy } from '../utils/iceConfig';

const SIGNALING_URL = resolveSignalingUrl();
const STUN_SERVERS = getIceServers();
const ICE_POLICY = getIcePolicy();

const socket = io(SIGNALING_URL, {
  path: '/socket.io',
  transports: ['websocket', 'polling'],
  auth: { token: localStorage.getItem('token') }
});

export default function VideoRoomCustom({ user }) {
  const { roomName } = useParams();
  const [searchParams] = useSearchParams();
  const role = searchParams.get('role'); // 'player1', 'player2', 'arbitro', 'spettatore'
  const nickname = searchParams.get('nickname');

  const localVideo = useRef();
  const remoteVideos = useRef({});
  const [remoteStreams, setRemoteStreams] = useState({}); // { peerId: MediaStream }
  const [peers, setPeers] = useState({}); // { peerId: RTCPeerConnection }

  useEffect(() => {
    let localStream = null;
    const peerConnections = {};

    // Ottieni la webcam solo se sei player1 o player2
    const getMedia = async () => {
      if (role === 'player1' || role === 'player2') {
        localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (localVideo.current) localVideo.current.srcObject = localStream;
      }
    };

    getMedia().then(() => {
      socket.emit('join', { room: roomName, role, nickname });
    });

    // Quando un nuovo peer entra
    socket.on('peer-joined', ({ id: peerId, role: peerRole, nickname: peerNick }) => {
      if (peerId === socket.id) return;
      // Crea una nuova connessione
      const pc = new RTCPeerConnection({ iceServers: STUN_SERVERS, iceTransportPolicy: ICE_POLICY, bundlePolicy: 'max-bundle' });
      peerConnections[peerId] = pc;

      // Se sei player, aggiungi i tuoi stream
      if (localStream) {
        localStream.getTracks().forEach(track => pc.addTrack(track, localStream));
      }

      // Quando ricevi un track remoto
      pc.ontrack = (event) => {
        setRemoteStreams(prev => ({
          ...prev,
          [peerId]: event.streams[0]
        }));
      };

      // ICE candidate
      pc.onicecandidate = (event) => {
        if (event.candidate) {
          socket.emit('signal', { room: roomName, data: { to: peerId, candidate: event.candidate } });
        }
      };
      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'failed') {
          try { pc.restartIce(); } catch { /* ignore */ }
        }
      };

      // Se sei tu che hai visto il peer, crea l'offerta
      pc.createOffer().then(offer => {
        pc.setLocalDescription(offer);
        socket.emit('signal', { room: roomName, data: { to: peerId, sdp: offer } });
      });

      setPeers(prev => ({ ...prev, [peerId]: pc }));
    });

    // Quando ricevi un segnale
    socket.on('signal', async ({ from, data }) => {
      let pc = peerConnections[from];
      if (!pc) {
        pc = new RTCPeerConnection({ iceServers: STUN_SERVERS, iceTransportPolicy: ICE_POLICY, bundlePolicy: 'max-bundle' });
        peerConnections[from] = pc;

        // Se sei player, aggiungi i tuoi stream
        if (localStream) {
          localStream.getTracks().forEach(track => pc.addTrack(track, localStream));
        }

        pc.ontrack = (event) => {
          setRemoteStreams(prev => ({
            ...prev,
            [from]: event.streams[0]
          }));
        };

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            socket.emit('signal', { room: roomName, data: { to: from, candidate: event.candidate } });
          }
        };
      }

      if (data.sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        if (data.sdp.type === 'offer') {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit('signal', { room: roomName, data: { to: from, sdp: answer } });
        }
      }
      if (data.candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
      }
      setPeers({ ...peerConnections });
    });

    // Quando un peer lascia
    socket.on('peer-left', ({ id: peerId }) => {
      if (peerConnections[peerId]) {
        peerConnections[peerId].close();
        delete peerConnections[peerId];
      }
      setRemoteStreams(prev => {
        const copy = { ...prev };
        delete copy[peerId];
        return copy;
      });
      setPeers({ ...peerConnections });
    });

    return () => {
      Object.values(peerConnections).forEach(pc => pc.close());
      socket.disconnect();
    };
    // eslint-disable-next-line
  }, [roomName, role, nickname]);

  // Render
  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-gray-100">
      <h2 className="text-xl font-bold mb-4">Stanza Video: {roomName} ({role})</h2>
      <div className="flex gap-4 flex-wrap">
        {(role === 'player1' || role === 'player2') && (
          <video ref={localVideo} autoPlay muted playsInline style={{ width: 300, borderRadius: 8 }} />
        )}
        {Object.entries(remoteStreams).map(([peerId, stream]) => (
          <video
            key={peerId}
            ref={el => { if (el) el.srcObject = stream; remoteVideos.current[peerId] = el; }}
            autoPlay
            playsInline
            style={{ width: 300, borderRadius: 8 }}
          />
        ))}
      </div>
      {role === 'arbitro' && (
        <div className="mt-4">
          {/* Qui i controlli per segnare punti/vittorie */}
          <button className="bg-blue-500 text-white px-4 py-2 rounded">Segna Punto</button>
        </div>
      )}
      {role === 'spettatore' && (
        <div className="mt-4 text-gray-500">Sei spettatore: puoi solo guardare.</div>
      )}
    </div>
  );
}
