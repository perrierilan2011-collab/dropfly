import express from "express";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket, type RawData } from "ws";
import { z } from "zod";
import {
  MAX_FILES_PER_TRANSFER_REQUEST,
  MAX_WS_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  transferErrorMessage,
  type ClientMessage,
  type RTCSignalPayload,
  type ServerMessage,
  type TransferEndReason,
  type TransferErrorCode,
} from "../../shared/protocol.js";
import { config, isAllowedOrigin } from "./config.js";
import {
  getOwnedShares,
  getShareStatus,
  isUuid,
  verifyAccessToken,
  verifySharePassword,
  SupabaseError,
} from "./supabase.js";
import { SlidingWindow } from "./rate-limit.js";

/* ───────────────────────────── runtime structures ───────────────────────────── */

interface Client {
  id: string;
  ws: WebSocket;
  ip: string;
  userId: string | null;
  accessToken: string | null;
  hostShares: Set<string>;
  watching: Set<string>;
  transfers: Set<string>;
  receiverTransferId: string | null;
  messageWindow: SlidingWindow;
  transferWindow: SlidingWindow;
  alive: boolean;
  queue: Promise<void>;
  invalidMessages: number;
  closed: boolean;
}

interface Transfer {
  id: string;
  shareId: string;
  host: Client;
  receiver: Client;
  createdAt: number;
  started: boolean;
  timer: NodeJS.Timeout;
}

const clients = new Map<string, Client>();
const hostSocketsByShare = new Map<string, Set<Client>>();
const watchersByShare = new Map<string, Set<Client>>();
const transfers = new Map<string, Transfer>();
const activeByIp = new Map<string, number>();
const connectionWindows = new Map<string, SlidingWindow>();
const authFailureWindows = new Map<string, SlidingWindow>();
const passwordWindows = new Map<string, SlidingWindow>();

const MAX_CONNECTIONS_PER_IP = 24;
const MAX_WATCHES_PER_CLIENT = 50;
const MAX_SHARES_PER_REGISTRATION = 2000;
const TRANSFER_START_TIMEOUT_MS = 45_000;

/* ───────────────────────────── validation schemas ───────────────────────────── */

const uuidSchema = z.string().uuid();

const rtcSignalSchema = z
  .object({
    description: z
      .object({
        type: z.enum(["offer", "answer", "pranswer", "rollback"]),
        sdp: z.string().max(64_000).optional(),
      })
      .optional(),
    candidate: z
      .object({
        candidate: z.string().max(8_192),
        sdpMid: z.string().max(256).nullable().optional(),
        sdpMLineIndex: z.number().int().min(0).max(512).nullable().optional(),
        usernameFragment: z.string().max(256).nullable().optional(),
      })
      .optional(),
  })
  .refine((value) => value.description || value.candidate, {
    message: "Signal needs a description or a candidate",
  });

const clientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("auth"), token: z.string().min(10).max(8192) }),
  z.object({
    type: z.literal("host:register"),
    shareIds: z.array(uuidSchema).max(MAX_SHARES_PER_REGISTRATION),
  }),
  z.object({ type: z.literal("presence:watch"), shareId: uuidSchema }),
  z.object({ type: z.literal("presence:unwatch"), shareId: uuidSchema }),
  z.object({
    type: z.literal("transfer:request"),
    requestId: uuidSchema,
    shareId: uuidSchema,
    fileIds: z
      .array(uuidSchema)
      .min(1)
      .max(MAX_FILES_PER_TRANSFER_REQUEST),
    password: z.string().max(128).optional(),
  }),
  z.object({
    type: z.literal("rtc:signal"),
    transferId: z.string().uuid(),
    data: rtcSignalSchema,
  }),
  z.object({
    type: z.literal("transfer:cancel"),
    transferId: z.string().uuid(),
    reason: z.string().max(100).optional(),
  }),
  z.object({ type: z.literal("ping") }),
]);

/* ───────────────────────────── helpers ───────────────────────────── */

function send(client: Client, message: ServerMessage): boolean {
  if (client.ws.readyState !== WebSocket.OPEN) return false;
  try {
    client.ws.send(JSON.stringify(message));
    return true;
  } catch {
    return false;
  }
}

function broadcastPresence(shareId: string): void {
  const watchers = watchersByShare.get(shareId);
  if (!watchers || watchers.size === 0) return;

  const hostCount = hostSocketsByShare.get(shareId)?.size ?? 0;
  const payload = JSON.stringify({
    type: "presence",
    shareId,
    online: hostCount > 0,
    hostCount,
  } satisfies ServerMessage);

  for (const watcher of watchers) {
    if (watcher.ws.readyState === WebSocket.OPEN) {
      try {
        watcher.ws.send(payload);
      } catch {
        /* ignore broken sockets */
      }
    }
  }
}

function sendTransferError(
  client: Client,
  code: TransferErrorCode,
  options: {
    shareId?: string;
    requestId?: string;
    transferId?: string;
    message?: string;
  } = {},
): void {
  send(client, {
    type: "transfer:error",
    code,
    message: options.message ?? transferErrorMessage(code),
    ...(options.shareId ? { shareId: options.shareId } : {}),
    ...(options.requestId ? { requestId: options.requestId } : {}),
    ...(options.transferId ? { transferId: options.transferId } : {}),
  });
}

function sendError(client: Client, code: string, message: string): void {
  send(client, { type: "error", code, message });
}

function getIp(req: import("node:http").IncomingMessage): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    // The right-most entry is the address appended by the trusted reverse
    // proxy. Taking the left-most would let a client spoof its rate-limit key.
    const chain = forwarded.split(",");
    return chain[chain.length - 1]!.trim() || "unknown";
  }
  return req.socket.remoteAddress ?? "unknown";
}

function getConnectionWindow(ip: string): SlidingWindow {
  let window = connectionWindows.get(ip);
  if (!window) {
    window = new SlidingWindow(60, 60_000);
    connectionWindows.set(ip, window);
  }
  return window;
}

function getAuthFailureWindow(ip: string): SlidingWindow {
  let window = authFailureWindows.get(ip);
  if (!window) {
    window = new SlidingWindow(20, 5 * 60_000);
    authFailureWindows.set(ip, window);
  }
  return window;
}

function getPasswordWindow(key: string): SlidingWindow {
  let window = passwordWindows.get(key);
  if (!window) {
    window = new SlidingWindow(config.passwordAttemptsPer10Min, 10 * 60_000);
    passwordWindows.set(key, window);
  }
  return window;
}

/* ───────────────────────────── transfer lifecycle ───────────────────────────── */

function endTransfer(
  transfer: Transfer,
  reason: TransferEndReason,
  notifyBoth = true,
): void {
  clearTimeout(transfer.timer);

  if (transfers.get(transfer.id) === transfer) {
    transfers.delete(transfer.id);
  }

  transfer.host.transfers.delete(transfer.id);
  transfer.receiver.transfers.delete(transfer.id);
  if (transfer.receiver.receiverTransferId === transfer.id) {
    transfer.receiver.receiverTransferId = null;
  }

  const ended: ServerMessage = {
    type: "transfer:ended",
    transferId: transfer.id,
    reason,
  };

  if (notifyBoth) {
    send(transfer.host, ended);
    send(transfer.receiver, ended);
  }
}

function removeHostShare(client: Client, shareId: string): void {
  client.hostShares.delete(shareId);
  const sockets = hostSocketsByShare.get(shareId);
  if (!sockets) return;
  sockets.delete(client);
  if (sockets.size === 0) hostSocketsByShare.delete(shareId);
  broadcastPresence(shareId);
}

function addHostShare(client: Client, shareId: string): void {
  client.hostShares.add(shareId);
  let sockets = hostSocketsByShare.get(shareId);
  if (!sockets) {
    sockets = new Set();
    hostSocketsByShare.set(shareId, sockets);
  }
  sockets.add(client);
  broadcastPresence(shareId);
}

function cleanupClient(client: Client): void {
  if (client.closed) return;
  client.closed = true;
  clients.delete(client.id);

  for (const shareId of Array.from(client.hostShares)) {
    removeHostShare(client, shareId);
  }

  for (const shareId of Array.from(client.watching)) {
    watchersByShare.get(shareId)?.delete(client);
    if (watchersByShare.get(shareId)?.size === 0) {
      watchersByShare.delete(shareId);
    }
  }
  client.watching.clear();

  for (const transferId of Array.from(client.transfers)) {
    const transfer = transfers.get(transferId);
    if (!transfer) continue;
    const isHost = transfer.host === client;
    endTransfer(transfer, isHost ? "host-offline" : "receiver-offline");
  }

  if (client.receiverTransferId) {
    const transfer = transfers.get(client.receiverTransferId);
    if (transfer) endTransfer(transfer, "receiver-offline");
  }

  const count = activeByIp.get(client.ip) ?? 0;
  if (count <= 1) activeByIp.delete(client.ip);
  else activeByIp.set(client.ip, count - 1);
}

/* ───────────────────────────── message handling ───────────────────────────── */

async function handleAuth(client: Client, token: string): Promise<void> {
  const userId = await verifyAccessToken(token);
  if (client.closed || client.ws.readyState !== WebSocket.OPEN) return;

  if (!userId) {
    const ipWindow = getAuthFailureWindow(client.ip);
    const allowed = ipWindow.hit();
    send(client, {
      type: "auth:error",
      code: "INVALID_TOKEN",
      message: "Your session is invalid or expired. Sign in again.",
    });
    if (!allowed) {
      client.ws.close(1008, "Too many authentication failures");
    }
    return;
  }

  if (client.userId && client.userId !== userId) {
    send(client, {
      type: "auth:error",
      code: "USER_MISMATCH",
      message: "This connection is already authenticated.",
    });
    return;
  }

  client.userId = userId;
  client.accessToken = token;
  send(client, { type: "auth:ok", userId, peerId: client.id });
}

async function handleHostRegister(
  client: Client,
  requestedIds: string[],
): Promise<void> {
  if (!client.userId || !client.accessToken) {
    sendError(client, "AUTH_REQUIRED", "Sign in to host shares.");
    return;
  }

  const uniqueIds = Array.from(new Set(requestedIds));
  const accepted = new Set<string>();
  const rejected: Array<{
    shareId: string;
    reason: "not-found" | "not-owner" | "expired" | "inactive" | "invalid";
  }> = [];

  const validIds = uniqueIds.filter(isUuid);
  for (const id of uniqueIds) {
    if (!isUuid(id)) rejected.push({ shareId: id, reason: "invalid" });
  }

  try {
    const owned = await getOwnedShares(
      client.accessToken,
      client.userId,
      validIds,
    );

    // The socket may have closed while Supabase was checking ownership.
    // Mutating host state after cleanup would leave a permanent ghost host.
    if (client.closed || client.ws.readyState !== WebSocket.OPEN) return;

    const now = Date.now();
    for (const id of validIds) {
      const row = owned.get(id);
      if (!row) {
        rejected.push({ shareId: id, reason: "not-owner" });
        continue;
      }
      if (row.expires_at && new Date(row.expires_at).getTime() <= now) {
        rejected.push({ shareId: id, reason: "expired" });
        continue;
      }
      if (!row.is_active) {
        rejected.push({ shareId: id, reason: "inactive" });
        continue;
      }
      accepted.add(id);
    }
  } catch (error) {
    if (error instanceof SupabaseError && error.status === 401) {
      sendError(client, "SESSION_EXPIRED", "Your session expired. Sign in again.");
    } else {
      console.error(
        "[droply-signal] host registration verification failed:",
        error instanceof Error ? error.message : error,
      );
      sendError(client, "VERIFICATION_FAILED", "Could not verify your shares.");
    }
    return;
  }

  // Remove shares that are no longer part of this host's registration.
  for (const existing of Array.from(client.hostShares)) {
    if (!accepted.has(existing)) removeHostShare(client, existing);
  }
  // Add newly available shares.
  for (const id of accepted) {
    if (!client.hostShares.has(id)) addHostShare(client, id);
  }

  send(client, {
    type: "host:registered",
    shares: Array.from(accepted),
    rejected,
  });
}

function handlePresenceWatch(client: Client, shareId: string): void {
  if (
    !client.watching.has(shareId) &&
    client.watching.size >= MAX_WATCHES_PER_CLIENT
  ) {
    sendError(client, "TOO_MANY_WATCHES", "Too many open share pages.");
    return;
  }

  client.watching.add(shareId);
  let watchers = watchersByShare.get(shareId);
  if (!watchers) {
    watchers = new Set();
    watchersByShare.set(shareId, watchers);
  }
  watchers.add(client);

  const hostCount = hostSocketsByShare.get(shareId)?.size ?? 0;
  send(client, {
    type: "presence",
    shareId,
    online: hostCount > 0,
    hostCount,
  });
}

function handlePresenceUnwatch(client: Client, shareId: string): void {
  client.watching.delete(shareId);
  const watchers = watchersByShare.get(shareId);
  if (!watchers) return;
  watchers.delete(client);
  if (watchers.size === 0) watchersByShare.delete(shareId);
}

async function handleTransferRequest(
  client: Client,
  requestId: string,
  shareId: string,
  fileIds: string[],
  password?: string,
): Promise<void> {
  const fail = (
    code: TransferErrorCode,
    options: { message?: string } = {},
  ): void => {
    sendTransferError(client, code, { shareId, requestId, ...options });
  };

  if (!client.transferWindow.hit()) {
    fail("RATE_LIMITED");
    return;
  }

  if (client.receiverTransferId) {
    fail("RECEIVER_BUSY");
    return;
  }

  let status;
  try {
    status = await getShareStatus(shareId, { fresh: true });
  } catch (error) {
    console.error(
      "[droply-signal] share status lookup failed:",
      error instanceof Error ? error.message : error,
    );
    fail("SERVER_ERROR");
    return;
  }

  if (client.closed || client.ws.readyState !== WebSocket.OPEN) return;

  if (!status.exists) {
    fail("SHARE_NOT_FOUND");
    return;
  }
  if (status.expired) {
    fail("SHARE_EXPIRED");
    return;
  }
  if (!status.is_active) {
    fail("SHARE_INACTIVE");
    return;
  }

  const availableFileIds = new Set(status.file_ids ?? []);
  if (availableFileIds.size === 0) {
    fail("SHARE_EMPTY");
    return;
  }
  if (fileIds.some((id) => !availableFileIds.has(id))) {
    fail("INVALID_REQUEST", {
      message: "One or more files are not part of this share.",
    });
    return;
  }

  if (status.requires_password) {
    if (!password) {
      fail("PASSWORD_REQUIRED");
      return;
    }

    const passwordKey = `${client.ip}:${shareId}`;
    const window = getPasswordWindow(passwordKey);
    if (!window.hit()) {
      fail("RATE_LIMITED", {
        message: "Too many password attempts. Please wait a few minutes.",
      });
      return;
    }

    let valid = false;
    try {
      valid = await verifySharePassword(shareId, password);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message.toLowerCase().includes("too many password attempts")) {
        fail("RATE_LIMITED", {
          message: "Too many password attempts. Please wait a few minutes.",
        });
      } else {
        console.error(
          "[droply-signal] password verification failed:",
          message,
        );
        fail("SERVER_ERROR");
      }
      return;
    }

    if (client.closed || client.ws.readyState !== WebSocket.OPEN) return;

    if (!valid) {
      fail("WRONG_PASSWORD");
      return;
    }
    window.reset();
  }

  // State can change while Supabase calls are in flight. Another request may
  // have started a transfer, or this socket may have closed.
  if (client.receiverTransferId) {
    fail("RECEIVER_BUSY");
    return;
  }

  const hostCandidates = Array.from(hostSocketsByShare.get(shareId) ?? [])
    .filter(
      (host) =>
        host.ws.readyState === WebSocket.OPEN &&
        host.transfers.size < config.maxTransfersPerHost,
    )
    .sort((a, b) => a.transfers.size - b.transfers.size);

  const host = hostCandidates[0];
  if (!host) {
    const anyOnline = (hostSocketsByShare.get(shareId)?.size ?? 0) > 0;
    fail(anyOnline ? "NO_HOST_CAPACITY" : "HOST_OFFLINE");
    return;
  }

  const transferId = randomUUID();
  const transfer: Transfer = {
    id: transferId,
    shareId,
    host,
    receiver: client,
    createdAt: Date.now(),
    started: false,
    timer: setTimeout(() => {
      const current = transfers.get(transferId);
      if (current && !current.started) {
        endTransfer(current, "timeout");
      }
    }, TRANSFER_START_TIMEOUT_MS),
  };

  transfers.set(transferId, transfer);
  host.transfers.add(transferId);
  client.transfers.add(transferId);
  client.receiverTransferId = transferId;

  const delivered = send(host, {
    type: "transfer:request",
    transferId,
    shareId,
    fileIds,
  });

  if (!delivered) {
    endTransfer(transfer, "host-offline", false);
    fail("HOST_OFFLINE");
    return;
  }

  send(client, { type: "transfer:accepted", transferId, requestId, shareId });
}

function handleRtcSignal(
  client: Client,
  transferId: string,
  data: RTCSignalPayload,
): void {
  const transfer = transfers.get(transferId);
  if (!transfer) {
    sendTransferError(client, "TRANSFER_NOT_FOUND", { transferId });
    return;
  }

  const isHost = transfer.host === client;
  const isReceiver = transfer.receiver === client;
  if (!isHost && !isReceiver) {
    sendTransferError(client, "FORBIDDEN", { transferId });
    return;
  }

  transfer.started = true;
  const target = isHost ? transfer.receiver : transfer.host;

  if (target.ws.readyState !== WebSocket.OPEN) {
    endTransfer(
      transfer,
      isHost ? "receiver-offline" : "host-offline",
    );
    return;
  }

  send(target, {
    type: "rtc:signal",
    transferId,
    from: client.id,
    data,
  });
}

function handleTransferCancel(
  client: Client,
  transferId: string,
  reason?: string,
): void {
  const transfer = transfers.get(transferId);
  if (!transfer) return;
  if (transfer.host !== client && transfer.receiver !== client) return;

  const normalized: TransferEndReason =
    reason === "completed"
      ? "completed"
      : reason === "failed"
        ? "failed"
        : "cancelled";
  endTransfer(transfer, normalized);
}

async function handleClientMessage(
  client: Client,
  message: ClientMessage,
): Promise<void> {
  switch (message.type) {
    case "auth":
      await handleAuth(client, message.token);
      break;
    case "host:register":
      await handleHostRegister(client, message.shareIds);
      break;
    case "presence:watch":
      handlePresenceWatch(client, message.shareId);
      break;
    case "presence:unwatch":
      handlePresenceUnwatch(client, message.shareId);
      break;
    case "transfer:request":
      await handleTransferRequest(
        client,
        message.requestId,
        message.shareId,
        message.fileIds,
        message.password,
      );
      break;
    case "rtc:signal":
      handleRtcSignal(client, message.transferId, message.data);
      break;
    case "transfer:cancel":
      handleTransferCancel(client, message.transferId, message.reason);
      break;
    case "ping":
      send(client, { type: "pong" });
      break;
  }
}

function parseClientMessage(raw: RawData): ClientMessage | null {
  let text: string;
  try {
    text = raw.toString();
  } catch {
    return null;
  }

  if (!text || text.length > MAX_WS_MESSAGE_BYTES) return null;

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }

  const parsed = clientMessageSchema.safeParse(json);
  if (!parsed.success) return null;
  return parsed.data as ClientMessage;
}

/* ───────────────────────────── HTTP + WebSocket bootstrap ───────────────────────────── */

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");

app.get("/", (_req, res) => {
  res.type("text/plain").send(
    "DROPly signaling server. File bytes never pass through this service.\n",
  );
});

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "droply-signal",
    protocol: PROTOCOL_VERSION,
    uptimeSeconds: Math.round(process.uptime()),
    peers: clients.size,
    hostedShares: hostSocketsByShare.size,
    watchedShares: watchersByShare.size,
    activeTransfers: transfers.size,
  });
});

const httpServer = createServer(app);
const wss = new WebSocketServer({
  noServer: true,
  maxPayload: MAX_WS_MESSAGE_BYTES,
  clientTracking: false,
});

httpServer.on("upgrade", (req, socket, head) => {
  if (!isAllowedOrigin(req.headers.origin)) {
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  const ip = getIp(req);

  if (!getConnectionWindow(ip).hit()) {
    socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  const active = activeByIp.get(ip) ?? 0;
  if (active >= MAX_CONNECTIONS_PER_IP) {
    socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit("connection", ws, req);
  });
});

wss.on("connection", (ws, req) => {
  const ip = getIp(req);
  activeByIp.set(ip, (activeByIp.get(ip) ?? 0) + 1);

  const client: Client = {
    id: randomUUID(),
    ws,
    ip,
    userId: null,
    accessToken: null,
    hostShares: new Set(),
    watching: new Set(),
    transfers: new Set(),
    receiverTransferId: null,
    messageWindow: new SlidingWindow(300, 10_000),
    transferWindow: new SlidingWindow(12, 60_000),
    alive: true,
    queue: Promise.resolve(),
    invalidMessages: 0,
    closed: false,
  };

  clients.set(client.id, client);
  send(client, {
    type: "hello",
    peerId: client.id,
    protocol: PROTOCOL_VERSION,
  });

  ws.on("pong", () => {
    client.alive = true;
  });

  ws.on("message", (raw) => {
    if (client.ws.readyState !== WebSocket.OPEN) return;

    if (!client.messageWindow.hit()) {
      sendError(client, "RATE_LIMITED", "Too many messages.");
      client.ws.close(1008, "Rate limited");
      return;
    }

    const message = parseClientMessage(raw);
    if (!message) {
      client.invalidMessages += 1;
      sendError(client, "INVALID_MESSAGE", "Malformed message.");
      if (client.invalidMessages >= 5) {
        client.ws.close(1008, "Too many malformed messages");
      }
      return;
    }

    client.queue = client.queue
      .then(() => handleClientMessage(client, message))
      .catch((error) => {
        console.error(
          "[droply-signal] message handler error:",
          error instanceof Error ? error.message : error,
        );
        sendError(client, "SERVER_ERROR", "Something went wrong.");
      });
  });

  ws.on("close", () => {
    cleanupClient(client);
  });

  ws.on("error", () => {
    cleanupClient(client);
  });
});

const heartbeat = setInterval(() => {
  for (const client of clients.values()) {
    if (!client.alive) {
      client.ws.terminate();
      continue;
    }
    client.alive = false;
    try {
      client.ws.ping();
    } catch {
      client.ws.terminate();
    }
  }
}, 25_000);
heartbeat.unref?.();

const cleanupTimer = setInterval(() => {
  // Drop rate-limit windows that have fully expired.
  for (const [ip, window] of connectionWindows) {
    if (window.count === 0) connectionWindows.delete(ip);
  }
  for (const [ip, window] of authFailureWindows) {
    if (window.count === 0) authFailureWindows.delete(ip);
  }
  for (const [key, window] of passwordWindows) {
    if (window.count === 0) passwordWindows.delete(key);
  }
  for (const [ip, count] of activeByIp) {
    if (count <= 0) activeByIp.delete(ip);
  }
}, 120_000);
cleanupTimer.unref?.();

httpServer.listen(config.port, () => {
  console.log(
    `[droply-signal] listening on :${config.port} (${config.nodeEnv}) — ` +
      `presence & WebRTC signaling only, no file data`,
  );
});

function shutdown(signal: string): void {
  console.log(`[droply-signal] ${signal} received, shutting down…`);
  clearInterval(heartbeat);
  clearInterval(cleanupTimer);

  for (const transfer of Array.from(transfers.values())) {
    endTransfer(transfer, "server-shutdown");
  }

  for (const client of clients.values()) {
    try {
      client.ws.close(1012, "Server restarting");
    } catch {
      /* ignore */
    }
  }

  httpServer.close(() => {
    process.exit(0);
  });

  setTimeout(() => process.exit(0), 5000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

process.on("unhandledRejection", (reason) => {
  console.error("[droply-signal] unhandled rejection:", reason);
});
process.on("uncaughtException", (error) => {
  console.error("[droply-signal] uncaught exception:", error);
});
