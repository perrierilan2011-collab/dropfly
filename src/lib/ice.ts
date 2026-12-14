import { env } from "./env";

/**
 * STUN is enough for most home networks. TURN is optional and only needed when
 * both peers sit behind restrictive NATs / corporate firewalls. Configure it in
 * .env if your recipients often fail to connect; never required for the app to
 * run.
 */
export function getIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ];

  if (env.turn) {
    servers.push({
      urls: env.turn.urls,
      username: env.turn.username,
      credential: env.turn.credential,
    });
  }

  return servers;
}

export function createPeerConnection(): RTCPeerConnection {
  return new RTCPeerConnection({
    iceServers: getIceServers(),
    bundlePolicy: "max-bundle",
    rtcpMuxPolicy: "require",
    iceCandidatePoolSize: 0,
  });
}

export const TRANSFER_CHUNK_SIZE = 64 * 1024;
export const BUFFER_HIGH_WATER = 8 * 1024 * 1024;
export const BUFFER_LOW_WATER = 1 * 1024 * 1024;
export const CONNECT_TIMEOUT_MS = 30_000;
export const STALL_TIMEOUT_MS = 45_000;
