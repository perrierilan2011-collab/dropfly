/**
 * DROPly signaling protocol.
 *
 * Shared by the browser and the signaling server. File bytes NEVER travel
 * through these messages — only SDP/ICE signaling, presence and control.
 */

export const PROTOCOL_VERSION = 2;

/**
 * Maximum number of files a recipient requests in one WebRTC session.
 * Larger selections are transferred in sequential batches, which keeps every
 * signaling message below the WebSocket payload limit and avoids giant
 * DataChannel control frames.
 */
export const MAX_FILES_PER_TRANSFER_REQUEST = 500;

export type RTCSessionDescriptionPayload = {
  type: "offer" | "answer" | "pranswer" | "rollback";
  sdp?: string;
};

export type RTCIceCandidatePayload = {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
};

export type RTCSignalPayload = {
  description?: RTCSessionDescriptionPayload;
  candidate?: RTCIceCandidatePayload;
};

export type HostRegistrationRejection = {
  shareId: string;
  reason:
    | "not-found"
    | "not-owner"
    | "expired"
    | "inactive"
    | "invalid";
};

/* ───────────────────────────── client → server ───────────────────────────── */

export type ClientMessage =
  | { type: "auth"; token: string }
  | { type: "host:register"; shareIds: string[] }
  | { type: "presence:watch"; shareId: string }
  | { type: "presence:unwatch"; shareId: string }
  | {
      type: "transfer:request";
      /** Client-generated id echoed on acceptance/error so retries never mix up. */
      requestId: string;
      shareId: string;
      fileIds: string[];
      password?: string;
    }
  | { type: "rtc:signal"; transferId: string; data: RTCSignalPayload }
  | { type: "transfer:cancel"; transferId: string; reason?: string }
  | { type: "ping" };

/* ───────────────────────────── server → client ───────────────────────────── */

export type TransferErrorCode =
  | "SHARE_NOT_FOUND"
  | "SHARE_INACTIVE"
  | "SHARE_EXPIRED"
  | "SHARE_EMPTY"
  | "PASSWORD_REQUIRED"
  | "WRONG_PASSWORD"
  | "HOST_OFFLINE"
  | "NO_HOST_CAPACITY"
  | "RECEIVER_BUSY"
  | "INVALID_REQUEST"
  | "RATE_LIMITED"
  | "TRANSFER_NOT_FOUND"
  | "FORBIDDEN"
  | "SERVER_ERROR";

export type ServerMessage =
  | { type: "hello"; peerId: string; protocol: number }
  | { type: "auth:ok"; userId: string; peerId: string }
  | { type: "auth:error"; code: string; message: string }
  | {
      type: "host:registered";
      shares: string[];
      rejected: HostRegistrationRejection[];
    }
  | { type: "presence"; shareId: string; online: boolean; hostCount: number }
  | {
      type: "transfer:request";
      transferId: string;
      shareId: string;
      fileIds: string[];
    }
  | {
      type: "transfer:accepted";
      transferId: string;
      requestId: string;
      shareId: string;
    }
  | {
      type: "transfer:error";
      shareId?: string;
      requestId?: string;
      transferId?: string;
      code: TransferErrorCode;
      message: string;
    }
  | {
      type: "rtc:signal";
      transferId: string;
      from: string;
      data: RTCSignalPayload;
    }
  | { type: "transfer:ended"; transferId: string; reason: string }
  | { type: "error"; code: string; message: string }
  | { type: "pong" };

export type TransferEndReason =
  | "completed"
  | "cancelled"
  | "host-offline"
  | "receiver-offline"
  | "timeout"
  | "failed"
  | "server-shutdown";

export const MAX_WS_MESSAGE_BYTES = 64 * 1024;

/** Human-readable messages used by both ends. */
export function transferErrorMessage(code: TransferErrorCode): string {
  switch (code) {
    case "SHARE_NOT_FOUND":
      return "This share no longer exists.";
    case "SHARE_INACTIVE":
      return "The owner has paused this share.";
    case "SHARE_EXPIRED":
      return "This share has expired.";
    case "SHARE_EMPTY":
      return "This share has no files.";
    case "PASSWORD_REQUIRED":
      return "This share is password protected.";
    case "WRONG_PASSWORD":
      return "Incorrect password.";
    case "HOST_OFFLINE":
      return "The host is offline. The download will resume when they reconnect.";
    case "NO_HOST_CAPACITY":
      return "The host is busy with other transfers. Try again in a moment.";
    case "RECEIVER_BUSY":
      return "A transfer is already running in this tab.";
    case "INVALID_REQUEST":
      return "Invalid transfer request.";
    case "RATE_LIMITED":
      return "Too many requests. Please wait a moment.";
    case "TRANSFER_NOT_FOUND":
      return "This transfer is no longer active.";
    case "FORBIDDEN":
      return "You are not allowed to do that.";
    case "SERVER_ERROR":
      return "The signaling server had a problem. Please try again.";
    default:
      return "The transfer failed. Please try again.";
  }
}
