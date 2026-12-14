import type { HostRegistrationRejection, ServerMessage } from "@shared/protocol";
import { fetchMyShares, touchShareSeen } from "./api";
import type { ShareFileRow, ShareWithFiles } from "./database.types";
import { env } from "./env";
import { isExpired } from "./format";
import {
  HostTransferSession,
  type HostTransferFile,
  type HostTransferInfo,
} from "./host-transfer";
import {
  clearAllBundles,
  deleteBundle,
  loadBundle,
  mergeLocalFiles,
  requestFileAccess,
  saveBundle,
  verifyLocalFile,
  type LocalFile,
} from "./local-files";
import { SignalingClient, type SignalingStatus } from "./signaling";

/* ───────────────────────────── snapshot types ───────────────────────────── */

export interface HostPresence {
  online: boolean;
  hostCount: number;
}

export interface HostLocalState {
  shareId: string;
  ready: boolean;
  persisted: boolean;
  needsPermission: boolean;
  missingFileIds: string[];
  issues: string[];
  reason: string | null;
}

export interface HostSnapshot {
  status: SignalingStatus;
  statusDetail: string | null;
  shares: ShareWithFiles[];
  local: Record<string, HostLocalState>;
  presence: Record<string, HostPresence>;
  activeTransfers: HostTransferInfo[];
  serverRejections: Record<string, HostRegistrationRejection>;
  loaded: boolean;
  error: string | null;
}

export interface HostNotice {
  tone: "error" | "info";
  message: string;
}

export interface HostEngineOptions {
  userId: string;
  getToken: () => Promise<string | null>;
  onChange: (snapshot: HostSnapshot) => void;
  onNotice?: (notice: HostNotice) => void;
}

export const EMPTY_HOST_SNAPSHOT: HostSnapshot = {
  status: "idle",
  statusDetail: null,
  shares: [],
  local: {},
  presence: {},
  activeTransfers: [],
  serverRejections: {},
  loaded: false,
  error: null,
};

interface ActiveSession {
  session: HostTransferSession;
  info: HostTransferInfo;
}

const AUTH_REFRESH_MS = 15 * 60_000;
const SEEN_INTERVAL_MS = 60_000;
const REGISTER_DEBOUNCE_MS = 80;

/* ───────────────────────────── engine ───────────────────────────── */

export class HostEngine {
  private readonly opts: HostEngineOptions;
  private readonly signal: SignalingClient;

  private shares: ShareWithFiles[] = [];
  private readonly sharesById = new Map<string, ShareWithFiles>();
  private readonly localFiles = new Map<string, LocalFile[]>();
  private readonly persisted = new Map<string, boolean>();
  private readonly localStates = new Map<string, HostLocalState>();
  private readonly presence = new Map<string, HostPresence>();
  private readonly registered = new Set<string>();
  private readonly watchIds = new Set<string>();
  private readonly active = new Map<string, ActiveSession>();
  private readonly rejections = new Map<string, HostRegistrationRejection>();

  private status: SignalingStatus = "idle";
  private statusDetail: string | null = null;
  private loaded = false;
  private error: string | null = null;
  private destroyed = false;

  private refreshInFlight: Promise<void> | null = null;
  private refreshQueued = false;

  private registerTimer: number | null = null;
  private lastRegisterKey = "";
  private emitSoonTimer: number | null = null;
  private seenTimer: number | null = null;
  private authTimer: number | null = null;

  private readonly unsubscribeStatus: () => void;
  private readonly unsubscribeMessage: () => void;

  constructor(options: HostEngineOptions) {
    this.opts = options;
    this.signal = new SignalingClient({
      url: env.signalingUrl,
      getToken: options.getToken,
    });

    this.unsubscribeStatus = this.signal.onStatus((status, detail) => {
      this.handleSignalStatus(status, detail);
    });
    this.unsubscribeMessage = this.signal.onMessage((message) => {
      this.handleServerMessage(message);
    });
  }

  /* ───────────────────────────── lifecycle ───────────────────────────── */

  start(): void {
    if (this.destroyed) return;
    this.signal.connect();

    void this.refresh();

    this.seenTimer = window.setInterval(() => {
      void this.touchSeen();
    }, SEEN_INTERVAL_MS);

    this.authTimer = window.setInterval(() => {
      void this.refreshAuth();
    }, AUTH_REFRESH_MS);

    window.addEventListener("online", this.handleOnline);
    document.addEventListener("visibilitychange", this.handleVisibility);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    this.unsubscribeStatus();
    this.unsubscribeMessage();
    window.removeEventListener("online", this.handleOnline);
    document.removeEventListener("visibilitychange", this.handleVisibility);

    for (const timer of [this.registerTimer, this.emitSoonTimer, this.seenTimer, this.authTimer]) {
      if (timer !== null) window.clearTimeout(timer);
    }
    this.registerTimer = null;
    this.emitSoonTimer = null;
    this.seenTimer = null;
    this.authTimer = null;

    for (const entry of this.active.values()) {
      entry.session.destroy();
    }
    this.active.clear();

    this.signal.disconnect();
  }

  /** Force a fresh signaling connection (used by retry buttons). */
  reconnect(): void {
    if (this.destroyed) return;
    this.signal.reconnect();
    void this.refresh();
  }

  private readonly handleOnline = (): void => {
    if (this.destroyed) return;
    if (!this.signal.isReady) this.signal.reconnect();
    void this.refresh();
  };

  private readonly handleVisibility = (): void => {
    if (this.destroyed) return;
    if (document.visibilityState === "visible" && !this.signal.isReady) {
      this.signal.reconnect();
    }
  };

  private async refreshAuth(): Promise<void> {
    if (this.destroyed || !this.signal.isReady) return;
    try {
      const token = await this.opts.getToken();
      if (token && this.signal.isReady) {
        // Server accepts re-auth for the same user; auth:ok re-registers shares.
        this.signal.send({ type: "auth", token });
      }
    } catch {
      /* ignore — normal reconnect logic will take over if needed */
    }
  }

  private async touchSeen(): Promise<void> {
    if (this.destroyed) return;
    const ids = Array.from(this.registered);
    if (ids.length === 0) return;
    try {
      await touchShareSeen(ids);
    } catch {
      /* best-effort timestamp */
    }
  }

  /* ───────────────────────────── signaling ───────────────────────────── */

  private handleSignalStatus(status: SignalingStatus, detail?: string): void {
    if (this.destroyed) return;
    this.status = status;
    this.statusDetail = detail ?? null;

    if (status === "ready") {
      this.lastRegisterKey = "";
      this.error = null;
      this.scheduleRegister();
    } else {
      // Never claim a share is online while our signaling link is not ready.
      this.registered.clear();
      this.lastRegisterKey = "";
      if (this.registerTimer !== null) {
        window.clearTimeout(this.registerTimer);
        this.registerTimer = null;
      }
      let changed = false;
      for (const [shareId, value] of this.presence) {
        if (value.online || value.hostCount > 0) {
          this.presence.set(shareId, { online: false, hostCount: 0 });
          changed = true;
        }
      }
      if (status === "auth-error" && detail) {
        this.opts.onNotice?.({
          tone: "error",
          message: "Hosting paused: your session could not be verified. Sign in again if this persists.",
        });
      }
      if (changed) this.emitNow();
    }

    this.emitNow();
  }

  private handleServerMessage(message: ServerMessage): void {
    if (this.destroyed) return;

    switch (message.type) {
      case "auth:ok":
        this.lastRegisterKey = "";
        this.scheduleRegister();
        break;

      case "host:registered": {
        this.registered.clear();
        for (const id of message.shares) this.registered.add(id);
        this.rejections.clear();
        for (const rejection of message.rejected) {
          this.rejections.set(rejection.shareId, rejection);
        }
        this.emitSoon();
        void this.touchSeen();
        break;
      }

      case "presence": {
        if (!this.sharesById.has(message.shareId)) break;
        const previous = this.presence.get(message.shareId);
        if (
          !previous ||
          previous.online !== message.online ||
          previous.hostCount !== message.hostCount
        ) {
          this.presence.set(message.shareId, {
            online: message.online,
            hostCount: message.hostCount,
          });
          this.emitNow();
        }
        break;
      }

      case "transfer:request": {
        void this.handleTransferRequest(message);
        break;
      }

      case "rtc:signal": {
        const entry = this.active.get(message.transferId);
        if (entry) void entry.session.handleSignal(message.data);
        break;
      }

      case "transfer:ended": {
        const entry = this.active.get(message.transferId);
        if (entry) entry.session.endFromServer();
        break;
      }

      case "error": {
        if (
          message.code === "VERIFICATION_FAILED" ||
          message.code === "SESSION_EXPIRED" ||
          message.code === "SERVER_ERROR"
        ) {
          this.error = message.message;
          this.emitNow();
        }
        break;
      }

      default:
        break;
    }
  }

  /* ───────────────────────────── local state & refresh ───────────────────────────── */

  async refresh(): Promise<void> {
    if (this.destroyed) return;

    if (this.refreshInFlight) {
      this.refreshQueued = true;
      return this.refreshInFlight;
    }

    this.refreshInFlight = this.runRefresh()
      .catch((error) => {
        this.error =
          error instanceof Error ? error.message : "Could not load your shares.";
        this.emitNow();
      })
      .finally(() => {
        this.refreshInFlight = null;
        if (this.refreshQueued && !this.destroyed) {
          this.refreshQueued = false;
          void this.refresh();
        }
      });

    return this.refreshInFlight;
  }

  private async runRefresh(): Promise<void> {
    let shares: ShareWithFiles[];
    try {
      shares = await fetchMyShares();
    } catch (error) {
      this.error =
        error instanceof Error ? error.message : "Could not load your shares.";
      this.emitNow();
      throw error;
    }

    if (this.destroyed) return;
    this.error = null;

    const nextIds = new Set(shares.map((share) => share.id));
    const removedIds = Array.from(this.sharesById.keys()).filter(
      (id) => !nextIds.has(id),
    );

    for (const id of removedIds) {
      this.endSessionsForShare(id);
      this.sharesById.delete(id);
      this.localFiles.delete(id);
      this.persisted.delete(id);
      this.localStates.delete(id);
      this.presence.delete(id);
      this.registered.delete(id);
      this.rejections.delete(id);
      if (this.watchIds.delete(id)) this.signal.unwatch(id);
      void deleteBundle(id);
    }

    this.shares = shares;
    this.sharesById.clear();
    for (const share of shares) this.sharesById.set(share.id, share);

    // Watch every share so this device receives authoritative host presence.
    for (const share of shares) {
      if (!this.watchIds.has(share.id)) {
        this.watchIds.add(share.id);
        this.signal.watch(share.id);
      }
    }

    // Reconcile local bundles against the database metadata.
    await Promise.all(shares.map((share) => this.reconcileShare(share)));

    if (this.destroyed) return;
    this.loaded = true;

    // Remove local states for shares that no longer exist (paranoia).
    for (const id of Array.from(this.localStates.keys())) {
      if (!nextIds.has(id)) this.localStates.delete(id);
    }

    this.scheduleRegister();
    this.emitNow();
  }

  private async reconcileShare(share: ShareWithFiles): Promise<void> {
    const dbFiles = share.share_files;
    let local = this.localFiles.get(share.id);

    if (local === undefined) {
      const stored = await loadBundle(share.id);
      if (stored) {
        local = stored;
        this.localFiles.set(share.id, stored);
        this.persisted.set(share.id, true);
      }
    }

    const existingLocal = local ?? [];
    const localById = new Map(existingLocal.map((file) => [file.id, file]));

    const normalized: LocalFile[] = [];
    const missingFromLocal: string[] = [];
    let metadataChanged = existingLocal.length !== dbFiles.length;

    for (const dbFile of dbFiles) {
      const localFile = localById.get(dbFile.id);
      if (!localFile || localFile.size !== Number(dbFile.size_bytes)) {
        missingFromLocal.push(dbFile.id);
        metadataChanged = true;
        continue;
      }
      if (
        localFile.name !== dbFile.name ||
        (localFile.relativePath ?? null) !== (dbFile.relative_path ?? null)
      ) {
        metadataChanged = true;
      }
      normalized.push({
        ...localFile,
        name: dbFile.name,
        relativePath: dbFile.relative_path ?? null,
        size: Number(dbFile.size_bytes),
      });
    }

    const persisted = this.persisted.get(share.id) ?? false;

    if (normalized.length > 0) {
      this.localFiles.set(share.id, normalized);
      if (metadataChanged && persisted) {
        try {
          await saveBundle(share.id, normalized);
        } catch {
          /* keep the in-memory list; verification below will still work */
        }
      }
    } else if (existingLocal.length > 0) {
      // All files were removed from the share; drop the local bundle.
      this.localFiles.delete(share.id);
      if (persisted) {
        this.persisted.set(share.id, false);
        void deleteBundle(share.id);
      }
    }

    if (dbFiles.length === 0) {
      this.localFiles.delete(share.id);
      if (this.persisted.get(share.id)) {
        this.persisted.set(share.id, false);
        void deleteBundle(share.id);
      }
      this.localStates.set(share.id, {
        shareId: share.id,
        ready: false,
        persisted: false,
        needsPermission: false,
        missingFileIds: [],
        issues: ["This share has no files."],
        reason: "This share has no files.",
      });
      return;
    }

    if (missingFromLocal.length > 0) {
      const missingNames = dbFiles
        .filter((file) => missingFromLocal.includes(file.id))
        .map((file) => file.name);
      this.localStates.set(share.id, {
        shareId: share.id,
        ready: false,
        persisted,
        needsPermission: false,
        missingFileIds: missingFromLocal,
        issues: missingNames.map(
          (name) => `${name}: not available on this device`,
        ),
        reason:
          missingNames.length === 1
            ? `"${missingNames[0]}" is missing on this device.`
            : `${missingNames.length} files are missing on this device.`,
      });
      return;
    }

    const results = await Promise.all(
      normalized.map(async (file) => ({
        file,
        result: await verifyLocalFile(file),
      })),
    );

    let needsPermission = false;
    const issues: string[] = [];
    const unavailableIds: string[] = [];
    const updatedFiles: LocalFile[] = [];

    for (const { file, result } of results) {
      if (result.ok) {
        updatedFiles.push({ ...file, needsPermission: false });
      } else {
        issues.push(`${file.name}: ${result.reason ?? "unavailable"}`);
        if (result.needsPermission) {
          needsPermission = true;
          updatedFiles.push({ ...file, needsPermission: true });
        } else {
          unavailableIds.push(file.id);
          updatedFiles.push({ ...file, needsPermission: false });
        }
      }
    }

    this.localFiles.set(share.id, updatedFiles);

    const ready = issues.length === 0;
    this.localStates.set(share.id, {
      shareId: share.id,
      ready,
      persisted,
      needsPermission,
      missingFileIds: unavailableIds,
      issues,
      reason: ready ? null : issues[0] ?? "Files are not available on this device.",
    });
  }

  /* ───────────────────────────── public actions (used by pages) ───────────────────────────── */

  /**
   * Attach local files for a share after creating it or adding files.
   * `persisted` indicates whether saveBundle() succeeded.
   */
  async attachLocalFiles(
    shareId: string,
    files: LocalFile[],
    persisted: boolean,
  ): Promise<void> {
    if (this.destroyed) return;
    const existing = this.localFiles.get(shareId) ?? [];
    const { files: merged } = mergeLocalFiles(existing, files);
    this.localFiles.set(shareId, merged);
    this.persisted.set(shareId, persisted);
    if (persisted) {
      try {
        await saveBundle(shareId, merged);
      } catch {
        this.persisted.set(shareId, false);
        this.opts.onNotice?.({
          tone: "error",
          message:
            "Local persistence failed (browser storage quota?). Keep this tab open to host the files.",
        });
      }
    }
    await this.refresh();
  }

  /** Request file permissions again (must be triggered by a user gesture). */
  async restoreAccess(shareId: string): Promise<{ restored: boolean; message: string | null }> {
    const files = this.localFiles.get(shareId);
    if (!files || files.length === 0) {
      return {
        restored: false,
        message:
          "These files are not linked on this device. Re-link them from Manage share.",
      };
    }

    const updated: LocalFile[] = [];
    for (const file of files) {
      if (file.handle) {
        const result = await requestFileAccess(file);
        updated.push({ ...file, needsPermission: !result.ok && Boolean(result.needsPermission) });
      } else {
        updated.push(file);
      }
    }

    this.localFiles.set(shareId, updated);
    await this.refresh();
    const state = this.localStates.get(shareId);
    return {
      restored: Boolean(state?.ready),
      message: state?.ready ? null : state?.reason ?? "Access was not restored.",
    };
  }

  /**
   * Re-link missing files by matching freshly picked local files against the
   * share's database metadata (name + size, preferring identical relative path).
   */
  async relinkFiles(
    shareId: string,
    picked: LocalFile[],
  ): Promise<{ matched: number; total: number; persisted: boolean }> {
    const share = this.sharesById.get(shareId);
    if (!share) return { matched: 0, total: 0, persisted: false };

    const existing = this.localFiles.get(shareId) ?? [];
    const existingById = new Map(existing.map((file) => [file.id, file]));
    const used = new Set<LocalFile>();
    const result: LocalFile[] = [];

    for (const dbFile of share.share_files) {
      const current = existingById.get(dbFile.id);
      if (current && current.size === Number(dbFile.size_bytes)) {
        result.push({
          ...current,
          name: dbFile.name,
          relativePath: dbFile.relative_path ?? null,
          size: Number(dbFile.size_bytes),
        });
        continue;
      }

      const available = picked.filter((candidate) => !used.has(candidate));
      const size = Number(dbFile.size_bytes);
      const exact = available.find(
        (candidate) =>
          candidate.size === size &&
          candidate.name === dbFile.name &&
          (candidate.relativePath ?? null) === (dbFile.relative_path ?? null),
      );
      const byName = available.find(
        (candidate) => candidate.size === size && candidate.name === dbFile.name,
      );
      const byPath = dbFile.relative_path
        ? available.find(
            (candidate) =>
              candidate.size === size &&
              (candidate.relativePath ?? null) === dbFile.relative_path,
          )
        : undefined;
      const bySize = available.find((candidate) => candidate.size === size);
      const match = exact ?? byName ?? byPath ?? bySize;

      if (match) {
        used.add(match);
        result.push({
          ...match,
          id: dbFile.id,
          name: dbFile.name,
          relativePath: dbFile.relative_path ?? null,
          size,
        });
      }
    }

    this.localFiles.set(shareId, result);
    let persisted = true;
    try {
      await saveBundle(shareId, result);
      this.persisted.set(shareId, true);
    } catch {
      persisted = false;
      this.persisted.set(shareId, false);
      this.opts.onNotice?.({
        tone: "error",
        message:
          "Files were linked for this session, but could not be saved to browser storage. Keep this tab open.",
      });
    }

    await this.refresh();
    return { matched: result.length, total: share.share_files.length, persisted };
  }

  /** Remove local references for a single file after it was deleted server-side. */
  async noteFileRemoved(shareId: string, fileId: string): Promise<void> {
    const files = this.localFiles.get(shareId);
    if (files) {
      this.localFiles.set(
        shareId,
        files.filter((file) => file.id !== fileId),
      );
    }
    await this.refresh();
  }

  /** Forget every locally cached file reference (Settings → Privacy). */
  async clearLocalData(): Promise<void> {
    for (const shareId of Array.from(this.localFiles.keys())) {
      this.localFiles.delete(shareId);
      this.persisted.set(shareId, false);
    }
    await clearAllBundles();
    await this.refresh();
  }

  /* ───────────────────────────── host registration ───────────────────────────── */

  private scheduleRegister(): void {
    if (this.destroyed) return;
    if (this.registerTimer !== null) return;
    this.registerTimer = window.setTimeout(() => {
      this.registerTimer = null;
      this.registerHostedShares();
    }, REGISTER_DEBOUNCE_MS);
  }

  private eligibleShareIds(): string[] {
    return this.shares
      .filter((share) => {
        if (!share.is_active || isExpired(share.expires_at)) return false;
        if (share.share_files.length === 0) return false;
        return this.localStates.get(share.id)?.ready === true;
      })
      .map((share) => share.id)
      .sort();
  }

  private registerHostedShares(): void {
    if (this.destroyed || !this.signal.isReady) return;

    const ids = this.eligibleShareIds();
    const key = ids.join(",");
    if (key === this.lastRegisterKey) return;

    const sent = this.signal.send({ type: "host:register", shareIds: ids });
    if (sent) {
      this.lastRegisterKey = key;
      if (ids.length === 0) this.registered.clear();
    }
  }

  /* ───────────────────────────── incoming transfers ───────────────────────────── */

  private async handleTransferRequest(message: {
    transferId: string;
    shareId: string;
    fileIds: string[];
  }): Promise<void> {
    if (this.destroyed) return;

    const share = this.sharesById.get(message.shareId);
    const local = this.localFiles.get(message.shareId) ?? [];
    const localById = new Map(local.map((file) => [file.id, file]));

    const failRequest = (notice?: string) => {
      this.signal.send({
        type: "transfer:cancel",
        transferId: message.transferId,
        reason: "failed",
      });
      if (notice) this.opts.onNotice?.({ tone: "error", message: notice });
    };

    if (!share || !share.is_active || isExpired(share.expires_at)) {
      failRequest("A recipient tried to download an unavailable share.");
      return;
    }

    const dbById = new Map<string, ShareFileRow>(
      share.share_files.map((file) => [file.id, file]),
    );
    const transferFiles: HostTransferFile[] = [];
    const seen = new Set<string>();

    for (const fileId of message.fileIds) {
      if (seen.has(fileId)) continue;
      seen.add(fileId);
      const dbFile = dbById.get(fileId);
      const localFile = localById.get(fileId);
      if (!dbFile || !localFile || localFile.size !== Number(dbFile.size_bytes)) {
        failRequest(
          `A recipient could not download "${dbFile?.name ?? "a file"}": it is no longer available locally.`,
        );
        return;
      }
      transferFiles.push({
        id: dbFile.id,
        name: dbFile.name,
        size: Number(dbFile.size_bytes),
        type: dbFile.mime_type || "application/octet-stream",
        relativePath: dbFile.relative_path ?? null,
        local: localFile,
      });
    }

    if (transferFiles.length === 0) {
      failRequest();
      return;
    }

    const session = new HostTransferSession({
      transferId: message.transferId,
      shareId: share.id,
      shareName: share.name,
      files: transferFiles,
      signal: this.signal,
      onUpdate: (info) => {
        this.active.set(message.transferId, { session, info });
        this.emitSoon();
      },
      onEnd: (transferId) => {
        this.active.delete(transferId);
        this.emitNow();
      },
    });

    this.active.set(message.transferId, {
      session,
      info: {
        transferId: message.transferId,
        shareId: share.id,
        shareName: share.name,
        filesTotal: transferFiles.length,
        totalBytes: transferFiles.reduce((sum, file) => sum + file.size, 0),
        transferredBytes: 0,
        currentFileName: null,
        phase: "connecting",
        speed: 0,
        startedAt: Date.now(),
        error: null,
      },
    });
    this.emitSoon();

    await session.start();
  }

  private endSessionsForShare(shareId: string): void {
    for (const [transferId, entry] of Array.from(this.active)) {
      if (entry.info.shareId === shareId) {
        entry.session.destroy();
        this.active.delete(transferId);
      }
    }
  }

  /* ───────────────────────────── snapshot emission ───────────────────────────── */

  private buildSnapshot(): HostSnapshot {
    const local: Record<string, HostLocalState> = {};
    for (const [id, state] of this.localStates) local[id] = state;

    const presence: Record<string, HostPresence> = {};
    for (const [id, value] of this.presence) presence[id] = value;

    const serverRejections: Record<string, HostRegistrationRejection> = {};
    for (const [id, rejection] of this.rejections) {
      serverRejections[id] = rejection;
    }

    return {
      status: this.status,
      statusDetail: this.statusDetail,
      shares: this.shares,
      local,
      presence,
      activeTransfers: Array.from(this.active.values())
        .map((entry) => entry.info)
        .sort((a, b) => b.startedAt - a.startedAt),
      serverRejections,
      loaded: this.loaded,
      error: this.error,
    };
  }

  private emitNow(): void {
    if (this.destroyed) return;
    this.opts.onChange(this.buildSnapshot());
  }

  private emitSoon(): void {
    if (this.destroyed || this.emitSoonTimer !== null) return;
    this.emitSoonTimer = window.setTimeout(() => {
      this.emitSoonTimer = null;
      this.emitNow();
    }, 180);
  }
}
