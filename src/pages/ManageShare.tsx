import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FilePlus2,
  HardDrive,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Unlink,
  X,
} from "lucide-react";
import { SectionTitle } from "@/components/layout/PageHeader";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Field, Input, PasswordInput } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { EmptyState } from "@/components/ui/EmptyState";
import { FileTypeIcon } from "@/components/ui/FileTypeIcon";
import { ShareLinkBox } from "@/components/share/CopyField";
import { ShareStateBadge } from "@/components/share/ShareCard";
import { useHost } from "@/context/HostContext";
import { useToast } from "@/context/ToastContext";
import {
  addShareFiles,
  deleteShare,
  deleteShareFile,
  isSlugAvailable,
  setSharePassword,
  updateShare,
} from "@/lib/api";
import type { ShareFileRow, ShareWithFiles } from "@/lib/database.types";
import {
  formatBytes,
  formatDateTime,
  formatNumber,
  formatRelative,
  isExpired,
} from "@/lib/format";
import {
  deleteBundle,
  filesToLocalFiles,
  pickFilesWithHandles,
  supportsFileSystemAccess,
  toCreateShareFileInput,
  type LocalFile,
} from "@/lib/local-files";
import { shareUrl, toDateTimeLocal } from "@/lib/share-links";
import { deriveShareState } from "@/lib/share-state";
import { slugValidationError } from "@/lib/slug";
import { cn } from "@/lib/utils";

const MAX_FILES = 10_000;

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}

export default function ManageShare() {
  const { shareId = "" } = useParams();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const {
    snapshot,
    refresh,
    restoreAccess,
    relinkFiles,
    noteFileRemoved,
    attachLocalFiles,
  } = useHost();

  const share = snapshot.shares.find((item) => item.id === shareId);
  const [notFound, setNotFound] = useState(false);

  // If the share is not in the snapshot shortly after load, it was deleted.
  useEffect(() => {
    if (!snapshot.loaded) {
      setNotFound(false);
      return;
    }
    if (share) {
      setNotFound(false);
      return;
    }
    const timer = window.setTimeout(() => setNotFound(true), 900);
    return () => window.clearTimeout(timer);
  }, [snapshot.loaded, share]);

  if (!snapshot.loaded) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-40 animate-pulse rounded-lg bg-ink-800/70" />
        <div className="h-28 animate-pulse rounded-2xl border border-ink-600/60 bg-ink-850/50" />
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <div className="h-96 animate-pulse rounded-2xl border border-ink-600/60 bg-ink-850/50" />
          <div className="h-96 animate-pulse rounded-2xl border border-ink-600/60 bg-ink-850/50" />
        </div>
      </div>
    );
  }

  if (!share) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-ink-600 bg-ink-850/70">
        <EmptyState
          icon={<AlertCircle className="h-5 w-5" />}
          title={notFound ? "Share not found" : "Loading share…"}
          description={
            notFound
              ? "This share may have been deleted, or it belongs to another account."
              : "Waiting for your shares to sync."
          }
          action={
            <Link to="/app/shares" className={buttonClasses({ variant: "secondary", size: "sm" })}>
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to shares
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <ManageShareContent
      key={share.id}
      share={share}
      onDeleted={() => navigate("/app/shares", { replace: true })}
      snapshot={snapshot}
      refresh={refresh}
      restoreAccess={restoreAccess}
      relinkFiles={relinkFiles}
      noteFileRemoved={noteFileRemoved}
      attachLocalFiles={attachLocalFiles}
      pushToast={pushToast}
    />
  );
}

interface ContentProps {
  share: ShareWithFiles;
  snapshot: ReturnType<typeof useHost>["snapshot"];
  refresh: () => Promise<void>;
  restoreAccess: (shareId: string) => Promise<{ restored: boolean; message: string | null }>;
  relinkFiles: (
    shareId: string,
    files: LocalFile[],
  ) => Promise<{ matched: number; total: number; persisted: boolean }>;
  noteFileRemoved: (shareId: string, fileId: string) => Promise<void>;
  attachLocalFiles: (shareId: string, files: LocalFile[], persisted: boolean) => Promise<void>;
  pushToast: ReturnType<typeof useToast>["pushToast"];
  onDeleted: () => void;
}

function ManageShareContent({
  share,
  snapshot,
  refresh,
  restoreAccess,
  relinkFiles,
  noteFileRemoved,
  attachLocalFiles,
  pushToast,
  onDeleted,
}: ContentProps) {
  const state = deriveShareState(share, snapshot);
  const local = snapshot.local[share.id];
  const url = shareUrl(share.slug);

  /* ───────────── details form ───────────── */
  const [name, setName] = useState(share.name);
  const [slug, setSlug] = useState(share.slug);
  const [expiryLocal, setExpiryLocal] = useState(toDateTimeLocal(share.expires_at));
  const [slugStatus, setSlugStatus] = useState<"idle" | "checking" | "available" | "taken" | "invalid">("idle");
  const [savingDetails, setSavingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);

  const normalizedSlug = slug.trim().toLowerCase();
  const slugChanged = normalizedSlug !== share.slug;

  useEffect(() => {
    if (!slugChanged) {
      setSlugStatus("idle");
      return;
    }
    const validation = slugValidationError(normalizedSlug);
    if (validation) {
      setSlugStatus("invalid");
      return;
    }
    let cancelled = false;
    setSlugStatus("checking");
    const timer = window.setTimeout(() => {
      void isSlugAvailable(normalizedSlug, share.id)
        .then((available) => {
          if (!cancelled) setSlugStatus(available ? "available" : "taken");
        })
        .catch(() => {
          if (!cancelled) setSlugStatus("idle");
        });
    }, 450);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [normalizedSlug, slugChanged, share.id]);

  const detailsDirty =
    name.trim() !== share.name ||
    normalizedSlug !== share.slug ||
    (toDateTimeLocal(share.expires_at) || "") !== (expiryLocal || "");

  const handleSaveDetails = async (event: FormEvent) => {
    event.preventDefault();
    if (savingDetails) return;
    setDetailsError(null);
    const trimmed = name.trim();
    if (!trimmed) {
      setDetailsError("Share name cannot be empty.");
      return;
    }
    const validation = slugValidationError(normalizedSlug);
    if (validation) {
      setDetailsError(validation);
      return;
    }
    if (slugStatus === "taken") {
      setDetailsError("That link is already taken.");
      return;
    }

    let expiresAt: string | null = null;
    if (expiryLocal) {
      const date = new Date(expiryLocal);
      if (Number.isNaN(date.getTime())) {
        setDetailsError("Choose a valid expiry date.");
        return;
      }
      if (date.getTime() <= Date.now() && toDateTimeLocal(share.expires_at) !== expiryLocal) {
        setDetailsError("The expiry date must be in the future.");
        return;
      }
      expiresAt = date.toISOString();
    }

    setSavingDetails(true);
    try {
      await updateShare({
        shareId: share.id,
        name: trimmed,
        slug: normalizedSlug,
        expiresAt,
        isActive: share.is_active,
      });
      await refresh();
      setName(trimmed);
      setSlug(normalizedSlug);
      pushToast({ tone: "success", title: "Share updated" });
    } catch (cause) {
      setDetailsError(errorMessage(cause, "Could not update the share."));
    } finally {
      setSavingDetails(false);
    }
  };

  /* ───────────── pause / resume ───────────── */
  const [togglingActive, setTogglingActive] = useState(false);
  const handleToggleActive = async () => {
    if (togglingActive) return;
    setTogglingActive(true);
    try {
      await updateShare({
        shareId: share.id,
        name: share.name,
        slug: share.slug,
        expiresAt: share.expires_at,
        isActive: !share.is_active,
      });
      await refresh();
      pushToast({
        tone: "success",
        title: share.is_active ? "Share paused" : "Share resumed",
        description: share.is_active
          ? "Recipients can see the link, but transfers are blocked until you resume."
          : "It will go back online automatically if your files are available.",
      });
    } catch (cause) {
      pushToast({
        tone: "error",
        title: "Could not update share state",
        description: errorMessage(cause, "Please try again."),
      });
    } finally {
      setTogglingActive(false);
    }
  };

  /* ───────────── password ───────────── */
  const [newPassword, setNewPassword] = useState("");
  const [passwordAction, setPasswordAction] = useState<"save" | "remove" | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const handlePassword = async (remove: boolean) => {
    if (passwordAction) return;
    setPasswordError(null);
    if (!remove && (newPassword.length < 4 || newPassword.length > 128)) {
      setPasswordError("Password must be between 4 and 128 characters.");
      return;
    }
    setPasswordAction(remove ? "remove" : "save");
    try {
      await setSharePassword(share.id, remove ? null : newPassword);
      await refresh();
      setNewPassword("");
      pushToast({
        tone: "success",
        title: remove ? "Password removed" : share.has_password ? "Password changed" : "Password set",
        description: remove
          ? "Anyone with the link can download while you are online."
          : "Recipients must enter the password before a transfer starts.",
      });
    } catch (cause) {
      setPasswordError(errorMessage(cause, "Could not update the password."));
    } finally {
      setPasswordAction(null);
    }
  };

  /* ───────────── add files ───────────── */
  const addFileInputRef = useRef<HTMLInputElement>(null);
  const relinkInputRef = useRef<HTMLInputElement>(null);
  const [addingFiles, setAddingFiles] = useState(false);

  const handleAddFiles = async (picked: LocalFile[]) => {
    if (picked.length === 0) return;

    // Local bundles are keyed by path + name + size, so adding an exact
    // duplicate would create a DB row without a local counterpart.
    const existingKeys = new Set(
      share.share_files.map(
        (file) => `${file.relative_path ?? ""}|${file.name}|${Number(file.size_bytes)}`,
      ),
    );
    const unique = picked.filter(
      (file) => !existingKeys.has(`${file.relativePath ?? ""}|${file.name}|${file.size}`),
    );
    const duplicates = picked.length - unique.length;

    if (unique.length === 0) {
      pushToast({
        tone: "info",
        title: "Already in this share",
        description: "Those files match files that are already listed.",
      });
      return;
    }
    if (duplicates > 0) {
      pushToast({
        tone: "info",
        title: `${duplicates} duplicate${duplicates === 1 ? "" : "s"} skipped`,
        description: "Files with the same path, name and size are already in this share.",
      });
    }
    if (share.share_files.length + unique.length > MAX_FILES) {
      pushToast({
        tone: "error",
        title: "Too many files",
        description: `A share can list at most ${MAX_FILES.toLocaleString()} files.`,
      });
      return;
    }
    setAddingFiles(true);
    try {
      await addShareFiles(share.id, unique.map(toCreateShareFileInput));
      await attachLocalFiles(share.id, unique, true);
      pushToast({
        tone: "success",
        title: `${unique.length} file${unique.length === 1 ? "" : "s"} added`,
        description: "They are hosted from this device with the rest of the share.",
      });
    } catch (cause) {
      pushToast({
        tone: "error",
        title: "Could not add files",
        description: errorMessage(cause, "Please try again."),
      });
    } finally {
      setAddingFiles(false);
    }
  };

  const handleAddFilesClick = async () => {
    if (addingFiles) return;
    if (!supportsFileSystemAccess()) {
      addFileInputRef.current?.click();
      return;
    }
    try {
      const picked = await pickFilesWithHandles();
      await handleAddFiles(picked);
    } catch (cause) {
      pushToast({
        tone: "error",
        title: "Could not open file picker",
        description: errorMessage(cause, "Please try again."),
      });
    }
  };

  /* ───────────── relink / restore ───────────── */
  const [restoring, setRestoring] = useState(false);
  const handleRestore = async () => {
    setRestoring(true);
    try {
      const result = await restoreAccess(share.id);
      if (result.restored) {
        pushToast({ tone: "success", title: "File access restored", description: "This share is going back online." });
      } else {
        pushToast({
          tone: "error",
          title: "Access not restored",
          description: result.message ?? "The browser did not grant access.",
        });
      }
    } finally {
      setRestoring(false);
    }
  };

  const handleRelink = async (picked: LocalFile[]) => {
    if (picked.length === 0) return;
    const result = await relinkFiles(share.id, picked);
    if (result.matched === 0) {
      pushToast({
        tone: "error",
        title: "No files matched",
        description: "Pick the original files (names and sizes must match the share).",
      });
      return;
    }
    const complete = result.matched === result.total;
    pushToast({
      tone: complete ? "success" : "info",
      title: complete
        ? `Re-linked ${result.matched} file${result.matched === 1 ? "" : "s"}`
        : `Matched ${result.matched} of ${result.total} files`,
      description: complete
        ? result.persisted
          ? "Local references saved. The share can go online again."
          : "Linked for this session only — browser storage was full."
        : "Some files are still missing. Pick the remaining originals to finish.",
    });
  };

  /* ───────────── file deletion ───────────── */
  const [fileToDelete, setFileToDelete] = useState<ShareFileRow | null>(null);
  const [deletingFile, setDeletingFile] = useState(false);

  const confirmDeleteFile = async () => {
    if (!fileToDelete || deletingFile) return;
    setDeletingFile(true);
    try {
      await deleteShareFile(fileToDelete.id);
      await noteFileRemoved(share.id, fileToDelete.id);
      pushToast({ tone: "success", title: "File removed from share" });
      setFileToDelete(null);
    } catch (cause) {
      pushToast({
        tone: "error",
        title: "Could not remove file",
        description: errorMessage(cause, "Please try again."),
      });
    } finally {
      setDeletingFile(false);
    }
  };

  /* ───────────── delete share ───────────── */
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);

  const handleDeleteShare = async () => {
    if (deleting || deleteConfirm.trim().toLowerCase() !== share.slug.toLowerCase()) return;
    setDeleting(true);
    try {
      await deleteShare(share.id);
      await deleteBundle(share.id);
      await refresh();
      pushToast({ tone: "success", title: "Share deleted", description: "The link no longer works for anyone." });
      onDeleted();
    } catch (cause) {
      pushToast({
        tone: "error",
        title: "Could not delete share",
        description: errorMessage(cause, "Please try again."),
      });
      setDeleting(false);
    }
  };

  /* ───────────── derived ───────────── */
  const activeTransfers = snapshot.activeTransfers.filter(
    (transfer) => transfer.shareId === share.id && transfer.phase !== "completed" && transfer.phase !== "failed",
  );
  const expired = isExpired(share.expires_at);
  const missingSet = new Set(local?.missingFileIds ?? []);
  const toggleDisabled = togglingActive || expired;

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/app/shares"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted transition-colors hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          All shares
        </Link>
      </div>

      {/* Header card */}
      <div className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="min-w-0 truncate font-display text-2xl font-semibold tracking-tight text-white">
                {share.name}
              </h1>
              <ShareStateBadge state={state} />
              {share.has_password && (
                <Badge variant="neutral">
                  <Lock className="h-3 w-3" /> Password
                </Badge>
              )}
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">{state.detail}</p>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <Download className="h-3 w-3" />
                {formatNumber(share.download_count)} download{share.download_count === 1 ? "" : "s"}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-3 w-3" />
                {share.expires_at ? `Expires ${formatDateTime(share.expires_at)}` : "Never expires"}
              </span>
              <span>Created {formatDateTime(share.created_at)}</span>
              {share.last_online_at && (
                <span>Last hosted {formatRelative(share.last_online_at)}</span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleToggleActive()}
              disabled={toggleDisabled}
              title={expired ? "Set a future expiry date before pausing or resuming" : undefined}
              className={buttonClasses({
                variant: share.is_active ? "secondary" : "primary",
                size: "md",
              })}
            >
              {togglingActive ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : share.is_active ? (
                <Pause className="h-4 w-4" />
              ) : (
                <Play className="h-4 w-4" />
              )}
              {share.is_active ? "Pause share" : "Resume share"}
            </button>
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className={buttonClasses({ variant: "secondary", size: "md" })}
            >
              <ExternalLink className="h-4 w-4" />
              Open page
            </a>
          </div>
        </div>

        <div className="mt-5">
          <p className="kv-label mb-2">Share link</p>
          <ShareLinkBox url={url} />
        </div>

        {activeTransfers.length > 0 && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-violet-500/20 bg-violet-500/[0.06] px-3 py-2.5 text-xs text-violet-100">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-violet-400/60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-violet-400" />
            </span>
            {activeTransfers.length} transfer{activeTransfers.length === 1 ? "" : "s"} running from this
            browser for this share right now.
          </div>
        )}
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[1.35fr_1fr]">
        {/* ───────────── Left column ───────────── */}
        <div className="space-y-6">
          {/* Hosting / local files */}
          <section className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5 sm:p-6">
            <SectionTitle
              title="Hosting on this device"
              description="The share only goes online when these files are readable here."
              actions={
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void refresh()}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                >
                  Re-check
                </Button>
              }
            />

            <div className="mt-4 space-y-3">
              {local?.ready ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-success/20 bg-success/[0.05] p-3.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                  <div>
                    <p className="text-[13px] font-medium text-white">All files verified locally</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                      {local.persisted
                        ? "Local references are saved in this browser, so the share can return online after a restart once browser permission is granted."
                        : "Local references are only kept for this tab (browser storage was unavailable). Re-link after a restart if the link shows offline."}
                    </p>
                  </div>
                </div>
              ) : local && local.ready === false ? (
                <div
                  className={cn(
                    "rounded-xl border p-3.5",
                    local.needsPermission
                      ? "border-warning/25 bg-warning/[0.05]"
                      : "border-danger/20 bg-danger/[0.04]",
                  )}
                >
                  <div className="flex items-start gap-2.5">
                    <TriangleAlert
                      className={cn(
                        "mt-0.5 h-4 w-4 shrink-0",
                        local.needsPermission ? "text-warning" : "text-danger",
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-medium text-white">
                        {local.needsPermission
                          ? "Browser permission required"
                          : share.share_files.length === 0
                            ? "This share has no files"
                            : "Some local files are missing"}
                      </p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                        {local.reason}
                      </p>
                      {local.issues.length > 0 && (
                        <ul className="mt-2 space-y-1 text-[11px] text-muted">
                          {local.issues.slice(0, 5).map((issue) => (
                            <li key={issue} className="flex gap-1.5">
                              <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted/60" />
                              <span className="break-all">{issue}</span>
                            </li>
                          ))}
                          {local.issues.length > 5 && (
                            <li className="text-muted/70">+{local.issues.length - 5} more…</li>
                          )}
                        </ul>
                      )}

                      <div className="mt-3 flex flex-wrap gap-2">
                        {local.needsPermission && (
                          <Button
                            variant="primary"
                            size="sm"
                            loading={restoring}
                            onClick={() => void handleRestore()}
                            leftIcon={<ShieldCheck className="h-3.5 w-3.5" />}
                          >
                            Restore access
                          </Button>
                        )}
                        {share.share_files.length > 0 && (
                          <>
                            <Button
                              variant={local.needsPermission ? "secondary" : "primary"}
                              size="sm"
                              onClick={() => relinkInputRef.current?.click()}
                              leftIcon={<Link2 className="h-3.5 w-3.5" />}
                            >
                              Re-link files
                            </Button>
                          </>
                        )}
                      </div>
                      <p className="mt-2.5 text-[11px] leading-relaxed text-muted/75">
                        Re-linking asks you to select the original files from disk. Names and sizes are
                        matched against the share — bytes are never uploaded.
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-muted">Checking local availability…</p>
              )}
            </div>

            {local?.ready && (
              <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-ink-600/70 bg-ink-900/50 p-3.5">
                <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" />
                <p className="text-[11px] leading-relaxed text-muted">
                  <span className="text-white/85">Chrome / Edge:</span> after a browser restart the
                  browser may ask you to allow access to these files again. When that happens this
                  page shows <span className="text-warning">Access needed</span> with a “Restore
                  access” button — one click brings the link back online.
                </p>
              </div>
            )}
          </section>

          {/* Files */}
          <section className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5 sm:p-6">
            <SectionTitle
              title={`Files (${share.share_files.length})`}
              description="Only names, sizes and paths are stored by DROPly."
              actions={
                <Button
                  variant="secondary"
                  size="sm"
                  loading={addingFiles}
                  onClick={() => void handleAddFilesClick()}
                  leftIcon={<FilePlus2 className="h-3.5 w-3.5" />}
                >
                  Add files
                </Button>
              }
            />

            <input
              ref={addFileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(event) => {
                const list = event.target.files;
                if (list && list.length > 0) {
                  try {
                    void handleAddFiles(filesToLocalFiles(list));
                  } catch (cause) {
                    pushToast({
                      tone: "error",
                      title: "Could not add files",
                      description: errorMessage(cause, "Those files could not be read."),
                    });
                  }
                }
                event.target.value = "";
              }}
            />
            <input
              ref={relinkInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(event) => {
                const list = event.target.files;
                if (list && list.length > 0) {
                  void handleRelink(filesToLocalFiles(list));
                }
                event.target.value = "";
              }}
            />

            {share.share_files.length === 0 ? (
              <div className="mt-4 rounded-xl border border-dashed border-ink-500 p-6 text-center">
                <p className="text-sm text-muted">
                  This share has no files. Add files or folders to make it downloadable again.
                </p>
              </div>
            ) : (
              <ul className="mt-4 max-h-[520px] divide-y divide-ink-600/50 overflow-y-auto pr-1">
                {share.share_files.map((file) => {
                  const missing = missingSet.has(file.id);
                  return (
                    <li key={file.id} className="flex items-center gap-3 py-2.5">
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
                        <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                          <span className="font-mono">{formatBytes(Number(file.size_bytes))}</span>
                          {missing && (
                            <span className="rounded border border-warning/20 bg-warning/10 px-1.5 py-px text-[10px] text-warning">
                              {local?.needsPermission ? "Needs permission" : "Missing locally"}
                            </span>
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFileToDelete(file)}
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted/70 transition-colors hover:bg-danger/10 hover:text-danger"
                        aria-label={`Remove ${file.name} from share`}
                        title="Remove file from share"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {/* ───────────── Right column ───────────── */}
        <div className="space-y-6">
          {/* Link & details */}
          <section className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5 sm:p-6">
            <SectionTitle
              title="Link & details"
              description="Rename the share, change its slug or expiry."
            />
            <form onSubmit={(event) => void handleSaveDetails(event)} className="mt-4 space-y-4">
              {detailsError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-danger/25 bg-danger/[0.06] p-3 text-xs leading-relaxed text-danger"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {detailsError}
                </div>
              )}

              <Field label="Share name" htmlFor="edit-name">
                <Input
                  id="edit-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={120}
                />
              </Field>

              <Field
                label="Link slug"
                htmlFor="edit-slug"
                error={
                  slugStatus === "invalid"
                    ? slugValidationError(normalizedSlug)
                    : slugStatus === "taken"
                      ? "That link is already taken."
                      : undefined
                }
                hint={
                  slugChanged && slugStatus === "available"
                    ? "Available. Old links stop working after saving."
                    : slugChanged
                      ? "Changing the slug breaks old links. They cannot be redirected."
                      : undefined
                }
              >
                <div className="flex items-center rounded-xl border border-ink-600 bg-ink-950/70 pl-3 focus-within:border-violet-500/70 focus-within:ring-2 focus-within:ring-violet-500/15">
                  <span className="shrink-0 select-none font-mono text-xs text-muted">/d/</span>
                  <input
                    id="edit-slug"
                    value={slug}
                    onChange={(event) => setSlug(event.target.value.toLowerCase())}
                    maxLength={60}
                    spellCheck={false}
                    autoCapitalize="none"
                    autoCorrect="off"
                    className="h-11 min-w-0 flex-1 bg-transparent px-1 font-mono text-xs text-white outline-none"
                  />
                  {slugStatus === "checking" && (
                    <Loader2 className="mr-3 h-3.5 w-3.5 animate-spin text-muted" />
                  )}
                  {slugStatus === "available" && (
                    <CheckCircle2 className="mr-3 h-3.5 w-3.5 text-success" />
                  )}
                  {slugStatus === "taken" && (
                    <AlertTriangle className="mr-3 h-3.5 w-3.5 text-danger" />
                  )}
                </div>
              </Field>

              <Field label="Expiration" htmlFor="edit-expiry">
                <Input
                  id="edit-expiry"
                  type="datetime-local"
                  value={expiryLocal}
                  onChange={(event) => setExpiryLocal(event.target.value)}
                />
              </Field>
              <div className="-mt-1.5 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setExpiryLocal("")}
                  className="rounded-lg border border-ink-600 bg-ink-900/60 px-2.5 py-1 text-[11px] text-muted transition-colors hover:text-white"
                >
                  Never expires
                </button>
                <button
                  type="button"
                  onClick={() => setExpiryLocal(toDateTimeLocal(new Date(Date.now() + 7 * 86400_000).toISOString()))}
                  className="rounded-lg border border-ink-600 bg-ink-900/60 px-2.5 py-1 text-[11px] text-muted transition-colors hover:text-white"
                >
                  +7 days
                </button>
                <button
                  type="button"
                  onClick={() => setExpiryLocal(toDateTimeLocal(new Date(Date.now() + 30 * 86400_000).toISOString()))}
                  className="rounded-lg border border-ink-600 bg-ink-900/60 px-2.5 py-1 text-[11px] text-muted transition-colors hover:text-white"
                >
                  +30 days
                </button>
              </div>

              {expired && (
                <p className="flex items-start gap-2 rounded-xl border border-warning/20 bg-warning/[0.05] p-3 text-[11px] leading-relaxed text-warning/90">
                  <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  This share has expired. Set a future expiry or choose “Never expires” to make it
                  available again.
                </p>
              )}

              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={savingDetails}
                disabled={!detailsDirty || slugStatus === "taken" || slugStatus === "invalid" || slugStatus === "checking"}
                className="w-full"
              >
                Save changes
              </Button>
            </form>
          </section>

          {/* Password */}
          <section className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5 sm:p-6">
            <SectionTitle
              title="Password protection"
              description={
                share.has_password
                  ? "A password is required before any transfer starts."
                  : "Anyone with the link can download while you are online."
              }
              actions={
                <KeyRound className={cn("h-4 w-4", share.has_password ? "text-violet-300" : "text-muted")} />
              }
            />

            {passwordError && (
              <p className="mt-3 rounded-lg border border-danger/25 bg-danger/[0.06] p-2.5 text-xs text-danger" role="alert">
                {passwordError}
              </p>
            )}

            <div className="mt-4 space-y-3">
              <Field
                label={share.has_password ? "New password" : "Set a password"}
                htmlFor="edit-password"
                optional
              >
                <PasswordInput
                  id="edit-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  placeholder={share.has_password ? "Enter a new password" : "At least 4 characters"}
                  autoComplete="new-password"
                  maxLength={128}
                />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={passwordAction === "save"}
                  disabled={newPassword.length === 0 || passwordAction !== null}
                  onClick={() => void handlePassword(false)}
                >
                  {share.has_password ? "Change password" : "Set password"}
                </Button>
                {share.has_password && (
                  <Button
                    variant="danger"
                    size="sm"
                    loading={passwordAction === "remove"}
                    disabled={passwordAction !== null}
                    onClick={() => void handlePassword(true)}
                    leftIcon={<Unlink className="h-3.5 w-3.5" />}
                  >
                    Remove password
                  </Button>
                )}
              </div>
              <p className="text-[11px] leading-relaxed text-muted/80">
                Passwords are bcrypt-hashed inside Postgres. Nobody — including DROPly — can read
                them. Wrong guesses are rate-limited.
              </p>
            </div>
          </section>

          {/* Danger zone */}
          <section className="rounded-2xl border border-danger/20 bg-danger/[0.025] p-5 sm:p-6">
            <SectionTitle
              title="Danger zone"
              description="Deleting a share is permanent and cannot be undone."
            />
            <Button
              variant="danger"
              size="md"
              className="mt-4 w-full"
              onClick={() => {
                setDeleteConfirm("");
                setDeleteOpen(true);
              }}
              leftIcon={<Trash2 className="h-4 w-4" />}
            >
              Delete share
            </Button>
          </section>
        </div>
      </div>

      {/* Remove file modal */}
      <Modal
        open={Boolean(fileToDelete)}
        onClose={() => {
          if (!deletingFile) setFileToDelete(null);
        }}
        title="Remove file from share?"
        description="Recipients will no longer see or download this file. Your local copy is not touched."
        size="sm"
        icon={<Trash2 className="h-4 w-4" />}
        footer={
          <>
            <Button variant="secondary" onClick={() => setFileToDelete(null)} disabled={deletingFile}>
              Cancel
            </Button>
            <Button variant="danger" loading={deletingFile} onClick={() => void confirmDeleteFile()}>
              Remove file
            </Button>
          </>
        }
      >
        {fileToDelete && (
          <div className="flex items-center gap-3 rounded-xl border border-ink-600 bg-ink-900/60 p-3">
            <FileTypeIcon name={fileToDelete.name} mime={fileToDelete.mime_type} />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-white">{fileToDelete.name}</p>
              <p className="text-xs text-muted">{formatBytes(Number(fileToDelete.size_bytes))}</p>
            </div>
          </div>
        )}
        {share.share_files.length === 1 && (
          <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-warning/90">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            This is the last file. The share will stay in your dashboard but cannot be downloaded until
            you add another file.
          </p>
        )}
      </Modal>

      {/* Delete share modal */}
      <Modal
        open={deleteOpen}
        onClose={() => {
          if (!deleting) setDeleteOpen(false);
        }}
        title="Delete this share forever?"
        description="The link stops working immediately, active downloads stop, and the share is removed from your dashboard."
        size="sm"
        icon={<AlertTriangle className="h-4 w-4" />}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteOpen(false)} disabled={deleting}>
              Keep share
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              disabled={deleteConfirm.trim().toLowerCase() !== share.slug.toLowerCase()}
              onClick={() => void handleDeleteShare()}
            >
              Delete permanently
            </Button>
          </>
        }
      >
        <label className="block text-xs text-muted" htmlFor="delete-confirm">
          Type the link slug{" "}
          <span className="rounded bg-ink-900 px-1.5 py-0.5 font-mono text-violet-200">{share.slug}</span>{" "}
          to confirm.
        </label>
        <Input
          id="delete-confirm"
          value={deleteConfirm}
          onChange={(event) => setDeleteConfirm(event.target.value)}
          placeholder={share.slug}
          className="mt-2 font-mono text-xs"
          autoComplete="off"
          spellCheck={false}
        />
      </Modal>
    </div>
  );
}
