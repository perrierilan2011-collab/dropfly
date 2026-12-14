import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  FileQuestion,
  Loader2,
  Lock,
  PauseCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { ShareShell } from "@/components/layout/ShareShell";
import { LogoMark } from "@/components/ui/Logo";
import { Avatar } from "@/components/ui/Avatar";
import { Badge, StatusDot } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Field, PasswordInput } from "@/components/ui/Input";
import { FileTypeIcon } from "@/components/ui/FileTypeIcon";
import { Progress, Spinner } from "@/components/ui/Progress";
import { getPublicShare } from "@/lib/api";
import type { PublicShare, PublicShareFile } from "@/lib/database.types";
import { env } from "@/lib/env";
import { formatBytes, formatDateTime, formatDuration, formatNumber, formatSpeed, isExpired } from "@/lib/format";
import { copyText } from "@/lib/utils";
import { SignalingClient, type SignalingStatus } from "@/lib/signaling";
import {
  ReceiverTransfer,
  chooseSaveDirectory,
  chooseSaveFile,
  refreshShareState,
  supportsStreamToDisk,
  type TransferDestination,
  type TransferSnapshot,
} from "@/lib/receiver-transfer";
import { transferErrorMessage } from "@shared/protocol";
import { ExpiredShareView } from "./ExpiredShare";
import { NotFoundView } from "./NotFound";

type HostState = "checking" | "online" | "offline";

const VISIBLE_FILES_LIMIT = 150;

function hostStateOf(presence: boolean | null, status: SignalingStatus): HostState {
  if (status !== "ready") return "checking";
  if (presence === null) return "checking";
  return presence ? "online" : "offline";
}

export default function PublicSharePage() {
  const { slug = "" } = useParams();

  const [share, setShare] = useState<PublicShare | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [password, setPassword] = useState<string | null>(null);
  const [passwordInput, setPasswordInput] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showAllFiles, setShowAllFiles] = useState(false);

  const [signalStatus, setSignalStatus] = useState<SignalingStatus>("idle");
  const [presence, setPresence] = useState<boolean | null>(null);
  const signalRef = useRef<SignalingClient | null>(null);

  const [transferSnapshot, setTransferSnapshot] = useState<TransferSnapshot | null>(null);
  const [completion, setCompletion] = useState<{ files: number; bytes: number } | null>(null);
  const [destinationKind, setDestinationKind] = useState<"disk" | "buffer" | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const transferRef = useRef<ReceiverTransfer | null>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  /* ───────────────────────────── metadata loading ───────────────────────────── */

  const loadShare = useCallback(
    async (pwd?: string | null) => {
      setLoading(true);
      setLoadError(null);
      setNotFound(false);
      try {
        const next = await getPublicShare(slug, pwd ?? null);
        if (!next) {
          setShare(null);
          setNotFound(true);
          return;
        }
        setShare(next);
        setSelected(new Set(next.files.map((file) => file.id)));
      } catch (cause) {
        setLoadError(
          cause instanceof Error ? cause.message : "Could not load this share.",
        );
      } finally {
        setLoading(false);
      }
    },
    [slug],
  );

  useEffect(() => {
    setShare(null);
    setPassword(null);
    setPresence(null);
    setTransferSnapshot(null);
    setCompletion(null);
    setActionError(null);
    void loadShare(null);
  }, [loadShare]);

  /* ───────────────────────────── signaling / presence ───────────────────────────── */

  const hostState = hostStateOf(presence, signalStatus);
  const shareActive =
    Boolean(share) &&
    !share!.locked &&
    !share!.expired &&
    share!.is_active &&
    share!.files.length > 0;

  useEffect(() => {
    if (!share || !shareActive || !share.id) return;

    const signal = new SignalingClient({ url: env.signalingUrl });
    signalRef.current = signal;
    setPresence(null);

    const offStatus = signal.onStatus((status) => {
      setSignalStatus(status);
      if (status !== "ready") {
        // Never claim the host is online without a verified socket.
        setPresence(null);
      } else {
        signal.watch(share.id);
      }
    });

    const offMessage = signal.onMessage((message) => {
      if (message.type === "presence" && message.shareId === share.id) {
        setPresence(message.online);
      } else if (message.type === "error" && message.code === "SOCKET_CLOSED") {
        setPresence(null);
      }
    });

    signal.watch(share.id);
    signal.connect();

    return () => {
      offStatus();
      offMessage();
      signal.disconnect();
      if (signalRef.current === signal) signalRef.current = null;
      setPresence(null);
    };
    // Only re-connect when the identity/state of the share changes, not on
    // every metadata poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [share?.id, shareActive]);

  useEffect(() => {
    const handleVisible = () => {
      if (document.visibilityState === "visible" && signalRef.current && !signalRef.current.isReady) {
        signalRef.current.reconnect();
      }
    };
    document.addEventListener("visibilitychange", handleVisible);
    return () => document.removeEventListener("visibilitychange", handleVisible);
  }, []);

  useEffect(() => {
    return () => {
      transferRef.current?.destroy();
      transferRef.current = null;
      signalRef.current?.disconnect();
      signalRef.current = null;
    };
  }, []);

  /* ───────────────────────────── metadata polling ───────────────────────────── */

  useEffect(() => {
    if (!share || share.locked || share.expired) return;
    let cancelled = false;

    const refresh = async () => {
      if (transferRef.current) return; // don't disturb an active transfer
      try {
        const next = await getPublicShare(slug, password);
        if (cancelled || !next) return;
        setShare(next);
        setSelected((current) => {
          const ids = new Set(next.files.map((file) => file.id));
          const filtered = new Set(Array.from(current).filter((id) => ids.has(id)));
          return filtered.size === current.size ? current : filtered;
        });
      } catch {
        /* silent background refresh */
      }
    };

    const interval = window.setInterval(() => void refresh(), 30_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [share?.id, share?.locked, share?.expired, password, slug]);

  /* ───────────────────────────── selection ───────────────────────────── */

  const selectedFiles = useMemo(
    () => (share ? share.files.filter((file) => selected.has(file.id)) : []),
    [share, selected],
  );
  const selectedBytes = useMemo(
    () => selectedFiles.reduce((sum, file) => sum + Number(file.size_bytes), 0),
    [selectedFiles],
  );

  const busy =
    transferSnapshot !== null &&
    ["requesting", "connecting", "transferring", "reconnecting", "waiting-host"].includes(
      transferSnapshot.phase,
    );
  const completed =
    completion !== null || transferSnapshot?.phase === "completed";
  const failed = transferSnapshot?.phase === "error";
  const cancelled = transferSnapshot?.phase === "cancelled";

  const toggleFile = (file: PublicShareFile) => {
    if (busy || completed) return;
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(file.id)) next.delete(file.id);
      else next.add(file.id);
      return next;
    });
  };

  const selectAll = () => {
    if (!share || busy) return;
    setSelected(new Set(share.files.map((file) => file.id)));
  };

  const selectNone = () => {
    if (busy) return;
    setSelected(new Set());
  };

  /* ───────────────────────────── password gate ───────────────────────────── */

  const handleUnlock = async (event: FormEvent) => {
    event.preventDefault();
    if (unlocking) return;
    setUnlockError(null);
    if (!passwordInput) {
      setUnlockError("Enter the password to continue.");
      return;
    }
    setUnlocking(true);
    try {
      const next = await getPublicShare(slug, passwordInput);
      if (!next) {
        setShare(null);
        setNotFound(true);
        return;
      }
      if (next.locked) {
        setUnlockError("Incorrect password. Check it with the sender and try again.");
        return;
      }
      setShare(next);
      setPassword(passwordInput);
      setPasswordInput("");
      setSelected(new Set(next.files.map((file) => file.id)));
    } catch (cause) {
      setUnlockError(
        cause instanceof Error ? cause.message : "Could not unlock this share.",
      );
    } finally {
      setUnlocking(false);
    }
  };

  /* ───────────────────────────── transfer ───────────────────────────── */

  const resetTransfer = useCallback(() => {
    transferRef.current?.destroy();
    transferRef.current = null;
    setTransferSnapshot(null);
    setCompletion(null);
    setActionError(null);
    setDestinationKind(null);
  }, []);

  const handleUnavailable = useCallback(
    async (code: string) => {
      try {
        // Re-query directly so a network failure is not mistaken for a
        // deleted share (refreshShareState intentionally swallows errors).
        const result = await getPublicShare(slug, password);
        if (!result) {
          setShare(null);
          setNotFound(true);
          return;
        }
        if (result.expired || !result.is_active || result.locked) {
          setShare(result);
          setSelected(new Set(result.files.map((file) => file.id)));
          if (result.locked) {
            setPassword(null);
            setUnlockError("The sender changed the password. Enter the new one to continue.");
          }
          return;
        }
        setShare(result);
        setActionError(transferErrorMessage(code as never));
      } catch (cause) {
        setActionError(
          cause instanceof Error
            ? cause.message
            : "The transfer stopped and this share could not be re-checked.",
        );
      }
    },
    [slug, password],
  );

  const handleDownload = async () => {
    if (!share || !signalRef.current || preparing || busy) return;
    setActionError(null);

    if (selectedFiles.length === 0) {
      setActionError("Select at least one file to download.");
      return;
    }

    setPreparing(true);
    try {
      let destination: TransferDestination;
      let kind: "disk" | "buffer";

      if (supportsStreamToDisk()) {
        if (selectedFiles.length === 1) {
          const handle = await chooseSaveFile(selectedFiles[0]!.name);
          if (!handle) return;
          destination = { kind: "file", handle };
        } else {
          const handle = await chooseSaveDirectory();
          if (!handle) return;
          destination = { kind: "directory", handle, preservePaths: true };
        }
        kind = "disk";
      } else {
        destination = { kind: "buffer" };
        kind = "buffer";
      }

      transferRef.current?.destroy();
      setCompletion(null);

      const job = new ReceiverTransfer({
        share,
        fileIds: selectedFiles.map((file) => file.id),
        password,
        signaling: signalRef.current,
        destination,
        onUpdate: (snapshot) => setTransferSnapshot(snapshot),
        onComplete: (summary) => {
          setCompletion(summary);
          transferRef.current = null;
          void refreshShareState(share, password).then((next) => {
            if (next) setShare(next);
          });
        },
        onUnavailable: (code) => {
          void handleUnavailable(code);
        },
      });

      transferRef.current = job;
      setTransferSnapshot(job.snapshot);
      setDestinationKind(kind);
      job.start();

      window.setTimeout(() => {
        progressRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 80);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not start the download.";
      if (cause instanceof DOMException && cause.name === "NotAllowedError") {
        setActionError(
          "Your browser blocked the save dialog. Allow file access for DROPly and try again.",
        );
      } else {
        setActionError(message);
      }
    } finally {
      setPreparing(false);
    }
  };

  const handleCancel = () => {
    transferRef.current?.cancel();
    transferRef.current = null;
  };

  /* ───────────────────────────── render states ───────────────────────────── */

  if (loading) {
    return (
      <ShareShell>
        <div className="mx-auto flex w-full max-w-3xl flex-col items-center px-4 py-24 text-center">
          <LogoMark className="h-12 w-12 animate-pulse" />
          <div className="mt-5 flex items-center gap-2 text-sm text-muted">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading share…
          </div>
        </div>
      </ShareShell>
    );
  }

  if (notFound) {
    return (
      <ShareShell>
        <NotFoundView
          title="Share not found"
          description="This link does not exist, was deleted, or the address was mistyped. Ask the sender for a fresh link."
        />
      </ShareShell>
    );
  }

  if (loadError || !share) {
    return (
      <ShareShell>
        <div className="mx-auto max-w-md px-4 py-24 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-danger/25 bg-danger/10 text-danger">
            <AlertCircle className="h-5 w-5" />
          </div>
          <h1 className="mt-4 font-display text-xl font-semibold text-white">
            Could not load this share
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">{loadError}</p>
          <Button
            variant="secondary"
            className="mt-5"
            onClick={() => void loadShare(null)}
            leftIcon={<RefreshCw className="h-4 w-4" />}
          >
            Try again
          </Button>
        </div>
      </ShareShell>
    );
  }

  if (share.expired || isExpired(share.expires_at)) {
    return (
      <ShareShell>
        <ExpiredShareView share={share} />
      </ShareShell>
    );
  }

  if (share.locked) {
    return (
      <ShareShell>
        <PasswordGate
          share={share}
          passwordInput={passwordInput}
          setPasswordInput={setPasswordInput}
          error={unlockError}
          unlocking={unlocking}
          onSubmit={handleUnlock}
        />
      </ShareShell>
    );
  }

  if (!share.is_active) {
    return (
      <ShareShell>
        <InactiveShareView onRefresh={() => void loadShare(password)} />
      </ShareShell>
    );
  }

  if (share.files.length === 0) {
    return (
      <ShareShell>
        <InactiveShareView empty onRefresh={() => void loadShare(password)} />
      </ShareShell>
    );
  }

  /* ───────────────────────────── active share ───────────────────────────── */

  const totalDownloads = Number(share.download_count || 0);
  const visibleFiles = showAllFiles ? share.files : share.files.slice(0, VISIBLE_FILES_LIMIT);

  return (
    <ShareShell>
      <div className="relative border-b border-ink-600/50">
        <div className="pointer-events-none absolute inset-0 -z-10 bg-grid opacity-40 [mask-image:radial-gradient(ellipse_at_top,black,transparent_75%)]" />
        <div className="mx-auto w-full max-w-5xl px-4 pb-8 pt-8 sm:px-6 sm:pt-10 lg:px-8">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <Avatar
                  src={share.owner.avatar_url}
                  name={share.owner.display_name}
                  className="h-7 w-7"
                />
                <p className="text-xs text-muted">
                  Shared by{" "}
                  <span className="font-medium text-white/90">{share.owner.display_name}</span>
                </p>
              </div>
              <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                {share.name}
              </h1>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <HostPill state={hostState} />
                {share.requires_password && (
                  <Badge variant="neutral">
                    <Lock className="h-3 w-3" /> Password protected
                  </Badge>
                )}
                <Badge variant="neutral">
                  <Clock className="h-3 w-3" />
                  {share.expires_at
                    ? `Expires ${formatDateTime(share.expires_at)}`
                    : "Never expires"}
                </Badge>
              </div>
            </div>

            <div className="flex shrink-0 flex-col items-start gap-3 sm:items-end">
              <button
                type="button"
                onClick={() => {
                  void copyText(window.location.href).then((ok) => {
                    if (!ok) return;
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1800);
                  });
                }}
                className={buttonClasses({ variant: "secondary", size: "sm" })}
              >
                {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "Copied" : "Copy link"}
              </button>
              <div className="flex items-center gap-2 text-[11px] text-muted">
                <span>{formatNumber(share.file_count)} files</span>
                <span className="h-1 w-1 rounded-full bg-ink-500" />
                <span>{formatBytes(share.total_size)}</span>
                <span className="h-1 w-1 rounded-full bg-ink-500" />
                <span>
                  {formatNumber(totalDownloads)} download{totalDownloads === 1 ? "" : "s"}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        <div className="grid items-start gap-5 lg:grid-cols-[1.5fr_1fr]">
          {/* Files */}
          <div className="rounded-2xl border border-ink-600/80 bg-ink-850/70">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-600/60 px-4 py-3.5 sm:px-5">
              <div>
                <h2 className="font-display text-[15px] font-semibold text-white">
                  Files in this share
                </h2>
                <p className="mt-0.5 text-[11px] text-muted">
                  {busy
                    ? "Selection is locked while the download runs."
                    : "Select what you want, then start the direct download."}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={selectAll}
                  disabled={busy || selected.size === share.files.length}
                  className="rounded-lg border border-ink-600 bg-ink-900/60 px-2.5 py-1.5 text-[11px] font-medium text-muted transition-colors hover:text-white disabled:opacity-40"
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={selectNone}
                  disabled={busy || selected.size === 0}
                  className="rounded-lg border border-ink-600 bg-ink-900/60 px-2.5 py-1.5 text-[11px] font-medium text-muted transition-colors hover:text-white disabled:opacity-40"
                >
                  Clear
                </button>
              </div>
            </div>

            <ul className="max-h-[480px] divide-y divide-ink-600/50 overflow-y-auto">
              {visibleFiles.map((file) => {
                const checked = selected.has(file.id);
                const state = transferSnapshot?.files.find((item) => item.fileId === file.id);
                const progress =
                  state && state.size > 0 ? Math.min(1, state.transferred / state.size) : 0;
                return (
                  <li key={file.id}>
                    <label
                      className={`flex cursor-pointer items-center gap-3 px-4 py-3 transition-colors sm:px-5 ${
                        busy || completed ? "cursor-default" : "hover:bg-ink-900/60"
                      }`}
                    >
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                          checked
                            ? "border-violet-400 bg-violet-500 text-white"
                            : "border-ink-500 bg-ink-950/60"
                        }`}
                      >
                        {checked && <Check className="h-3 w-3" />}
                      </span>
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={checked}
                        disabled={busy || completed}
                        onChange={() => toggleFile(file)}
                        aria-label={`Select ${file.name}`}
                      />
                      <FileTypeIcon
                        name={file.name}
                        mime={file.mime_type}
                        className="h-9 w-9 rounded-lg"
                        iconClassName="h-4 w-4"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium text-white" title={file.relative_path ?? file.name}>
                          {file.relative_path ? (
                            <>
                              <span className="text-muted">
                                {file.relative_path.replace(/[^/\\]+$/, "")}
                              </span>
                              {file.name}
                            </>
                          ) : (
                            file.name
                          )}
                        </p>
                        <div className="mt-1 flex items-center gap-2">
                          <span className="shrink-0 font-mono text-[10px] text-muted">
                            {formatBytes(Number(file.size_bytes))}
                          </span>
                          {state && state.status !== "pending" && (
                            <>
                              <span className="h-1 flex-1 overflow-hidden rounded-full bg-ink-700">
                                <span
                                  className={`block h-full rounded-full ${
                                    state.status === "done"
                                      ? "bg-success"
                                      : state.status === "error"
                                        ? "bg-danger"
                                        : "bg-gradient-to-r from-violet-600 to-violet-400"
                                  }`}
                                  style={{ width: `${state.status === "done" ? 100 : progress * 100}%` }}
                                />
                              </span>
                              <span className="shrink-0 text-[10px] text-muted">
                                {state.status === "done"
                                  ? "Done"
                                  : state.status === "error"
                                    ? "Failed"
                                    : `${Math.round(progress * 100)}%`}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                      {state?.status === "done" && (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
                      )}
                    </label>
                  </li>
                );
              })}
            </ul>

            {share.files.length > VISIBLE_FILES_LIMIT && (
              <button
                type="button"
                onClick={() => setShowAllFiles((value) => !value)}
                className="flex w-full items-center justify-center gap-1.5 border-t border-ink-600/60 py-3 text-xs font-medium text-muted transition-colors hover:bg-ink-900/50 hover:text-white"
              >
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${showAllFiles ? "rotate-180" : ""}`}
                />
                {showAllFiles
                  ? "Show fewer files"
                  : `Show all ${share.files.length.toLocaleString()} files`}
              </button>
            )}
          </div>

          {/* Action column */}
          <div className="space-y-4 lg:sticky lg:top-20">
            <div ref={progressRef} className="rounded-2xl border border-ink-600/80 bg-ink-850/80 p-5 shadow-soft">
              <HostStatusPanel state={hostState} />

              <div className="mt-4 flex items-center justify-between text-xs">
                <span className="text-muted">Selected</span>
                <span className="font-medium text-white">
                  {selectedFiles.length} of {share.files.length} file
                  {share.files.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between text-xs">
                <span className="text-muted">Download size</span>
                <span className="font-mono text-white">{formatBytes(selectedBytes)}</span>
              </div>

              {completion ? (
                <CompletedPanel
                  summary={completion}
                  destinationKind={destinationKind}
                  onAgain={resetTransfer}
                />
              ) : (
                <>
                  {busy || failed || cancelled ? (
                    <div className="mt-4">
                      <TransferProgress
                        snapshot={transferSnapshot}
                        destinationKind={destinationKind}
                        onCancel={handleCancel}
                        onRetry={() => {
                          resetTransfer();
                        }}
                        error={actionError}
                      />
                    </div>
                  ) : (
                    <>
                      {actionError && (
                        <div className="mt-4 flex items-start gap-2 rounded-xl border border-danger/25 bg-danger/[0.06] p-3 text-[11px] leading-relaxed text-danger">
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          {actionError}
                        </div>
                      )}

                      <Button
                        variant="primary"
                        size="lg"
                        className="mt-4 w-full"
                        disabled={
                          hostState === "offline" ||
                          hostState === "checking" ||
                          selectedFiles.length === 0 ||
                          preparing
                        }
                        loading={preparing || hostState === "checking"}
                        onClick={() => void handleDownload()}
                        leftIcon={
                          hostState === "offline" ? (
                            <WifiOff className="h-4 w-4" />
                          ) : (
                            <Download className="h-4 w-4" />
                          )
                        }
                      >
                        {preparing
                          ? "Preparing download…"
                          : hostState === "offline"
                            ? "Host offline"
                            : hostState === "checking"
                              ? "Checking host…"
                              : selectedFiles.length === 0
                                ? "Select files"
                                : `Download ${selectedFiles.length} file${
                                    selectedFiles.length === 1 ? "" : "s"
                                  }`}
                      </Button>

                      <p className="mt-3 text-center text-[11px] leading-relaxed text-muted/80">
                        {supportsStreamToDisk()
                          ? selectedFiles.length > 1
                            ? "You'll choose a destination folder. Folder structure is preserved."
                            : "You'll choose where to save the file. Bytes stream straight to disk."
                          : "This browser holds the download in memory and saves it when complete. For very large files, use desktop Chrome or Edge."}
                      </p>
                    </>
                  )}
                </>
              )}
            </div>

            <div className="space-y-2.5 rounded-2xl border border-ink-600/80 bg-ink-900/40 p-4">
              <p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                Files travel directly from the sender&apos;s browser over an encrypted WebRTC
                connection. DROPly never stores file contents.
              </p>
              <p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted">
                <Wifi className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-300" />
                If the connection drops, this page keeps completed bytes and resumes from the exact
                offset — no restart.
              </p>
              <p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted">
                <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />
                Keep this tab open while downloading. The sender must keep their DROPly tab open
                too.
              </p>
            </div>

            <div className="flex items-center justify-center gap-2 text-[10px] text-muted/60">
              <Sparkles className="h-3 w-3" />
              Powered by DROPly · direct peer-to-peer sharing
            </div>
          </div>
        </div>
      </div>
    </ShareShell>
  );
}

/* ───────────────────────────── status widgets ───────────────────────────── */

function HostPill({ state }: { state: HostState }) {
  if (state === "online") {
    return (
      <Badge variant="success" className="gap-1.5">
        <StatusDot tone="success" />
        Host online
      </Badge>
    );
  }
  if (state === "offline") {
    return (
      <Badge variant="warning" className="gap-1.5">
        <StatusDot tone="warning" pulse={false} />
        Host offline
      </Badge>
    );
  }
  return (
    <Badge variant="neutral" className="gap-1.5">
      <Spinner className="h-2.5 w-2.5 border" />
      Checking host status…
    </Badge>
  );
}

function HostStatusPanel({ state }: { state: HostState }) {
  if (state === "online") {
    return (
      <div className="rounded-xl border border-success/20 bg-success/[0.05] p-3.5">
        <p className="flex items-center gap-2 text-[13px] font-medium text-white">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success/50" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-success" />
          </span>
          Host online
        </p>
        <p className="mt-1 text-[11px] leading-relaxed text-muted">
          The sender&apos;s browser is connected and verified. Your download starts directly from
          their device.
        </p>
      </div>
    );
  }

  if (state === "offline") {
    return (
      <div className="rounded-xl border border-warning/20 bg-warning/[0.05] p-3.5">
        <p className="flex items-center gap-2 text-[13px] font-medium text-white">
          <WifiOff className="h-3.5 w-3.5 text-warning" />
          Host offline
        </p>
        <p className="mt-1 text-[11px] leading-relaxed text-muted">
          The sender&apos;s browser is not connected right now. This page updates automatically when
          they come back — you don&apos;t need to reload.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-ink-600 bg-ink-900/60 p-3.5">
      <p className="flex items-center gap-2 text-[13px] font-medium text-white">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-muted" />
        Checking host availability…
      </p>
      <p className="mt-1 text-[11px] leading-relaxed text-muted">
        Waiting for the signaling server to confirm whether the sender&apos;s browser is online.
      </p>
    </div>
  );
}

/* ───────────────────────────── transfer panels ───────────────────────────── */

function TransferProgress({
  snapshot,
  destinationKind,
  onCancel,
  onRetry,
  error,
}: {
  snapshot: TransferSnapshot | null;
  destinationKind: "disk" | "buffer" | null;
  onCancel: () => void;
  onRetry: () => void;
  error: string | null;
}) {
  if (!snapshot) return null;

  if (snapshot.phase === "error") {
    return (
      <div className="rounded-xl border border-danger/25 bg-danger/[0.05] p-3.5">
        <p className="flex items-center gap-2 text-[13px] font-medium text-white">
          <TriangleAlert className="h-3.5 w-3.5 text-danger" />
          Download failed
        </p>
        <p className="mt-1 text-[11px] leading-relaxed text-muted">
          {snapshot.error ?? error ?? "The transfer could not be completed."}
        </p>
        <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" />
          Try again
        </Button>
      </div>
    );
  }

  if (snapshot.phase === "cancelled") {
    return (
      <div className="rounded-xl border border-ink-600 bg-ink-900/60 p-3.5">
        <p className="flex items-center gap-2 text-[13px] font-medium text-white">
          <X className="h-3.5 w-3.5 text-muted" />
          Download cancelled
        </p>
        <p className="mt-1 text-[11px] leading-relaxed text-muted">
          Partial data that was already written is kept for this session only if you restart through
          this page.
        </p>
        <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" />
          Start again
        </Button>
      </div>
    );
  }

  const inProgress = ["requesting", "connecting", "transferring", "reconnecting", "waiting-host"].includes(
    snapshot.phase,
  );
  if (!inProgress) return null;

  const percent =
    snapshot.totalBytes > 0
      ? Math.min(1, snapshot.transferredBytes / snapshot.totalBytes)
      : 0;

  return (
    <div className="rounded-xl border border-violet-500/20 bg-violet-500/[0.05] p-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-medium text-white">
          {snapshot.phase === "transferring"
            ? "Downloading"
            : snapshot.phase === "requesting"
              ? "Contacting host…"
              : snapshot.phase === "connecting"
                ? "Connecting directly…"
                : snapshot.phase === "waiting-host"
                  ? "Waiting for host"
                  : "Resuming…"}
        </p>
        <span className="font-mono text-[11px] text-violet-200">
          {snapshot.totalBytes > 0
            ? `${formatBytes(snapshot.transferredBytes)} / ${formatBytes(snapshot.totalBytes)}`
            : "—"}
        </span>
      </div>

      <Progress
        value={percent}
        indeterminate={snapshot.phase !== "transferring"}
        className="mt-3"
      />

      <div className="mt-2 flex items-center justify-between text-[10px] text-muted">
        <span>
          {snapshot.phase === "transferring"
            ? `${formatSpeed(snapshot.speed)} · ${formatDuration(snapshot.etaSeconds)} left`
            : snapshot.message}
        </span>
        <span className="font-mono">{Math.round(percent * 100)}%</span>
      </div>

      {snapshot.phase === "waiting-host" && (
        <p className="mt-2 rounded-lg bg-ink-950/50 px-2.5 py-2 text-[11px] leading-relaxed text-warning/90">
          The connection dropped or the host went offline. Keep this tab open — the download resumes
          from the exact byte already received when the sender reconnects.
        </p>
      )}

      {destinationKind === "buffer" && snapshot.phase === "transferring" && (
        <p className="mt-2 text-[10px] leading-relaxed text-muted/70">
          This browser saves each file when it completes. Allow multiple downloads if prompted.
        </p>
      )}

      <button
        type="button"
        onClick={onCancel}
        className="mt-3 inline-flex items-center gap-1.5 text-[11px] font-medium text-muted transition-colors hover:text-danger"
      >
        <X className="h-3 w-3" />
        Cancel download
      </button>
    </div>
  );
}

function CompletedPanel({
  summary,
  destinationKind,
  onAgain,
}: {
  summary: { files: number; bytes: number };
  destinationKind: "disk" | "buffer" | null;
  onAgain: () => void;
}) {
  return (
    <div className="mt-4">
      <div className="rounded-xl border border-success/20 bg-success/[0.05] p-4 text-center">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full border border-success/25 bg-success/10 text-success">
          <CheckCircle2 className="h-5 w-5" />
        </div>
        <p className="mt-2.5 font-display text-sm font-semibold text-white">Download complete</p>
        <p className="mt-1 text-[11px] leading-relaxed text-muted">
          {summary.files} file{summary.files === 1 ? "" : "s"} · {formatBytes(summary.bytes)}
          {destinationKind === "disk"
            ? " — saved to your chosen location."
            : " — handed to your browser's downloads."}
        </p>
        <div className="mt-3 flex justify-center gap-2">
          <Button variant="secondary" size="sm" onClick={onAgain}>
            <RefreshCw className="h-3.5 w-3.5" />
            Download again
          </Button>
        </div>
      </div>
      {destinationKind === "buffer" && (
        <p className="mt-2 text-center text-[10px] text-muted/70">
          If multiple files were selected, your browser may ask to allow multiple downloads.
        </p>
      )}
    </div>
  );
}

/* ───────────────────────────── password gate ───────────────────────────── */

function PasswordGate({
  share,
  passwordInput,
  setPasswordInput,
  error,
  unlocking,
  onSubmit,
}: {
  share: PublicShare;
  passwordInput: string;
  setPasswordInput: (value: string) => void;
  error: string | null;
  unlocking: boolean;
  onSubmit: (event: FormEvent) => Promise<void>;
}) {
  return (
    <div className="relative">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-grid opacity-40 [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]" />
      <div className="mx-auto w-full max-w-md px-4 py-14 sm:py-20">
        <div className="overflow-hidden rounded-3xl border border-ink-600 bg-ink-850/90 shadow-soft">
          <div className="border-b border-ink-600/70 p-6 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-violet-500/25 bg-violet-500/10 text-violet-200">
              <Lock className="h-5 w-5" />
            </div>
            <p className="mt-4 text-[11px] font-medium uppercase tracking-[0.16em] text-muted">
              Password protected
            </p>
            <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight text-white">
              {share.name}
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-muted">
              Shared by {share.owner.display_name}. Enter the password from the sender to see the
              files.
            </p>
            <p className="mt-3 flex items-center justify-center gap-2 text-[11px] text-muted/70">
              <span>{formatNumber(share.file_count)} files</span>
              <span className="h-1 w-1 rounded-full bg-ink-500" />
              <span>{formatBytes(share.total_size)}</span>
            </p>
          </div>

          <form onSubmit={(event) => void onSubmit(event)} className="space-y-4 p-6">
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-danger/25 bg-danger/[0.06] p-3 text-xs leading-relaxed text-danger"
              >
                {error}
              </div>
            )}
            <Field label="Password" htmlFor="share-unlock-password">
              <PasswordInput
                id="share-unlock-password"
                value={passwordInput}
                onChange={(event) => setPasswordInput(event.target.value)}
                placeholder="Enter share password"
                autoComplete="current-password"
                autoFocus
                maxLength={128}
              />
            </Field>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full"
              loading={unlocking}
              leftIcon={<Lock className="h-4 w-4" />}
            >
              Unlock share
            </Button>
            <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted/70">
              <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0" />
              The password is checked server-side and never stored in this page. Wrong guesses are
              rate-limited.
            </p>
          </form>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────────── paused / empty ───────────────────────────── */

function InactiveShareView({
  empty = false,
  onRefresh,
}: {
  empty?: boolean;
  onRefresh: () => void;
}) {
  return (
    <div className="mx-auto w-full max-w-lg px-4 py-16 text-center sm:py-24">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-warning/25 bg-warning/10 text-warning">
        {empty ? <FileQuestion className="h-6 w-6" /> : <PauseCircle className="h-6 w-6" />}
      </div>
      <h1 className="mt-5 font-display text-2xl font-semibold tracking-tight text-white">
        {empty ? "This share has no files yet" : "This share is paused"}
      </h1>
      <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-muted">
        {empty
          ? "The sender created this link but has not added any files. Check back later — the link is still valid."
          : "The sender paused downloads for this link. It will work again when they resume it. This page can check again for you."}
      </p>
      <div className="mt-5 flex flex-col items-center justify-center gap-2 sm:flex-row">
        <Button
          variant="secondary"
          onClick={onRefresh}
          leftIcon={<RefreshCw className="h-4 w-4" />}
        >
          Check again
        </Button>
        <Link to="/" className={buttonClasses({ variant: "ghost" })}>
          Go to DROPly home
        </Link>
      </div>
      <p className="mt-6 inline-flex items-center gap-1.5 rounded-full border border-ink-600 bg-ink-900/60 px-3 py-1.5 text-[11px] text-muted">
        <Clock className="h-3 w-3" />
        This link remains reserved for the sender
      </p>
    </div>
  );
}
