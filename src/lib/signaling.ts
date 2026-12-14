import type {
  ClientMessage,
  ServerMessage,
} from "@shared/protocol";
import { sleep } from "./utils";

export type SignalingStatus =
  | "idle"
  | "connecting"
  | "ready"
  | "reconnecting"
  | "auth-error"
  | "closed";

type StatusListener = (status: SignalingStatus, detail?: string) => void;
type MessageListener = (message: ServerMessage) => void;

export interface SignalingClientOptions {
  url: string;
  /** Provide for hosts. Anonymous recipients can omit it. */
  getToken?: () => Promise<string | null>;
}

/**
 * Reconnecting WebSocket client for DROPly signaling.
 * - auth is sent as a message (never in the URL)
 * - presence watches survive reconnects
 * - a watchdog closes zombie connections so the server's presence stays honest
 */
export class SignalingClient {
  private readonly url: string;
  private readonly getToken?: () => Promise<string | null>;

  private ws: WebSocket | null = null;
  private status: SignalingStatus = "idle";
  private statusDetail: string | undefined;
  private manualClose = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private watchdogTimer: number | null = null;
  private lastActivity = 0;
  private authResolved = false;

  private readonly watched = new Set<string>();
  private readonly statusListeners = new Set<StatusListener>();
  private readonly messageListeners = new Set<MessageListener>();

  peerId: string | null = null;

  constructor(options: SignalingClientOptions) {
    this.url = options.url;
    this.getToken = options.getToken;
  }

  get currentStatus(): SignalingStatus {
    return this.status;
  }

  get isReady(): boolean {
    return this.status === "ready";
  }

  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.status, this.statusDetail);
    return () => this.statusListeners.delete(listener);
  }

  onMessage(listener: MessageListener): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  connect(): void {
    if (typeof window === "undefined") return;
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.manualClose = false;
    this.clearReconnectTimer();
    this.setStatus(
      this.reconnectAttempts > 0 ? "reconnecting" : "connecting",
    );

    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url);
    } catch (error) {
      this.setStatus(
        "reconnecting",
        error instanceof Error ? error.message : "Could not open socket",
      );
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;
    this.authResolved = false;
    this.lastActivity = Date.now();

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.lastActivity = Date.now();
      this.startWatchdog();
      if (this.getToken) {
        void this.sendAuth();
      } else {
        this.authResolved = true;
        this.handleReady();
      }
    };

    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      this.lastActivity = Date.now();

      let message: ServerMessage;
      try {
        message = JSON.parse(String(event.data)) as ServerMessage;
      } catch {
        return;
      }
      this.handleMessage(message);
    };

    socket.onerror = () => {
      if (this.ws !== socket) return;
      this.setStatus(this.status === "ready" ? "reconnecting" : "connecting");
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.stopWatchdog();
      this.peerId = null;
      this.authResolved = false;

      for (const listener of this.messageListeners) {
        // Give consumers a chance to reflect transport loss in the UI.
        listener({ type: "error", code: "SOCKET_CLOSED", message: "Signaling disconnected" });
      }

      if (this.manualClose) {
        this.setStatus("closed");
        return;
      }
      this.setStatus("reconnecting", "Signaling disconnected");
      this.scheduleReconnect();
    };
  }

  disconnect(): void {
    this.manualClose = true;
    this.clearReconnectTimer();
    this.stopWatchdog();
    const socket = this.ws;
    this.ws = null;
    if (socket) {
      try {
        socket.close(1000, "Client closed");
      } catch {
        /* ignore */
      }
    }
    this.setStatus("closed");
  }

  /** Force a fresh socket, keeping watches. Useful after a token refresh. */
  reconnect(): void {
    this.clearReconnectTimer();
    const socket = this.ws;
    this.ws = null;
    if (socket) {
      try {
        socket.close(4000, "Reconnecting");
      } catch {
        /* ignore */
      }
    }
    this.setStatus("reconnecting");
    this.scheduleReconnect(0);
  }

  send(message: ClientMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  watch(shareId: string): void {
    if (this.watched.has(shareId)) return;
    this.watched.add(shareId);
    if (this.status === "ready") {
      this.send({ type: "presence:watch", shareId });
    }
  }

  unwatch(shareId: string): void {
    if (!this.watched.has(shareId)) return;
    this.watched.delete(shareId);
    if (this.status === "ready") {
      this.send({ type: "presence:unwatch", shareId });
    }
  }

  private async sendAuth(): Promise<void> {
    if (!this.getToken) return;
    let token: string | null = null;
    try {
      token = await this.getToken();
    } catch {
      token = null;
    }

    if (!token) {
      this.authResolved = false;
      this.setStatus("auth-error", "No active session");
      // Try again later; the Supabase session may refresh.
      this.closeForRetry();
      return;
    }

    if (!this.send({ type: "auth", token })) {
      this.closeForRetry();
    }
  }

  /** Discard the current socket but keep the client reconnecting. */
  private closeForRetry(): void {
    const socket = this.ws;
    this.ws = null;
    if (socket) {
      try {
        socket.close(4002, "Authentication retry");
      } catch {
        /* ignore */
      }
    }
    this.scheduleReconnect();
  }

  private handleMessage(message: ServerMessage): void {
    switch (message.type) {
      case "hello":
        this.peerId = message.peerId;
        break;
      case "auth:ok":
        this.authResolved = true;
        this.handleReady();
        break;
      case "auth:error":
        this.authResolved = false;
        this.setStatus("auth-error", message.message);
        // Supabase may be able to refresh the session; retry with a fresh socket.
        this.closeForRetry();
        break;
      default:
        break;
    }

    for (const listener of this.messageListeners) {
      listener(message);
    }
  }

  private handleReady(): void {
    this.reconnectAttempts = 0;
    this.setStatus("ready");
    for (const shareId of this.watched) {
      this.send({ type: "presence:watch", shareId });
    }
  }

  private setStatus(status: SignalingStatus, detail?: string): void {
    const changed =
      status !== this.status || detail !== this.statusDetail;
    this.status = status;
    this.statusDetail = detail;

    if (status === "ready" && !this.authResolved && this.getToken) {
      // Auth success path calls handleMessage → setStatus("ready") after setting authResolved.
      return;
    }
    if (status === "ready") {
      this.reconnectAttempts = 0;
    }

    if (changed) {
      for (const listener of this.statusListeners) listener(status, detail);
    }
  }

  private scheduleReconnect(delayOverride?: number): void {
    if (this.manualClose) return;
    if (this.reconnectTimer !== null) return;

    this.reconnectAttempts += 1;
    const base = delayOverride ?? Math.min(1000 * 2 ** (this.reconnectAttempts - 1), 15_000);
    const jitter = Math.floor(Math.random() * 400);
    const delay = base + jitter;

    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualClose) this.connect();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private startWatchdog(): void {
    this.stopWatchdog();
    this.watchdogTimer = window.setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - this.lastActivity > 55_000) {
        try {
          this.ws.close(4001, "Watchdog timeout");
        } catch {
          /* ignore */
        }
        return;
      }
      this.send({ type: "ping" });
    }, 20_000);
  }

  private stopWatchdog(): void {
    if (this.watchdogTimer !== null) {
      window.clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }
}

/** Backoff helper shared by transfer retry logic. */
export async function transferRetryDelay(
  attempt: number,
  signal: AbortSignal,
): Promise<void> {
  const delay = Math.min(1500 * 1.6 ** Math.max(attempt - 1, 0), 12_000);
  await sleep(delay + Math.random() * 300, signal);
}
