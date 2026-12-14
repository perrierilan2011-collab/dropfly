import type { RTCSignalPayload } from "@shared/protocol";
import {
  BUFFER_HIGH_WATER,
  BUFFER_LOW_WATER,
  TRANSFER_CHUNK_SIZE,
  createPeerConnection,
} from "./ice";
import { getLocalFileBlob, type LocalFile } from "./local-files";
import { SignalingClient } from "./signaling";
import {
  hostControl,
  parseReceiverMessage,
  type ReceiverMessage,
} from "./transfer-protocol";
import { isAbortError } from "./utils";

export type HostTransferPhase =
  | "connecting"
  | "waiting"
  | "transferring"
  | "completed"
  | "failed";

export interface HostTransferInfo {
  transferId: string;
  shareId: string;
  shareName: string;
  filesTotal: number;
  totalBytes: number;
  transferredBytes: number;
  currentFileName: string | null;
  phase: HostTransferPhase;
  speed: number;
  startedAt: number;
  error: string | null;
}

export interface HostTransferFile {
  id: string;
  name: string;
  size: number;
  type: string;
  relativePath: string | null;
  local: LocalFile;
}

export interface HostTransferSessionOptions {
  transferId: string;
  shareId: string;
  shareName: string;
  files: HostTransferFile[];
  signal: SignalingClient;
  onUpdate: (info: HostTransferInfo) => void;
  onEnd: (transferId: string) => void;
}

class FileUnavailableError extends Error {
  fileName: string;
  constructor(fileName: string, cause?: unknown) {
    super(`The host can no longer read "${fileName}".`);
    this.name = "FileUnavailableError";
    this.fileName = fileName;
    this.cause = cause;
  }
}

const CONNECT_TIMEOUT_MS = 35_000;
const READY_TIMEOUT_MS = 25_000;
const BUFFER_TIMEOUT_MS = 30_000;
const DISCONNECT_GRACE_MS = 12_000;
const COMPLETION_LINGER_MS = 120_000;

async function waitForSendCapacity(
  dc: RTCDataChannel,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  if (dc.readyState !== "open") throw new Error("DataChannel closed.");
  if (dc.bufferedAmount <= BUFFER_HIGH_WATER) return;

  await new Promise<void>((resolve, reject) => {
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };

    const onLow = () => finish(resolve);
    const onClose = () => finish(() => reject(new Error("DataChannel closed.")));
    const onAbort = () =>
      finish(() => reject(new DOMException("Aborted", "AbortError")));
    const timer = window.setTimeout(
      () => finish(() => reject(new Error("Send buffer stalled."))),
      BUFFER_TIMEOUT_MS,
    );

    const cleanup = () => {
      window.clearTimeout(timer);
      dc.removeEventListener("bufferedamountlow", onLow);
      dc.removeEventListener("close", onClose);
      dc.removeEventListener("error", onClose);
      signal.removeEventListener("abort", onAbort);
    };

    dc.addEventListener("bufferedamountlow", onLow);
    dc.addEventListener("close", onClose);
    dc.addEventListener("error", onClose);
    signal.addEventListener("abort", onAbort, { once: true });

    // The buffer may have drained between the initial check and installing the
    // listener. Re-check so a missed event cannot stall the transfer.
    if (dc.bufferedAmount <= BUFFER_LOW_WATER) onLow();
  });
}

/**
 * One host-side WebRTC session serving one recipient transfer.
 * Streams files from local disk using Blob.slice().stream(), chunked and
 * throttled by DataChannel bufferedAmount — never loading a whole file.
 */
export class HostTransferSession {
  private readonly opts: HostTransferSessionOptions;
  private readonly abort = new AbortController();
  private readonly completedIds = new Set<string>();
  private readonly pendingCandidates: RTCIceCandidateInit[] = [];
  private readonly speedSamples: Array<{ time: number; bytes: number }> = [];
  private readonly startedAt = Date.now();

  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private phase: HostTransferPhase = "connecting";
  private error: string | null = null;
  private ended = false;
  private channelReady = false;
  private remoteDescriptionSet = false;
  private sending = false;
  private currentFile: HostTransferFile | null = null;
  private currentOffset = 0;
  private completedBytes = 0;
  private lastEmit = 0;

  private connectTimer: number | null = null;
  private readyTimer: number | null = null;
  private lingerTimer: number | null = null;
  private disconnectTimer: number | null = null;
  private tickTimer: number | null = null;

  constructor(options: HostTransferSessionOptions) {
    this.opts = options;
    this.speedSamples.push({ time: this.startedAt, bytes: 0 });
    this.tickTimer = window.setInterval(() => this.tick(), 500);
    // Do not emit here: callers often assign this instance to a variable that
    // the onUpdate callback closes over, and a synchronous emit would hit the
    // temporal dead zone before that assignment completes.
  }

  async start(): Promise<void> {
    if (this.ended) return;

    try {
      const pc = createPeerConnection();
      this.pc = pc;

      const dc = pc.createDataChannel("droply", { ordered: true });
      this.dc = dc;
      dc.binaryType = "arraybuffer";
      dc.bufferedAmountLowThreshold = BUFFER_LOW_WATER;

      dc.onopen = () => this.handleChannelOpen();
      dc.onclose = () => this.handleChannelClosed();
      dc.onerror = () => this.handleChannelClosed();
      dc.onmessage = (event) => this.handleChannelMessage(event.data);

      pc.onicecandidate = (event) => {
        if (this.ended || !event.candidate) return;
        this.opts.signal.send({
          type: "rtc:signal",
          transferId: this.opts.transferId,
          data: {
            candidate: {
              candidate: event.candidate.candidate,
              sdpMid: event.candidate.sdpMid,
              sdpMLineIndex: event.candidate.sdpMLineIndex,
              usernameFragment: event.candidate.usernameFragment,
            },
          },
        });
      };

      pc.onconnectionstatechange = () => {
        if (this.ended || !this.pc) return;
        const state = this.pc.connectionState;
        if (state === "failed" || state === "closed") {
          this.fail("connection-failed");
        } else if (state === "disconnected") {
          this.startDisconnectGrace();
        } else if (state === "connected") {
          this.clearDisconnectGrace();
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (this.ended || !this.pc) return;
        if (this.pc.iceConnectionState === "failed") {
          this.fail("ice-failed");
        }
      };

      this.connectTimer = window.setTimeout(() => {
        if (!this.ended && !this.channelReady) this.fail("connect-timeout");
      }, CONNECT_TIMEOUT_MS);

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (this.ended) return;

      this.opts.signal.send({
        type: "rtc:signal",
        transferId: this.opts.transferId,
        data: {
          description: {
            type: offer.type,
            sdp: offer.sdp,
          },
        },
      });
    } catch (error) {
      this.fail(error instanceof Error ? error.message : "webrtc-error", false);
    }
  }

  /** Route an RTC signal from the recipient to this session. */
  async handleSignal(data: RTCSignalPayload): Promise<void> {
    if (this.ended) return;
    const pc = this.pc;
    if (!pc) return;

    try {
      if (data.description) {
        if (data.description.type !== "answer") return;
        if (this.remoteDescriptionSet) return;

        await pc.setRemoteDescription({
          type: "answer",
          sdp: data.description.sdp,
        });
        this.remoteDescriptionSet = true;

        for (const candidate of this.pendingCandidates.splice(0)) {
          try {
            await pc.addIceCandidate(candidate);
          } catch {
            /* ignore stale candidate */
          }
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
        if (!this.remoteDescriptionSet) {
          this.pendingCandidates.push(init);
        } else {
          try {
            await pc.addIceCandidate(init);
          } catch {
            /* ignore */
          }
        }
      }
    } catch {
      this.fail("signal-error", false);
    }
  }

  /** Called when the signaling server ends the transfer. */
  endFromServer(): void {
    this.cleanup({ sendCancel: null, notify: true });
  }

  /** Called on engine shutdown. */
  destroy(): void {
    this.cleanup({ sendCancel: "cancelled", notify: false });
  }

  /* ───────────────────────────── channel events ───────────────────────────── */

  private handleChannelOpen(): void {
    if (this.ended) return;
    if (this.connectTimer !== null) {
      window.clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.channelReady) return;

    this.channelReady = true;
    this.phase = "waiting";
    // The recipient already knows the metadata for every file it requested.
    // It asks for the first file with a "ready" control frame.
    this.armReadyTimer();
    this.emit(true);
  }

  private handleChannelClosed(): void {
    if (this.ended) return;
    // When the recipient has already finalized everything, it sends its own
    // "completed" cancel through the signaling server. Never send "completed"
    // from the host here: a recipient still finalizing could misinterpret it.
    this.cleanup({
      sendCancel: this.phase === "completed" ? null : "failed",
      notify: true,
    });
  }

  private handleChannelMessage(raw: unknown): void {
    if (this.ended) return;
    if (typeof raw !== "string") return;

    const message = parseReceiverMessage(raw);
    if (!message) {
      this.fail("protocol-error", false);
      return;
    }

    switch (message.t) {
      case "ready":
        this.handleReady(message).catch((error) => {
          this.handleStreamFailure(error);
        });
        break;
      case "progress":
        // Receiver progress is informational; host tracks bytes sent itself.
        break;
      case "cancel":
      case "done":
        this.cleanup({ sendCancel: null, notify: true });
        break;
    }
  }

  private async handleReady(
    message: Extract<ReceiverMessage, { t: "ready" }>,
  ): Promise<void> {
    if (this.ended) return;
    if (this.sending) {
      this.fail("protocol-error", false);
      return;
    }
    if (this.phase === "completed") return;

    const file = this.opts.files.find((item) => item.id === message.fileId);
    if (!file) {
      this.fail("protocol-error", false);
      return;
    }
    if (this.completedIds.has(file.id)) {
      this.fail("protocol-error", false);
      return;
    }
    if (
      !Number.isSafeInteger(message.offset) ||
      message.offset < 0 ||
      message.offset > file.size
    ) {
      this.fail("protocol-error", false);
      return;
    }

    if (this.readyTimer !== null) {
      window.clearTimeout(this.readyTimer);
      this.readyTimer = null;
    }

    this.sending = true;
    this.currentFile = file;
    this.currentOffset = message.offset;
    this.phase = "transferring";
    this.error = null;
    // Reset the speed window at each file start (offset bytes arrived earlier).
    this.speedSamples.length = 0;
    this.speedSamples.push({ time: Date.now(), bytes: this.transferredBytes() });
    this.emit(true);

    try {
      await this.streamFile(file, message.offset);
    } catch (error) {
      this.handleStreamFailure(error);
      return;
    }

    if (this.ended) return;

    this.completedIds.add(file.id);
    this.completedBytes += file.size;
    this.sending = false;
    this.currentFile = null;
    this.currentOffset = 0;

    if (this.completedIds.size >= this.opts.files.length) {
      this.phase = "completed";
      this.emit(true);
      // The receiver finalizes and closes the transfer; linger briefly so a
      // final 'cancel completed' from the recipient is handled gracefully.
      this.lingerTimer = window.setTimeout(() => {
        if (!this.ended) {
          this.cleanup({ sendCancel: null, notify: true });
        }
      }, COMPLETION_LINGER_MS);
    } else {
      this.phase = "waiting";
      this.armReadyTimer();
      this.emit(true);
    }
  }

  private async streamFile(file: HostTransferFile, offset: number): Promise<void> {
    const dc = this.dc;
    if (!dc || dc.readyState !== "open") {
      throw new Error("DataChannel is not open.");
    }

    let blob: Blob;
    try {
      blob = await getLocalFileBlob(file.local);
    } catch (error) {
      throw new FileUnavailableError(file.name, error);
    }

    if (blob.size !== file.size) {
      throw new FileUnavailableError(file.name);
    }
    if (offset > blob.size) {
      throw new Error("Invalid resume offset.");
    }

    // Announce the file before any binary frame.
    this.sendData(
      hostControl({
        t: "file-start",
        fileId: file.id,
        offset,
        size: file.size,
      }),
    );

    let position = offset;
    const reader = blob.slice(offset).stream().getReader();

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (this.abort.signal.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        if (!value || value.byteLength === 0) continue;

        // Blob streams may yield chunks larger than our target chunk size.
        for (let i = 0; i < value.byteLength; i += TRANSFER_CHUNK_SIZE) {
          const end = Math.min(i + TRANSFER_CHUNK_SIZE, value.byteLength);
          const chunk = value.subarray(i, end);

          await waitForSendCapacity(dc, this.abort.signal);
          if (dc.readyState !== "open") {
            throw new Error("DataChannel closed while sending.");
          }

          dc.send(chunk);
          position += chunk.byteLength;
          this.currentOffset = position;

          const now = Date.now();
          if (now - this.lastEmit >= 200) {
            this.emit(true);
          }
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        /* ignore */
      }
    }

    if (this.ended || this.abort.signal.aborted) return;

    this.sendData(
      hostControl({
        t: "file-end",
        fileId: file.id,
        bytes: file.size - offset,
      }),
    );
    this.currentOffset = file.size;
    this.emit(true);
  }

  private handleStreamFailure(error: unknown): void {
    if (this.ended) return;

    if (isAbortError(error)) {
      this.cleanup({ sendCancel: "failed", notify: true });
      return;
    }

    if (error instanceof FileUnavailableError) {
      this.sendData(
        hostControl({
          t: "error",
          code: "FILE_UNAVAILABLE",
          message:
            `The host can no longer read "${error.fileName}". ` +
            "They need to reconnect to DROPly or restore file access.",
        }),
      );
      this.error = error.message;
      this.phase = "failed";
      this.emit(true);
      // Give the control message a moment to flush before closing.
      window.setTimeout(() => {
        this.cleanup({ sendCancel: "failed", notify: true });
      }, 250);
      return;
    }

    this.fail(error instanceof Error ? error.message : "stream-error", false);
  }

  /* ───────────────────────────── timers & failure ───────────────────────────── */

  private tick(): void {
    if (this.ended) return;
    const now = Date.now();
    this.speedSamples.push({ time: now, bytes: this.transferredBytes() });
    const cutoff = now - 4000;
    while (this.speedSamples.length > 2 && this.speedSamples[0]!.time < cutoff) {
      this.speedSamples.shift();
    }
    if (this.sending) this.emit(false);
  }

  private armReadyTimer(): void {
    if (this.readyTimer !== null) window.clearTimeout(this.readyTimer);
    this.readyTimer = window.setTimeout(() => {
      if (!this.ended && !this.sending) this.fail("receiver-idle", false);
    }, READY_TIMEOUT_MS);
  }

  private startDisconnectGrace(): void {
    if (this.disconnectTimer !== null) return;
    this.disconnectTimer = window.setTimeout(() => {
      this.disconnectTimer = null;
      if (!this.ended) this.fail("peer-disconnected", false);
    }, DISCONNECT_GRACE_MS);
  }

  private clearDisconnectGrace(): void {
    if (this.disconnectTimer !== null) {
      window.clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
    }
  }

  private fail(reason: string, notifyReceiver = false): void {
    if (this.ended) return;
    if (notifyReceiver) {
      this.sendData(
        hostControl({
          t: "error",
          code: "TRANSFER_FAILED",
          message: "The transfer was interrupted. Retrying may resume it.",
        }),
      );
      window.setTimeout(
        () => this.cleanup({ sendCancel: "failed", notify: true }),
        150,
      );
      return;
    }
    this.error = reason;
    this.phase = "failed";
    this.emit(true);
    this.cleanup({ sendCancel: "failed", notify: true });
  }

  private cleanup(options: { sendCancel: string | null; notify: boolean }): void {
    if (this.ended) return;
    this.ended = true;

    if (options.sendCancel) {
      this.opts.signal.send({
        type: "transfer:cancel",
        transferId: this.opts.transferId,
        reason: options.sendCancel,
      });
    }

    for (const timer of [
      this.connectTimer,
      this.readyTimer,
      this.lingerTimer,
      this.disconnectTimer,
    ]) {
      if (timer !== null) window.clearTimeout(timer);
    }
    if (this.tickTimer !== null) window.clearInterval(this.tickTimer);
    this.connectTimer = null;
    this.readyTimer = null;
    this.lingerTimer = null;
    this.disconnectTimer = null;
    this.tickTimer = null;

    this.abort.abort();

    const dc = this.dc;
    const pc = this.pc;
    this.dc = null;
    this.pc = null;
    this.sending = false;

    if (dc) {
      dc.onopen = null;
      dc.onclose = null;
      dc.onerror = null;
      dc.onmessage = null;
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

    if (options.notify) {
      this.emit(true);
      this.opts.onEnd(this.opts.transferId);
    }
  }

  private sendData(payload: string): void {
    const dc = this.dc;
    if (!dc || dc.readyState !== "open") return;
    try {
      dc.send(payload);
    } catch {
      /* channel closed — onclose will handle cleanup */
    }
  }

  /* ───────────────────────────── snapshot ───────────────────────────── */

  private transferredBytes(): number {
    if (this.currentFile) {
      return this.completedBytes + Math.min(this.currentOffset, this.currentFile.size);
    }
    return this.completedBytes;
  }

  private buildInfo(): HostTransferInfo {
    const totalBytes = this.opts.files.reduce((sum, file) => sum + file.size, 0);
    const transferredBytes = this.transferredBytes();

    let speed = 0;
    if (this.phase === "transferring" && this.speedSamples.length >= 2) {
      const first = this.speedSamples[0]!;
      const last = this.speedSamples[this.speedSamples.length - 1]!;
      const dt = (last.time - first.time) / 1000;
      if (dt > 0.4) speed = Math.max((last.bytes - first.bytes) / dt, 0);
    }

    return {
      transferId: this.opts.transferId,
      shareId: this.opts.shareId,
      shareName: this.opts.shareName,
      filesTotal: this.opts.files.length,
      totalBytes,
      transferredBytes,
      currentFileName: this.currentFile?.name ?? null,
      phase: this.phase,
      speed,
      startedAt: this.startedAt,
      error: this.error,
    };
  }

  private emit(force: boolean): void {
    const now = Date.now();
    if (!force && now - this.lastEmit < 250) return;
    this.lastEmit = now;
    this.opts.onUpdate(this.buildInfo());
  }
}
