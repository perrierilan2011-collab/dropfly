import {
  MAX_FILES_PER_TRANSFER_REQUEST,
  transferErrorMessage,
  type RTCSignalPayload,
  type ServerMessage,
} from "@shared/protocol";
import { getPublicShare, recordDownload } from "./api";
import { CONNECT_TIMEOUT_MS, STALL_TIMEOUT_MS, createPeerConnection } from "./ice";
import type { PublicShare, PublicShareFile } from "./database.types";
import type { SignalingClient, SignalingStatus } from "./signaling";
import { parseHostMessage, receiverControl } from "./transfer-protocol";
import { formatBytes } from "./format";
import { isAbortError, randomId, safeFileName } from "./utils";

/* ───────────────────────────── public types ───────────────────────────── */

export type TransferPhase =
  | "idle"
  | "requesting"
  | "connecting"
  | "transferring"
  | "reconnecting"
  | "waiting-host"
  | "completed"
  | "cancelled"
  | "error";

export type FileTransferStatus = "pending" | "transferring" | "done" | "error";

export interface FileTransferState {
  fileId: string;
  name: string;
  relativePath: string | null;
  size: number;
  transferred: number;
  status: FileTransferStatus;
}

export interface TransferSnapshot {
  phase: TransferPhase;
  files: FileTransferState[];
  currentFileId: string | null;
  totalBytes: number;
  transferredBytes: number;
  speed: number;
  etaSeconds: number;
  attempt: number;
  hostOnline: boolean | null;
  error: string | null;
  errorCode: string | null;
  message: string;
}

export type TransferDestination =
  | { kind: "buffer" }
  | { kind: "file"; handle: FileSystemFileHandle }
  | { kind: "directory"; handle: FileSystemDirectoryHandle; preservePaths: boolean };

export interface ReceiverTransferOptions {
  share: PublicShare;
  fileIds: string[];
  password: string | null;
  signaling: SignalingClient;
  destination: TransferDestination;
  onUpdate?: (snapshot: TransferSnapshot) => void;
  onFileComplete?: (file: PublicShareFile) => void;
  onComplete?: (summary: { files: number; bytes: number }) => void;
  onUnavailable?: (code: string) => void;
}

interface PickerWindow extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<FileSystemFileHandle>;
  showDirectoryPicker?: (options?: {
    mode?: "read" | "readwrite";
    id?: string;
  }) => Promise<FileSystemDirectoryHandle>;
}

/* ───────────────────────────── destination pickers ───────────────────────────── */

export function supportsStreamToDisk(): boolean {
  return (
    typeof window !== "undefined" &&
    "showSaveFilePicker" in window &&
    "showDirectoryPicker" in window
  );
}

export async function chooseSaveFile(
  suggestedName: string,
): Promise<FileSystemFileHandle | null> {
  const picker = (window as PickerWindow).showSaveFilePicker;
  if (!picker) return null;
  try {
    return await picker({ suggestedName: safeFileName(suggestedName) });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
}

export async function chooseSaveDirectory(): Promise<FileSystemDirectoryHandle | null> {
  const picker = (window as PickerWindow).showDirectoryPicker;
  if (!picker) return null;
  try {
    return await picker({ mode: "readwrite", id: "droply-downloads" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = safeFileName(filename);
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Keep the URL alive long enough for the browser to start writing the file.
  window.setTimeout(() => URL.revokeObjectURL(url), 120_000);
}

/* ───────────────────────────── path helpers ───────────────────────────── */

function sanitizeSegments(path: string | null, fallbackName: string): string[] {
  const raw = (path ?? "").split(/[\\/]+/).filter(Boolean);
  const segments: string[] = [];
  for (const part of raw) {
    const cleaned = part.replace(/[\u0000-\u001f\u007f]/g, "").trim();
    if (!cleaned || cleaned === "." || cleaned === "..") continue;
    segments.push(safeFileName(cleaned));
  }
  if (segments.length === 0) segments.push(safeFileName(fallbackName));
  return segments;
}

function addSuffixToName(name: string, suffix: number): string {
  const dot = name.lastIndexOf(".");
  if (dot > 0) return `${name.slice(0, dot)} (${suffix})${name.slice(dot)}`;
  return `${name} (${suffix})`;
}

async function resolveTargetFileHandle(
  root: FileSystemDirectoryHandle,
  segments: string[],
): Promise<FileSystemFileHandle> {
  let directory = root;
  for (let i = 0; i < segments.length - 1; i += 1) {
    directory = await directory.getDirectoryHandle(segments[i]!, { create: true });
  }
  return directory.getFileHandle(segments[segments.length - 1]!, { create: true });
}

/* ───────────────────────────── internal state ───────────────────────────── */

interface FileRuntime {
  meta: PublicShareFile;
  offset: number;
  parts: BlobPart[];
  status: FileTransferStatus;
  recorded: boolean;
  targetPath: string[];
  targetHandle?: FileSystemFileHandle;
}

interface AttemptState {
  token: number;
  requestId: string;
  transferId: string | null;
  /** File ids in the order requested from the host for this batch. */
  requestedIds: string[];
  pc: RTCPeerConnection | null;
  dc: RTCDataChannel | null;
  channelOpen: boolean;
  remoteSet: boolean;
  remoteDescriptionSet: boolean;
  pendingCandidates: RTCIceCandidateInit[];
  currentFileId: string | null;
  receivingBinary: boolean;
  writable: FileSystemWritableFileStream | null;
  bytesAtAttemptStart: number;
  lastProgressAt: number;
  acceptedDeadline: number;
  offerDeadline: number;
  channelDeadline: number;
  progressSentAt: number;
  progressSentBytes: number;
}

const ACCEPT_TIMEOUT_MS = 20_000;
const OFFER_TIMEOUT_MS = 25_000;
const PROGRESS_INTERVAL_MS = 250;
const PROGRESS_BYTES_INTERVAL = 2 * 1024 * 1024;
const MAX_CONNECTION_FAILURES = 6;

function messageForPhase(phase: TransferPhase, hostOnline: boolean | null): string {
  switch (phase) {
    case "idle":
      return "Ready";
    case "requesting":
      return "Contacting the host…";
    case "connecting":
      return "Establishing a direct connection…";
    case "transferring":
      return "Downloading directly from the host";
    case "reconnecting":
      return hostOnline === false
        ? "Host offline — waiting for them to reconnect"
        : "Connection interrupted — resuming…";
    case "waiting-host":
      return "Host offline — waiting for them to reconnect";
    case "completed":
      return "Download complete";
    case "cancelled":
      return "Transfer cancelled";
    case "error":
      return "Transfer failed";
  }
}

/* ───────────────────────────── receiver transfer ───────────────────────────── */

export class ReceiverTransfer {
  private readonly opts: ReceiverTransferOptions;
  private readonly transferKey = randomId();

  private readonly files: FileRuntime[];
  private phase: TransferPhase = "idle";
  private error: string | null = null;
  private errorCode: string | null = null;
  private hostOnline: boolean | null = null;
  private attemptCount = 0;
  private connectionFailures = 0;
  private attempt: AttemptState | null = null;
  private attemptCounter = 0;
  private retryTimer: number | null = null;
  private tickTimer: number | null = null;
  private finished = false;
  private incomingQueue: Promise<void> = Promise.resolve();
  private teardownPromise: Promise<void> = Promise.resolve();
  private readonly recordPromises: Array<Promise<unknown>> = [];
  private speedSamples: Array<{ time: number; bytes: number }> = [];
  private lastEmit = 0;
  private lastEmittedPhase: TransferPhase | null = null;
  private readonly unsubscribeMessage: () => void;
  private readonly unsubscribeStatus: () => void;

  constructor(options: ReceiverTransferOptions) {
    this.opts = options;

    const wanted = new Set(options.fileIds);
    const selectedFiles = options.share.files
      .filter((file) => wanted.has(file.id))
      .sort((a, b) => a.position - b.position);

    if (selectedFiles.length === 0) {
      throw new Error("No files selected for download.");
    }
    if (options.destination.kind === "file" && selectedFiles.length > 1) {
      throw new Error("A single-file destination can only receive one file.");
    }

    // Pre-compute unique destination paths for folder / save-file destinations.
    const preservePaths =
      options.destination.kind === "directory" && options.destination.preservePaths;
    const used = new Set<string>();

    this.files = selectedFiles.map((meta) => {
      let segments: string[];
      if (options.destination.kind === "file") {
        segments = [safeFileName(meta.name)];
      } else if (preservePaths) {
        segments = sanitizeSegments(meta.relative_path ?? meta.name, meta.name);
      } else {
        segments = [safeFileName(meta.name)];
      }

      let candidate = segments.join("/");
      let counter = 2;
      while (used.has(candidate.toLowerCase())) {
        const renamed = [...segments];
        renamed[renamed.length - 1] = addSuffixToName(
          renamed[renamed.length - 1]!,
          counter,
        );
        segments = renamed;
        candidate = segments.join("/");
        counter += 1;
      }
      used.add(candidate.toLowerCase());

      return {
        meta,
        offset: 0,
        parts: [],
        status: "pending" as FileTransferStatus,
        recorded: false,
        targetPath: segments,
      };
    });

    this.unsubscribeMessage = options.signaling.onMessage((message) =>
      this.handleServerMessage(message),
    );
    this.unsubscribeStatus = options.signaling.onStatus((status) =>
      this.handleStatusChange(status),
    );

    if (options.signaling.isReady) {
      options.signaling.watch(options.share.id);
    }
    this.tickTimer = window.setInterval(() => this.tick(), 500);
    this.emit(true);
  }

  get snapshot(): TransferSnapshot {
    return this.buildSnapshot();
  }

  start(): void {
    if (this.finished || this.phase !== "idle") return;
    this.phase = "waiting-host";
    this.emit(true);

    // Ensure the server sends us a fresh presence snapshot even if the page
    // was already watching this share before the job started.
    this.opts.signaling.watch(this.opts.share.id);
    if (this.opts.signaling.isReady) {
      this.opts.signaling.send({
        type: "presence:watch",
        shareId: this.opts.share.id,
      });
      this.maybeStartAttempt(0);
    }
  }

  /** User-initiated cancel. */
  cancel(): void {
    if (this.finished) return;
    this.finished = true;
    this.phase = "cancelled";
    this.clearRetryTimer();
    this.stopTickTimer();
    this.detach();
    const attempt = this.attempt;
    this.attempt = null;
    if (attempt?.transferId) {
      this.opts.signaling.send({
        type: "transfer:cancel",
        transferId: attempt.transferId,
        reason: "cancelled",
      });
    }
    this.teardownPromise = this.teardownAttempt(attempt, {
      abortWritable: true,
      sendCancel: false,
    });
    this.emit(true);
  }

  /** Stop silently (component unmount / navigation). */
  destroy(): void {
    if (this.finished) return;
    this.finished = true;
    this.phase = "cancelled";
    this.clearRetryTimer();
    this.stopTickTimer();
    this.detach();
    const attempt = this.attempt;
    this.attempt = null;
    if (attempt?.transferId) {
      this.opts.signaling.send({
        type: "transfer:cancel",
        transferId: attempt.transferId,
        reason: "cancelled",
      });
    }
    this.teardownPromise = this.teardownAttempt(attempt, {
      abortWritable: true,
      sendCancel: false,
    });
  }

  /* ───────────────────────────── signaling events ───────────────────────────── */

  private handleStatusChange(status: SignalingStatus): void {
    if (this.finished) return;

    if (status === "ready") {
      this.opts.signaling.watch(this.opts.share.id);
      if (!this.attempt && (this.phase === "waiting-host" || this.phase === "reconnecting")) {
        this.maybeStartAttempt(0);
      }
      return;
    }

    // Socket lost: handshakes that have not opened a DataChannel cannot
    // continue. An already-open DataChannel keeps transferring.
    if (this.attempt && !this.attempt.channelOpen) {
      this.handleInterruption("signaling-lost");
    } else if (
      !this.attempt &&
      (this.phase === "waiting-host" || this.phase === "reconnecting")
    ) {
      this.phase = this.hostOnline === false ? "waiting-host" : "reconnecting";
      this.emit(true);
    }
  }

  private handleServerMessage(message: ServerMessage): void {
    if (this.finished) return;

    switch (message.type) {
      case "presence": {
        if (message.shareId !== this.opts.share.id) return;
        const wasOnline = this.hostOnline;
        this.hostOnline = message.online;

        if (!message.online) {
          if (this.attempt) this.handleInterruption("host-offline");
          if (!this.finished && !this.attempt) {
            this.phase = "waiting-host";
            this.emit(true);
          }
        } else if (wasOnline !== true && !this.attempt) {
          // Host just came online (or we got our first snapshot).
          if (this.phase === "waiting-host" || this.phase === "reconnecting") {
            this.maybeStartAttempt(250);
          }
        } else {
          this.emit(true);
        }
        break;
      }

      case "transfer:accepted": {
        const attempt = this.attempt;
        if (
          !attempt ||
          message.requestId !== attempt.requestId ||
          message.shareId !== this.opts.share.id ||
          attempt.transferId
        ) {
          // Stale acceptance from an attempt we already abandoned.
          this.opts.signaling.send({
            type: "transfer:cancel",
            transferId: message.transferId,
            reason: "cancelled",
          });
          break;
        }

        attempt.transferId = message.transferId;
        attempt.offerDeadline = Date.now() + OFFER_TIMEOUT_MS;
        this.phase = "connecting";
        this.emit(true);
        break;
      }

      case "transfer:error": {
        const attempt = this.attempt;

        // Errors tied to an active transfer (e.g. TRANSFER_NOT_FOUND).
        if (message.transferId) {
          if (attempt?.transferId === message.transferId) {
            this.handleTransferError(message.code, message.message);
          }
          break;
        }

        if (message.requestId) {
          // A delayed response for an older request must never affect the
          // current attempt.
          if (!attempt || attempt.requestId !== message.requestId) break;
          this.handleTransferError(message.code, message.message);
          break;
        }

        // Defensive fallback for request-level errors without a requestId:
        // only apply while the current attempt is still waiting to be accepted.
        if (!attempt || attempt.transferId) break;
        if (message.shareId && message.shareId !== this.opts.share.id) break;
        this.handleTransferError(message.code, message.message);
        break;
      }

      case "rtc:signal": {
        const attempt = this.attempt;
        if (!attempt || attempt.transferId !== message.transferId) return;
        void this.handleRtcSignal(attempt, message.data);
        break;
      }

      case "transfer:ended": {
        const attempt = this.attempt;
        if (!attempt || attempt.transferId !== message.transferId) return;
        if (message.reason === "host-offline") {
          this.handleInterruption("host-offline");
          break;
        }
        // timeout / failed / receiver-offline / remote-completed: retry from offset.
        this.handleInterruption(message.reason || "ended");
        break;
      }

      default:
        break;
    }
  }

  /* ───────────────────────────── attempt lifecycle ───────────────────────────── */

  private maybeStartAttempt(delayMs: number): void {
    if (this.finished || this.attempt) return;
    if (this.phase === "completed" || this.phase === "cancelled" || this.phase === "error") {
      return;
    }

    if (!this.opts.signaling.isReady) {
      this.phase = this.hostOnline === false ? "waiting-host" : "reconnecting";
      this.emit(true);
      return;
    }

    if (this.hostOnline !== true) {
      this.phase = "waiting-host";
      this.emit(true);
      return;
    }

    this.clearRetryTimer();
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      void this.startAttempt();
    }, delayMs);
  }

  private remainingFiles(): FileRuntime[] {
    return this.files.filter((file) => file.status !== "done");
  }

  private async startAttempt(): Promise<void> {
    if (this.finished || this.attempt) return;

    // Never open a new DataChannel / writable while the previous one is
    // still being torn down.
    await this.teardownPromise.catch(() => undefined);
    if (this.finished || this.attempt) return;

    const remaining = this.remainingFiles();
    if (remaining.length === 0) {
      await this.finish();
      return;
    }

    if (!this.opts.signaling.isReady || this.hostOnline !== true) {
      this.phase = this.hostOnline === false ? "waiting-host" : "reconnecting";
      this.emit(true);
      return;
    }

    // Selections can contain up to 10,000 files. Request them in bounded
    // batches so signaling messages and DataChannel handshakes stay small.
    const batch = remaining.slice(0, MAX_FILES_PER_TRANSFER_REQUEST);

    this.attemptCount += 1;
    const token = ++this.attemptCounter;
    const requestId = randomId();
    const now = Date.now();
    const attempt: AttemptState = {
      token,
      requestId,
      transferId: null,
      requestedIds: batch.map((file) => file.meta.id),
      pc: null,
      dc: null,
      channelOpen: false,
      remoteSet: false,
      remoteDescriptionSet: false,
      pendingCandidates: [],
      currentFileId: null,
      receivingBinary: false,
      writable: null,
      bytesAtAttemptStart: this.totalTransferred(),
      lastProgressAt: now,
      acceptedDeadline: now + ACCEPT_TIMEOUT_MS,
      offerDeadline: 0,
      channelDeadline: 0,
      progressSentAt: 0,
      progressSentBytes: 0,
    };
    this.attempt = attempt;
    this.phase = "requesting";
    this.error = null;
    this.errorCode = null;
    this.emit(true);

    const sent = this.opts.signaling.send({
      type: "transfer:request",
      requestId,
      shareId: this.opts.share.id,
      fileIds: attempt.requestedIds,
      ...(this.opts.password ? { password: this.opts.password } : {}),
    });

    if (!sent) {
      this.handleInterruption("signaling-unavailable");
    }
  }

  private tick(): void {
    if (this.finished) return;
    const now = Date.now();
    const attempt = this.attempt;

    if (attempt) {
      if (!attempt.transferId && now > attempt.acceptedDeadline) {
        this.handleInterruption("accept-timeout");
      } else if (
        attempt.transferId &&
        !attempt.channelOpen &&
        attempt.offerDeadline > 0 &&
        now > attempt.offerDeadline
      ) {
        this.handleInterruption("offer-timeout");
      } else if (
        attempt.transferId &&
        !attempt.channelOpen &&
        attempt.channelDeadline > 0 &&
        now > attempt.channelDeadline
      ) {
        this.handleInterruption("channel-timeout");
      } else if (
        attempt.channelOpen &&
        this.phase === "transferring" &&
        now - attempt.lastProgressAt > STALL_TIMEOUT_MS
      ) {
        this.handleInterruption("stalled");
      }
    }

    // Update the rolling speed window.
    const transferred = this.totalTransferred();
    this.speedSamples.push({ time: now, bytes: transferred });
    const cutoff = now - 4000;
    while (this.speedSamples.length > 2 && this.speedSamples[0]!.time < cutoff) {
      this.speedSamples.shift();
    }

    this.emit(false);
  }

  private handleTransferError(code: string, message: string): void {
    const fatalCodes = new Set([
      "SHARE_NOT_FOUND",
      "SHARE_INACTIVE",
      "SHARE_EXPIRED",
      "SHARE_EMPTY",
      "PASSWORD_REQUIRED",
      "WRONG_PASSWORD",
      "INVALID_REQUEST",
      "FORBIDDEN",
    ]);

    if (fatalCodes.has(code)) {
      this.fail(code, message || transferErrorMessage(code as never));
      this.opts.onUnavailable?.(code);
      return;
    }

    if (code === "HOST_OFFLINE") {
      this.hostOnline = false;
      this.handleInterruption("host-offline");
      return;
    }

    if (code === "RATE_LIMITED") {
      this.handleInterruption("rate-limited");
      return;
    }

    if (code === "NO_HOST_CAPACITY") {
      this.handleInterruption("host-busy");
      return;
    }

    // RECEIVER_BUSY, SERVER_ERROR, TRANSFER_NOT_FOUND, anything else: retry.
    this.handleInterruption(code.toLowerCase());
  }

  /**
   * Tear down the current attempt while preserving partial file data so the
   * next attempt resumes from the exact byte offset.
   */
  private handleInterruption(reason: string): void {
    if (this.finished) return;
    const attempt = this.attempt;
    if (!attempt) {
      if (this.hostOnline === false) {
        this.phase = "waiting-host";
        this.emit(true);
      }
      return;
    }

    const bytesThisAttempt = this.totalTransferred() - attempt.bytesAtAttemptStart;
    if (reason === "host-offline") {
      this.hostOnline = false;
    }

    const progressMade = bytesThisAttempt >= 1024 * 1024;
    if (reason === "rate-limited" || reason === "host-busy") {
      // These are server-side capacity/rate conditions, not connection
      // failures. Retry without counting them toward the TURN advice threshold.
    } else if (progressMade) {
      this.connectionFailures = 0;
    } else if (reason !== "host-offline") {
      this.connectionFailures += 1;
    }

    if (reason !== "host-offline" && this.connectionFailures >= MAX_CONNECTION_FAILURES) {
      this.fail(
        "CONNECTION_FAILED",
        "Could not establish a direct peer-to-peer connection. " +
          "A TURN relay may be required on this network — see the deployment docs.",
      );
      return;
    }

    // Detach immediately so late events from this attempt are ignored.
    this.attempt = null;
    this.teardownPromise = this.teardownAttempt(attempt, {
      abortWritable: false,
      sendCancel: true,
    });

    if (this.hostOnline === false || reason === "host-offline") {
      this.phase = "waiting-host";
      this.emit(true);
      return;
    }

    this.phase = "reconnecting";
    this.emit(true);

    const delay =
      reason === "rate-limited"
        ? 10_000
        : reason === "host-busy"
          ? 2_000
          : Math.min(1200 * 1.7 ** Math.max(this.connectionFailures - 1, 0), 10_000);
    this.maybeStartAttempt(Math.round(delay + Math.random() * 300));
  }

  private async teardownAttempt(
    attempt: AttemptState | null,
    options: {
      abortWritable: boolean;
      sendCancel: boolean;
      cancelReason?: "failed" | "completed";
    },
  ): Promise<void> {
    if (!attempt) return;

    if (options.sendCancel && attempt.transferId && this.opts.signaling.isReady) {
      this.opts.signaling.send({
        type: "transfer:cancel",
        transferId: attempt.transferId,
        reason: options.cancelReason ?? "failed",
      });
    }

    const dc = attempt.dc;
    const pc = attempt.pc;
    attempt.dc = null;
    attempt.pc = null;
    attempt.channelOpen = false;
    attempt.receivingBinary = false;
    attempt.currentFileId = null;

    if (dc) {
      dc.onopen = null;
      dc.onmessage = null;
      dc.onclose = null;
      dc.onerror = null;
      try {
        dc.close();
      } catch {
        /* ignore */
      }
    }
    if (pc) {
      pc.onicecandidate = null;
      pc.ondatachannel = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        /* ignore */
      }
    }

    // Always let queued control/binary processing settle before touching the
    // writable. Otherwise a concurrent `file-start` could open a new stream
    // after teardown has already finished and leak it.
    await this.incomingQueue.catch(() => undefined);

    const writable = attempt.writable;
    attempt.writable = null;
    if (writable) {
      try {
        if (options.abortWritable) await writable.abort();
        else await writable.close();
      } catch {
        /* offset tracking only advances after a successful write */
      }
    }
  }

  /* ───────────────────────────── WebRTC handshake ───────────────────────────── */

  private async handleRtcSignal(
    attempt: AttemptState,
    data: RTCSignalPayload,
  ): Promise<void> {
    if (this.attempt !== attempt || this.finished) return;

    try {
      if (data.description) {
        if (data.description.type !== "offer") return;
        if (attempt.remoteSet) return;
        attempt.remoteSet = true;

        const pc = createPeerConnection();
        attempt.pc = pc;

        pc.onicecandidate = (event) => {
          if (this.attempt !== attempt || !attempt.transferId) return;
          if (event.candidate) {
            this.opts.signaling.send({
              type: "rtc:signal",
              transferId: attempt.transferId,
              data: {
                candidate: {
                  candidate: event.candidate.candidate,
                  sdpMid: event.candidate.sdpMid,
                  sdpMLineIndex: event.candidate.sdpMLineIndex,
                  usernameFragment: event.candidate.usernameFragment,
                },
              },
            });
          }
        };

        pc.ondatachannel = (event) => {
          if (this.attempt !== attempt) return;
          this.attachDataChannel(attempt, event.channel);
        };

        pc.onconnectionstatechange = () => {
          if (this.attempt !== attempt || this.finished) return;
          if (pc.connectionState === "failed" || pc.connectionState === "closed") {
            this.handleInterruption("connection-failed");
          }
        };

        pc.oniceconnectionstatechange = () => {
          if (this.attempt !== attempt || this.finished) return;
          if (pc.iceConnectionState === "failed") {
            this.handleInterruption("ice-failed");
          }
        };

        await pc.setRemoteDescription({
          type: "offer",
          sdp: data.description.sdp,
        });
        if (this.attempt !== attempt) return;
        attempt.remoteDescriptionSet = true;
        attempt.offerDeadline = 0;

        for (const candidate of attempt.pendingCandidates.splice(0)) {
          try {
            await pc.addIceCandidate(candidate);
          } catch {
            /* candidate may belong to an obsolete generation */
          }
        }

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (this.attempt !== attempt) return;

        if (attempt.transferId) {
          this.opts.signaling.send({
            type: "rtc:signal",
            transferId: attempt.transferId,
            data: {
              description: {
                type: answer.type,
                sdp: answer.sdp,
              },
            },
          });
        }
        return;
      }

      if (data.candidate) {
        const init: RTCIceCandidateInit = {
          candidate: data.candidate.candidate,
          sdpMid: data.candidate.sdpMid ?? undefined,
          sdpMLineIndex: data.candidate.sdpMLineIndex ?? undefined,
          usernameFragment: data.candidate.usernameFragment ?? undefined,
        };
        if (!attempt.pc || !attempt.remoteDescriptionSet) {
          attempt.pendingCandidates.push(init);
        } else {
          try {
            await attempt.pc.addIceCandidate(init);
          } catch {
            /* ignore */
          }
        }
      }
    } catch {
      if (this.attempt === attempt) this.handleInterruption("webrtc-error");
    }
  }

  private attachDataChannel(attempt: AttemptState, channel: RTCDataChannel): void {
    attempt.dc = channel;
    channel.binaryType = "arraybuffer";
    channel.bufferedAmountLowThreshold = 256 * 1024;

    channel.onopen = () => {
      if (this.attempt !== attempt || this.finished) return;
      attempt.channelOpen = true;
      attempt.channelDeadline = 0;
      attempt.offerDeadline = 0;
      attempt.lastProgressAt = Date.now();
      this.phase = "transferring";
      this.emit(true);

      // Ask the host for the first pending file in this batch.
      void this.startCurrentFile(attempt).catch((error) => {
        if (this.attempt !== attempt || this.finished) return;
        if (!isAbortError(error)) {
          this.handleInterruption(
            error instanceof Error ? error.message : "start-error",
          );
        }
      });
    };

    channel.onmessage = (event) => {
      if (this.attempt !== attempt || this.finished) return;
      const data = event.data as string | ArrayBuffer | Blob;
      this.incomingQueue = this.incomingQueue
        .then(() => this.processChannelMessage(attempt, data))
        .catch((error) => {
          if (this.attempt !== attempt || this.finished) return;
          if (!isAbortError(error)) {
            this.handleInterruption(
              error instanceof Error ? error.message : "data-error",
            );
          }
        });
    };

    channel.onclose = () => {
      if (this.attempt !== attempt || this.finished) return;
      this.handleInterruption("channel-closed");
    };

    channel.onerror = () => {
      if (this.attempt !== attempt || this.finished) return;
      this.handleInterruption("channel-error");
    };

    // The slowest part of the handshake is ICE connectivity; give it a
    // generous but finite window before retrying.
    attempt.channelDeadline = Date.now() + CONNECT_TIMEOUT_MS;
  }

  /* ───────────────────────────── DataChannel protocol ───────────────────────────── */

  private async processChannelMessage(
    attempt: AttemptState,
    data: string | ArrayBuffer | Blob,
  ): Promise<void> {
    if (this.attempt !== attempt || this.finished) return;

    if (typeof data === "string") {
      await this.handleControlMessage(attempt, data);
      return;
    }

    if (!attempt.receivingBinary || !attempt.currentFileId) {
      throw new Error("Unexpected file data outside of a file transfer.");
    }

    const file = this.files.find((item) => item.meta.id === attempt.currentFileId);
    if (!file) throw new Error("Received data for an unknown file.");

    let buffer: ArrayBuffer;
    if (data instanceof ArrayBuffer) {
      buffer = data;
    } else if (data instanceof Blob) {
      buffer = await data.arrayBuffer();
    } else {
      throw new Error("Unsupported DataChannel message type.");
    }

    if (buffer.byteLength === 0) return;
    if (buffer.byteLength > 16 * 1024 * 1024) {
      throw new Error("Received an oversized chunk.");
    }
    if (file.offset + buffer.byteLength > file.meta.size_bytes) {
      throw new Error("Host sent more data than the announced file size.");
    }

    await this.writeChunk(attempt, file, buffer);
    file.offset += buffer.byteLength;
    attempt.lastProgressAt = Date.now();
    attempt.progressSentBytes += buffer.byteLength;

    const now = Date.now();
    if (
      attempt.dc?.readyState === "open" &&
      (now - attempt.progressSentAt >= PROGRESS_INTERVAL_MS ||
        attempt.progressSentBytes >= PROGRESS_BYTES_INTERVAL)
    ) {
      attempt.progressSentAt = now;
      attempt.progressSentBytes = 0;
      try {
        attempt.dc.send(
          receiverControl({
            t: "progress",
            fileId: file.meta.id,
            received: file.offset,
          }),
        );
      } catch {
        /* non-fatal */
      }
    }
  }

  private async writeChunk(
    attempt: AttemptState,
    file: FileRuntime,
    buffer: ArrayBuffer,
  ): Promise<void> {
    const destination = this.opts.destination;

    if (destination.kind === "buffer") {
      file.parts.push(buffer);
      return;
    }

    if (!attempt.writable) {
      throw new Error("No writable file stream is open.");
    }

    // Explicit positions make resume safe even if a previous attempt wrote
    // fewer bytes than the browser buffered before closing.
    await attempt.writable.write({
      type: "write",
      data: new Uint8Array(buffer),
      position: file.offset,
    });
  }

  private async openWritable(file: FileRuntime): Promise<void> {
    const destination = this.opts.destination;
    if (destination.kind === "buffer") return;

    const attempt = this.attempt;
    if (!attempt) throw new Error("No active transfer attempt.");

    if (attempt.writable) {
      const previous = attempt.writable;
      attempt.writable = null;
      try {
        await previous.close();
      } catch {
        /* ignore */
      }
      if (this.attempt !== attempt || this.finished) return;
    }

    let handle: FileSystemFileHandle;
    if (destination.kind === "file") {
      handle = destination.handle;
    } else {
      if (!file.targetHandle) {
        file.targetHandle = await resolveTargetFileHandle(
          destination.handle,
          file.targetPath,
        );
      }
      handle = file.targetHandle;
    }

    if (this.attempt !== attempt || this.finished) return;

    // For a brand-new file (offset 0) truncate; for a resumed file keep the
    // bytes already on disk and overwrite from the recorded offset.
    const writable = await handle.createWritable({
      keepExistingData: file.offset > 0,
    });

    // The attempt may have been torn down while the picker/handle resolved.
    // Never leak an open writable stream in that case.
    if (this.attempt !== attempt || this.finished) {
      try {
        await writable.abort();
      } catch {
        /* ignore */
      }
      return;
    }
    attempt.writable = writable;
  }

  private async handleControlMessage(attempt: AttemptState, raw: string): Promise<void> {
    const message = parseHostMessage(raw);
    if (!message) throw new Error("Malformed control message from host.");

    switch (message.t) {
      case "error":
        if (message.code === "FILE_UNAVAILABLE" || message.code === "CANCELLED") {
          this.fail(message.code, message.message);
        } else {
          this.handleInterruption(`host-${message.code.toLowerCase()}`);
        }
        return;

      case "file-start": {
        const file = this.currentRuntimeFile(attempt);
        if (!file) throw new Error("Unexpected file-start.");
        if (message.fileId !== file.meta.id) {
          throw new Error("Host started an unexpected file.");
        }
        if (message.size !== file.meta.size_bytes) {
          throw new Error("Host announced a different file size.");
        }
        if (message.offset !== file.offset) {
          throw new Error("Host resumed from an unexpected offset.");
        }
        if (!attempt.channelOpen) throw new Error("Channel is not open.");
        await this.openWritable(file);
        if (this.attempt !== attempt) return;
        attempt.receivingBinary = true;
        attempt.lastProgressAt = Date.now();
        return;
      }

      case "file-end": {
        const file = this.currentRuntimeFile(attempt);
        if (!file) throw new Error("Unexpected file-end.");
        if (message.fileId !== file.meta.id) {
          throw new Error("Host ended an unexpected file.");
        }
        attempt.receivingBinary = false;
        if (file.offset !== file.meta.size_bytes) {
          throw new Error(
            `Incomplete file: received ${formatBytes(file.offset)} of ${formatBytes(file.meta.size_bytes)}.`,
          );
        }
        await this.finalizeCurrentFile(attempt, file);
        return;
      }
    }
  }

  private currentRuntimeFile(attempt: AttemptState): FileRuntime | null {
    if (!attempt.currentFileId) return null;
    return this.files.find((file) => file.meta.id === attempt.currentFileId) ?? null;
  }

  private async startCurrentFile(attempt: AttemptState): Promise<void> {
    if (this.attempt !== attempt || this.finished) return;

    // Request files in the batch order chosen at attempt start.
    let next: FileRuntime | undefined;
    for (const id of attempt.requestedIds) {
      const file = this.files.find((item) => item.meta.id === id);
      if (file && file.status !== "done") {
        next = file;
        break;
      }
    }

    if (!next) {
      if (this.remainingFiles().length === 0) {
        await this.finish();
      } else {
        this.finishBatch(attempt);
      }
      return;
    }

    attempt.currentFileId = next.meta.id;
    attempt.receivingBinary = false;
    attempt.progressSentAt = Date.now();
    attempt.progressSentBytes = 0;
    next.status = "transferring";
    this.emit(true);

    if (!attempt.dc || attempt.dc.readyState !== "open") {
      throw new Error("DataChannel is not open.");
    }

    attempt.dc.send(
      receiverControl({
        t: "ready",
        fileId: next.meta.id,
        offset: next.offset,
      }),
    );
  }

  /**
   * Finish a batch whose files are all done while more files remain. The
   * WebRTC session is closed cleanly and a new bounded request follows.
   */
  private finishBatch(attempt: AttemptState): void {
    if (this.attempt !== attempt || this.finished) return;

    this.attempt = null;
    this.phase = "requesting";
    this.emit(true);
    this.teardownPromise = this.teardownAttempt(attempt, {
      abortWritable: false,
      sendCancel: true,
      cancelReason: "completed",
    });
    this.maybeStartAttempt(0);
  }

  private async finalizeCurrentFile(
    attempt: AttemptState,
    file: FileRuntime,
  ): Promise<void> {
    const destination = this.opts.destination;

    if (destination.kind !== "buffer") {
      const writable = attempt.writable;
      attempt.writable = null;
      if (writable) await writable.close();
    }

    file.status = "done";
    attempt.currentFileId = null;
    attempt.receivingBinary = false;
    attempt.lastProgressAt = Date.now();
    this.connectionFailures = 0;

    if (destination.kind === "buffer") {
      const blob = new Blob(file.parts, {
        type: file.meta.mime_type || "application/octet-stream",
      });
      file.parts = [];
      triggerBlobDownload(blob, file.meta.name);
    }

    if (!file.recorded) {
      file.recorded = true;
      this.recordPromises.push(
        recordDownload({
          shareId: this.opts.share.id,
          fileId: file.meta.id,
          transferKey: this.transferKey,
          bytes: file.meta.size_bytes,
        }).catch(() => undefined),
      );
    }

    this.opts.onFileComplete?.(file.meta);
    this.emit(true);

    const remaining = this.remainingFiles();
    if (remaining.length === 0) {
      await this.finish();
      return;
    }

    if (this.attempt !== attempt || this.finished) return;
    await this.startCurrentFile(attempt);
  }

  /* ───────────────────────────── completion & failure ───────────────────────────── */

  private async finish(): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    this.phase = "completed";
    this.clearRetryTimer();
    this.stopTickTimer();

    const attempt = this.attempt;
    this.attempt = null;
    if (attempt?.transferId) {
      this.opts.signaling.send({
        type: "transfer:cancel",
        transferId: attempt.transferId,
        reason: "completed",
      });
    }

    await this.flushSuccessfulWritable(attempt);
    this.detach();

    // Let download accounting reach Supabase before the page refreshes the
    // share metadata, but never hold the UI hostage to a slow network.
    if (this.recordPromises.length > 0) {
      let timer: number | null = null;
      await Promise.race([
        Promise.allSettled(this.recordPromises),
        new Promise<void>((resolve) => {
          timer = window.setTimeout(resolve, 4000);
        }),
      ]);
      if (timer !== null) window.clearTimeout(timer);
    }

    const summary = {
      files: this.files.length,
      bytes: this.files.reduce((sum, file) => sum + file.meta.size_bytes, 0),
    };
    this.emit(true);
    this.opts.onComplete?.(summary);
  }

  private async flushSuccessfulWritable(attempt: AttemptState | null): Promise<void> {
    if (!attempt) return;
    const dc = attempt.dc;
    const pc = attempt.pc;
    const writable = attempt.writable;
    attempt.dc = null;
    attempt.pc = null;
    attempt.writable = null;
    attempt.channelOpen = false;

    if (dc) {
      dc.onopen = null;
      dc.onmessage = null;
      dc.onclose = null;
      dc.onerror = null;
      try {
        dc.close();
      } catch {
        /* ignore */
      }
    }
    if (pc) {
      pc.onicecandidate = null;
      pc.ondatachannel = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        /* ignore */
      }
    }
    if (writable) {
      try {
        await writable.close();
      } catch {
        /* ignore */
      }
    }
  }

  private fail(code: string, message: string): void {
    if (this.finished) return;
    this.finished = true;
    this.phase = "error";
    this.error = message;
    this.errorCode = code;
    this.clearRetryTimer();
    this.stopTickTimer();
    this.detach();

    const attempt = this.attempt;
    this.attempt = null;
    if (attempt?.transferId) {
      this.opts.signaling.send({
        type: "transfer:cancel",
        transferId: attempt.transferId,
        reason: "failed",
      });
    }
    this.teardownPromise = this.teardownAttempt(attempt, {
      abortWritable: true,
      sendCancel: false,
    });
    this.emit(true);
  }

  /* ───────────────────────────── snapshot ───────────────────────────── */

  private totalTransferred(): number {
    return this.files.reduce(
      (sum, file) => sum + Math.min(file.offset, file.meta.size_bytes),
      0,
    );
  }

  private buildSnapshot(): TransferSnapshot {
    const totalBytes = this.files.reduce((sum, file) => sum + file.meta.size_bytes, 0);
    const transferredBytes = this.totalTransferred();

    let speed = 0;
    if (this.phase === "transferring" && this.speedSamples.length >= 2) {
      const first = this.speedSamples[0]!;
      const last = this.speedSamples[this.speedSamples.length - 1]!;
      const dt = (last.time - first.time) / 1000;
      if (dt > 0.4) speed = Math.max((last.bytes - first.bytes) / dt, 0);
    }
    const remaining = Math.max(totalBytes - transferredBytes, 0);
    const etaSeconds = speed > 0 ? remaining / speed : Infinity;

    let message = messageForPhase(this.phase, this.hostOnline);
    if ((this.phase === "error" || this.phase === "reconnecting") && this.error) {
      message = this.error;
    }

    return {
      phase: this.phase,
      files: this.files.map((file) => ({
        fileId: file.meta.id,
        name: file.meta.name,
        relativePath: file.meta.relative_path,
        size: file.meta.size_bytes,
        transferred: file.offset,
        status: file.status,
      })),
      currentFileId: this.attempt?.currentFileId ?? null,
      totalBytes,
      transferredBytes,
      speed,
      etaSeconds,
      attempt: this.attemptCount,
      hostOnline: this.hostOnline,
      error: this.error,
      errorCode: this.errorCode,
      message,
    };
  }

  private emit(force: boolean): void {
    const now = Date.now();
    const phaseChanged = this.lastEmittedPhase !== this.phase;
    if (!force && !phaseChanged && now - this.lastEmit < 400) return;
    this.lastEmit = now;
    this.lastEmittedPhase = this.phase;
    this.opts.onUpdate?.(this.buildSnapshot());
  }

  private detach(): void {
    this.unsubscribeMessage();
    this.unsubscribeStatus();
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private stopTickTimer(): void {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }
}

/**
 * Re-query the share metadata after a fatal/unavailable signal so pages can
 * switch to "expired" or "paused" states without a manual reload.
 */
export async function refreshShareState(
  share: PublicShare,
  password: string | null,
): Promise<PublicShare | null> {
  try {
    return await getPublicShare(share.slug, password);
  } catch {
    return null;
  }
}
