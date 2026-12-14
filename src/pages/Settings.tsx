import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  Database,
  HardDrive,
  Info,
  Laptop,
  LogOut,
  Radio,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserRound,
  Wifi,
  X,
} from "lucide-react";
import { PageHeader, SectionTitle } from "@/components/layout/PageHeader";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Progress } from "@/components/ui/Progress";
import { useAuth } from "@/context/AuthContext";
import { useHost } from "@/context/HostContext";
import { useToast } from "@/context/ToastContext";
import { env } from "@/lib/env";
import { formatBytes } from "@/lib/format";
import { getStorageEstimate, requestPersistentStorage } from "@/lib/local-files";
import { supportsStreamToDisk } from "@/lib/receiver-transfer";
import {
  supportsDirectoryPicker,
  supportsFileSystemAccess,
} from "@/lib/local-files";
import { cn } from "@/lib/utils";

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}

function signalingLabel(status: string): string {
  switch (status) {
    case "ready":
      return "Connected";
    case "connecting":
      return "Connecting";
    case "reconnecting":
      return "Reconnecting";
    case "auth-error":
      return "Authentication error";
    case "closed":
      return "Closed";
    default:
      return "Idle";
  }
}

export default function Settings() {
  const navigate = useNavigate();
  const { user, signOut, signOutAll } = useAuth();
  const { snapshot, refresh, reconnect, clearLocalData } = useHost();
  const { pushToast } = useToast();

  const [estimate, setEstimate] = useState<{ usage: number; quota: number } | null>(null);
  const [estimateSupported, setEstimateSupported] = useState(true);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [persistSupported, setPersistSupported] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmSignOutAll, setConfirmSignOutAll] = useState(false);
  const [signingOutAll, setSigningOutAll] = useState(false);

  const loadStorage = useCallback(async () => {
    const result = await getStorageEstimate();
    if (result) {
      setEstimate(result);
      setEstimateSupported(true);
    } else {
      setEstimateSupported(false);
    }

    if (navigator.storage && typeof navigator.storage.persisted === "function") {
      try {
        setPersisted(await navigator.storage.persisted());
        setPersistSupported(true);
      } catch {
        setPersistSupported(false);
      }
    } else {
      setPersistSupported(false);
    }
  }, []);

  useEffect(() => {
    void loadStorage();
  }, [loadStorage]);

  const handlePersist = async () => {
    const granted = await requestPersistentStorage();
    await loadStorage();
    pushToast({
      tone: granted ? "success" : "info",
      title: granted ? "Persistent storage granted" : "Persistent storage not granted",
      description: granted
        ? "The browser is less likely to evict DROPly's local file references."
        : "The browser may still clear local file caches if disk space runs low. Keep files linked via handles where possible.",
    });
  };

  const handleClearLocal = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      await clearLocalData();
      await loadStorage();
      setConfirmClear(false);
      pushToast({
        tone: "success",
        title: "Local hosting data cleared",
        description:
          "All shares are offline until you re-link their files from Manage share. Links and metadata were kept.",
      });
    } catch (cause) {
      pushToast({
        tone: "error",
        title: "Could not clear local data",
        description: errorMessage(cause, "Please try again."),
      });
    } finally {
      setClearing(false);
    }
  };

  const handleSignOutAll = async () => {
    if (signingOutAll) return;
    setSigningOutAll(true);
    try {
      await signOutAll();
      navigate("/", { replace: true });
    } catch (cause) {
      pushToast({
        tone: "error",
        title: "Could not sign out everywhere",
        description: errorMessage(cause, "Please try again."),
      });
      setSigningOutAll(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    navigate("/", { replace: true });
  };

  const localShareCount = snapshot.shares.filter((share) => snapshot.local[share.id]?.ready).length;
  const unsupported: string[] = [];
  if (!supportsFileSystemAccess()) unsupported.push("File System Access (handles)");
  if (!supportsDirectoryPicker()) unsupported.push("Folder picker");
  if (!supportsStreamToDisk()) unsupported.push("Stream downloads to disk");
  if (!persistSupported) unsupported.push("Storage persistence API");

  const usagePercent =
    estimate && estimate.quota > 0 ? Math.min(1, estimate.usage / estimate.quota) : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="Hosting, storage & security"
        description="Control how this browser hosts your shares, what it keeps locally, and your sessions."
        actions={
          <Link to="/app/profile" className={buttonClasses({ variant: "secondary", size: "md" })}>
            <UserRound className="h-4 w-4" />
            Edit profile
          </Link>
        }
      />

      <div className="grid items-start gap-6 xl:grid-cols-[1.3fr_1fr]">
        <div className="space-y-6">
          {/* Connection */}
          <section className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5 sm:p-6">
            <SectionTitle
              title="Hosting connection"
              description="Presence is verified through this WebSocket connection."
              actions={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={reconnect}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                >
                  Reconnect
                </Button>
              }
            />

            <div className="mt-4 space-y-2.5">
              <SettingRow
                icon={<Radio className="h-4 w-4 text-violet-300" />}
                label="Signaling server"
                value={
                  <span className="inline-flex items-center gap-2">
                    <Badge
                      variant={
                        snapshot.status === "ready"
                          ? "success"
                          : snapshot.status === "auth-error"
                            ? "danger"
                            : "warning"
                      }
                      dot
                    >
                      {signalingLabel(snapshot.status)}
                    </Badge>
                  </span>
                }
                detail={
                  <span className="break-all font-mono text-[11px]">
                    {env.signalingUrl || "Not configured"}
                  </span>
                }
              />
              <SettingRow
                icon={<Wifi className="h-4 w-4 text-violet-300" />}
                label="NAT traversal"
                value={<Badge variant={env.turn ? "violet" : "neutral"}>{env.turn ? "STUN + TURN" : "STUN only"}</Badge>}
                detail={
                  env.turn
                    ? "A TURN relay is configured for restrictive networks."
                    : "Public STUN servers are used. Very restrictive networks may fail to connect without an optional TURN relay — see docs/DEPLOYMENT.md."
                }
              />
              <SettingRow
                icon={<Laptop className="h-4 w-4 text-violet-300" />}
                label="Hosted on this device"
                value={
                  <span className="font-mono text-xs text-white">
                    {localShareCount} of {snapshot.shares.length} share
                    {snapshot.shares.length === 1 ? "" : "s"}
                  </span>
                }
                detail="Keep DROPly open in a tab while you want links to be downloadable. Closing it makes every link offline; links and metadata stay saved."
              />
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void refresh()}
                leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              >
                Re-verify local files
              </Button>
            </div>
          </section>

          {/* Local storage */}
          <section className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5 sm:p-6">
            <SectionTitle
              title="Local browser storage"
              description="DROPly keeps local file references here so links survive a restart. Bytes never leave your device unless you send them."
              actions={<Database className="h-4 w-4 text-muted" />}
            />

            <div className="mt-4 space-y-4">
              <div className="rounded-xl border border-ink-600/70 bg-ink-900/50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13px] font-medium text-white">Storage used by this site</p>
                  {estimate ? (
                    <span className="font-mono text-xs text-violet-200">
                      {formatBytes(estimate.usage)} / {formatBytes(estimate.quota)}
                    </span>
                  ) : (
                    <span className="text-xs text-muted">Not available</span>
                  )}
                </div>
                {estimateSupported ? (
                  <>
                    <Progress value={usagePercent} size="md" className="mt-3" />
                    <p className="mt-2 text-[11px] leading-relaxed text-muted">
                      {usagePercent > 0.85
                        ? "Storage is nearly full. New browser-cached files may fail to persist — local file handles use almost no space."
                        : "Usage includes cached blobs for files selected without the File System Access API, plus small metadata records."}
                    </p>
                  </>
                ) : (
                  <p className="mt-2 text-[11px] leading-relaxed text-muted">
                    This browser does not expose a storage estimate. Local references still work, but
                    eviction is controlled by the browser.
                  </p>
                )}
              </div>

              <div className="flex flex-col justify-between gap-3 rounded-xl border border-ink-600/70 bg-ink-900/50 p-4 sm:flex-row sm:items-center">
                <div className="flex items-start gap-3">
                  <ShieldCheck
                    className={cn(
                      "mt-0.5 h-4 w-4 shrink-0",
                      persisted ? "text-success" : "text-muted",
                    )}
                  />
                  <div>
                    <p className="text-[13px] font-medium text-white">Persistent storage</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                      {!persistSupported
                        ? "This browser does not support requesting persistent storage."
                        : persisted === null
                          ? "Checking status…"
                          : persisted
                            ? "Granted — the browser resists automatically evicting DROPly's local data."
                            : "Best-effort — the browser may evict cached files if disk space gets low."}
                    </p>
                  </div>
                </div>
                {persistSupported && !persisted && (
                  <Button variant="secondary" size="sm" onClick={() => void handlePersist()}>
                    Request persistence
                  </Button>
                )}
                {persisted && (
                  <Badge variant="success" className="shrink-0">
                    <CheckCircle2 className="h-3 w-3" /> Granted
                  </Badge>
                )}
              </div>

              <div className="flex flex-col justify-between gap-3 rounded-xl border border-danger/20 bg-danger/[0.03] p-4 sm:flex-row sm:items-center">
                <div className="flex items-start gap-3">
                  <Trash2 className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                  <div>
                    <p className="text-[13px] font-medium text-white">Forget local files on this device</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                      Removes all locally stored file references and cached blobs from this browser.
                      Your links stay saved, but every share goes offline until you re-link its
                      files.
                    </p>
                  </div>
                </div>
                <Button
                  variant="danger"
                  size="sm"
                  className="shrink-0"
                  onClick={() => setConfirmClear(true)}
                >
                  Clear local data
                </Button>
              </div>
            </div>
          </section>
        </div>

        {/* Right column */}
        <div className="space-y-6">
          {/* Browser capabilities */}
          <section className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5 sm:p-6">
            <SectionTitle
              title="Browser capabilities"
              description="What this browser supports for the best DROPly experience."
              actions={<Info className="h-4 w-4 text-muted" />}
            />
            <div className="mt-4 space-y-2.5">
              <CapabilityRow
                ok={supportsFileSystemAccess()}
                label="File System Access handles"
                detail="Remembers selected files across restarts (Chromium desktop)."
              />
              <CapabilityRow
                ok={supportsDirectoryPicker()}
                label="Folder picker"
                detail="Select whole folders and preserve their structure."
              />
              <CapabilityRow
                ok={supportsStreamToDisk()}
                label="Stream downloads to disk"
                detail="Recipients write chunks straight to disk instead of memory."
              />
              <CapabilityRow
                ok={persistSupported}
                label="Storage persistence API"
                detail="Ask the browser not to evict local file references."
              />
            </div>
            {unsupported.length > 0 && (
              <div className="mt-4 rounded-xl border border-warning/20 bg-warning/[0.05] p-3 text-[11px] leading-relaxed text-muted">
                <span className="text-warning">Heads-up:</span> this browser lacks{" "}
                {unsupported.join(", ")}. DROPly still works, with these trade-offs: folder
                selection falls back to a directory input, files are cached in browser storage instead
                of remembered handles, and recipients using this browser assemble downloads in memory
                before saving. For very large files, use desktop Chrome or Edge.
              </div>
            )}
          </section>

          {/* Sessions */}
          <section className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5 sm:p-6">
            <SectionTitle
              title="Account & sessions"
              description={user?.email ? `Signed in as ${user.email}` : "Signed in with Discord"}
              actions={<HardDrive className="h-4 w-4 text-muted" />}
            />
            <div className="mt-4 space-y-2">
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-ink-600 bg-ink-900/50 p-3.5 text-left transition-colors hover:border-ink-500 hover:bg-ink-900"
              >
                <span className="flex items-center gap-2.5">
                  <LogOut className="h-4 w-4 text-muted" />
                  <span>
                    <span className="block text-[13px] font-medium text-white">Sign out</span>
                    <span className="block text-[11px] text-muted">
                      Ends this browser session and stops hosting from this device.
                    </span>
                  </span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmSignOutAll(true)}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-ink-600 bg-ink-900/50 p-3.5 text-left transition-colors hover:border-danger/30 hover:bg-danger/[0.04]"
              >
                <span className="flex items-center gap-2.5">
                  <Ban className="h-4 w-4 text-muted" />
                  <span>
                    <span className="block text-[13px] font-medium text-white">
                      Sign out of all devices
                    </span>
                    <span className="block text-[11px] text-muted">
                      Revokes every active session for your account.
                    </span>
                  </span>
                </span>
              </button>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted/75">
              Sessions are managed by Supabase Auth. Signing out never deletes your shares or
              files — hosting simply stops on the devices you signed out of.
            </p>
          </section>
        </div>
      </div>

      {/* Clear local data modal */}
      <Modal
        open={confirmClear}
        onClose={() => {
          if (!clearing) setConfirmClear(false);
        }}
        title="Forget all local files on this device?"
        description="Links and metadata stay in your account, but this browser will no longer be able to host any share until you re-link its files."
        size="sm"
        icon={<AlertTriangle className="h-4 w-4" />}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmClear(false)} disabled={clearing}>
              Cancel
            </Button>
            <Button variant="danger" loading={clearing} onClick={() => void handleClearLocal()}>
              Clear local data
            </Button>
          </>
        }
      >
        <ul className="space-y-2 text-xs leading-relaxed text-muted">
          <li className="flex gap-2">
            <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted" />
            Every share in your dashboard switches to offline until you re-link its original files from
            Manage share.
          </li>
          <li className="flex gap-2">
            <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted" />
            Files you originally picked on disk are not touched or deleted.
          </li>
          <li className="flex gap-2">
            <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted" />
            Cached blobs stored by DROPly in this browser are removed.
          </li>
        </ul>
      </Modal>

      {/* Sign out everywhere modal */}
      <Modal
        open={confirmSignOutAll}
        onClose={() => {
          if (!signingOutAll) setConfirmSignOutAll(false);
        }}
        title="Sign out of all devices?"
        description="Every browser signed into your DROPly account will be signed out, including this one. Hosting stops everywhere."
        size="sm"
        icon={<AlertTriangle className="h-4 w-4" />}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setConfirmSignOutAll(false)}
              disabled={signingOutAll}
            >
              Cancel
            </Button>
            <Button variant="danger" loading={signingOutAll} onClick={() => void handleSignOutAll()}>
              Sign out everywhere
            </Button>
          </>
        }
      />
    </div>
  );
}

function SettingRow({
  icon,
  label,
  value,
  detail,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  detail?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-ink-600/70 bg-ink-900/50 p-3.5">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-[13px] font-medium text-white">
          {icon}
          {label}
        </span>
        {value}
      </div>
      {detail && <div className="mt-1.5 text-[11px] leading-relaxed text-muted">{detail}</div>}
    </div>
  );
}

function CapabilityRow({
  ok,
  label,
  detail,
}: {
  ok: boolean;
  label: string;
  detail: string;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <span
        className={cn(
          "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
          ok
            ? "border-success/25 bg-success/10 text-success"
            : "border-ink-500 bg-ink-800 text-muted",
        )}
      >
        {ok ? <Check className="h-2.5 w-2.5" /> : <X className="h-2.5 w-2.5" />}
      </span>
      <div>
        <p className="text-xs font-medium text-white">{label}</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{detail}</p>
      </div>
    </div>
  );
}
