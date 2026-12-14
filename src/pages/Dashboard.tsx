import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Download,
  FolderOpen,
  HardDrive,
  Plus,
  Radio,
  RefreshCw,
  Server,
  ShieldCheck,
  TriangleAlert,
  WifiOff,
} from "lucide-react";
import { PageHeader, SectionTitle } from "@/components/layout/PageHeader";
import { buttonClasses } from "@/components/ui/Button";
import { Badge, StatusDot } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { ActiveTransfersPanel, ShareCard } from "@/components/share/ShareCard";
import { useAuth } from "@/context/AuthContext";
import { useHost } from "@/context/HostContext";
import { fetchRecentDownloads } from "@/lib/api";
import { formatBytes, formatNumber, formatRelative, totalFileSize } from "@/lib/format";
import { deriveShareState } from "@/lib/share-state";
import { cn } from "@/lib/utils";

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return "Still up";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export default function Dashboard() {
  const { profile, user } = useAuth();
  const { snapshot, refresh } = useHost();

  const downloadsQuery = useQuery({
    queryKey: ["recent-downloads", user?.id],
    queryFn: () => fetchRecentDownloads(7),
    enabled: Boolean(user?.id),
    refetchInterval: 30_000,
    staleTime: 10_000,
  });

  const displayName =
    profile?.display_name || profile?.username || user?.email?.split("@")[0] || "there";

  const stats = useMemo(() => {
    const totalBytes = snapshot.shares.reduce(
      (sum, share) => sum + totalFileSize(share.share_files),
      0,
    );
    const online = snapshot.shares.filter(
      (share) => deriveShareState(share, snapshot).kind === "online",
    ).length;
    const attention = snapshot.shares.filter((share) => {
      const state = deriveShareState(share, snapshot).kind;
      return state === "needs-access" || state === "unavailable";
    }).length;
    const downloads = snapshot.shares.reduce(
      (sum, share) => sum + Number(share.download_count || 0),
      0,
    );
    return { totalBytes, online, attention, downloads };
  }, [snapshot]);

  const recentShares = snapshot.shares.slice(0, 4);
  const activeCount = snapshot.activeTransfers.filter(
    (transfer) => transfer.phase === "transferring" || transfer.phase === "connecting",
  ).length;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Overview"
        title={`${greeting()}, ${displayName}`}
        description={
          snapshot.loaded && snapshot.shares.length > 0
            ? "Your shares are hosted directly from this browser. Keep this tab open while you want them available."
            : "Create a link, keep this tab open, and send files straight from your device."
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => void refresh()}
              className={buttonClasses({ variant: "secondary", size: "md" })}
            >
              <RefreshCw className="h-4 w-4" />
              Refresh
            </button>
            <Link to="/app/shares/new" className={buttonClasses({ variant: "primary", size: "md" })}>
              <Plus className="h-4 w-4" />
              New share
            </Link>
          </>
        }
      />

      <HostStatusBanner />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          {
            label: "Online now",
            value: String(stats.online),
            suffix: `of ${snapshot.shares.length}`,
            icon: Radio,
            tone: stats.online > 0 ? "text-success" : "text-muted",
          },
          {
            label: "Downloads",
            value: formatNumber(stats.downloads),
            suffix: "total",
            icon: Download,
            tone: "text-violet-200",
          },
          {
            label: "Shared size",
            value: stats.totalBytes > 0 ? formatBytes(stats.totalBytes) : "0 B",
            suffix: "metadata only",
            icon: HardDrive,
            tone: "text-white",
          },
          {
            label: "Active transfers",
            value: String(activeCount),
            suffix: activeCount > 0 ? "streaming now" : "none",
            icon: Activity,
            tone: activeCount > 0 ? "text-violet-200" : "text-muted",
          },
        ].map((stat) => (
          <div key={stat.label} className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-4">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted/80">
                {stat.label}
              </p>
              <stat.icon className={cn("h-4 w-4", stat.tone)} strokeWidth={1.8} />
            </div>
            <p className={cn("mt-3 font-display text-2xl font-semibold tracking-tight", stat.tone)}>
              {stat.value}
            </p>
            <p className="mt-0.5 text-[11px] text-muted/70">{stat.suffix}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.55fr_1fr]">
        <div className="space-y-4">
          <SectionTitle
            title="Your shares"
            description={
              snapshot.shares.length > 0
                ? "Live state comes from the signaling server, never a guess."
                : undefined
            }
            actions={
              snapshot.shares.length > 4 ? (
                <Link
                  to="/app/shares"
                  className="inline-flex items-center gap-1 text-xs font-medium text-violet-200 hover:text-white"
                >
                  View all <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              ) : undefined
            }
          />

          {!snapshot.loaded ? (
            <ShareSkeleton />
          ) : recentShares.length === 0 ? (
            <div className="rounded-2xl border border-ink-600/80 bg-ink-850/60">
              <EmptyState
                icon={<FolderOpen className="h-5 w-5" />}
                title="No shares yet"
                description="Pick some files, claim a custom link, and host them from this browser. Nothing is uploaded."
                action={
                  <Link
                    to="/app/shares/new"
                    className={buttonClasses({ variant: "primary", size: "md" })}
                  >
                    <Plus className="h-4 w-4" />
                    Create your first share
                  </Link>
                }
              />
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {recentShares.map((share) => (
                <ShareCard key={share.id} share={share} snapshot={snapshot} />
              ))}
            </div>
          )}
        </div>

        <div className="space-y-4">
          <ActiveTransfersPanel snapshot={snapshot} />
          <HostDetailsCard />
          <RecentDownloads
            rows={downloadsQuery.data ?? []}
            loading={downloadsQuery.isLoading}
            failed={downloadsQuery.isError}
          />
        </div>
      </div>

      {stats.attention > 0 && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-warning/20 bg-warning/[0.05] p-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <div>
              <p className="text-sm font-medium text-white">
                {stats.attention} share{stats.attention === 1 ? " needs" : "s need"} attention
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                Some local files are missing or need browser permission. Re-link or restore them
                so those links can go back online.
              </p>
            </div>
          </div>
          <Link
            to="/app/shares"
            className={buttonClasses({ variant: "secondary", size: "sm", className: "shrink-0" })}
          >
            Review shares
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      <div className="rounded-2xl border border-ink-600/70 bg-ink-900/40 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" />
            <div>
              <p className="text-sm font-medium text-white">Zero file storage, by design</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                DROPly stores links and metadata only. Download bytes travel directly between
                browsers over an encrypted WebRTC DataChannel.
              </p>
            </div>
          </div>
          <Link
            to="/#security"
            className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-violet-200 hover:text-white"
          >
            Security model
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </div>
  );
}

function HostStatusBanner() {
  const { snapshot, reconnect } = useHost();

  if (!snapshot.loaded) {
    return (
      <div className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5">
        <div className="flex items-center gap-3">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/15 border-t-violet-400" />
          <p className="text-sm text-muted">Loading your shares and local file availability…</p>
        </div>
      </div>
    );
  }

  const isOnline = snapshot.status === "ready";
  const ready = Object.values(snapshot.local).filter((state) => state.ready).length;

  return (
    <div
      className={cn(
        "rounded-2xl border p-5",
        isOnline
          ? "border-violet-500/20 bg-gradient-to-br from-violet-500/[0.09] via-ink-850 to-ink-850"
          : "border-warning/20 bg-warning/[0.04]",
      )}
    >
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3.5">
          <div
            className={cn(
              "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border",
              isOnline
                ? "border-violet-500/25 bg-violet-500/10 text-violet-200"
                : "border-warning/25 bg-warning/10 text-warning",
            )}
          >
            {isOnline ? <Radio className="h-5 w-5" /> : <WifiOff className="h-5 w-5" />}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-display text-[15px] font-semibold text-white">
                {isOnline ? "Host connection is live" : "Host connection is down"}
              </p>
              <Badge variant={isOnline ? "success" : "warning"} dot>
                {isOnline ? "Connected" : snapshot.status === "auth-error" ? "Auth issue" : "Reconnecting"}
              </Badge>
            </div>
            <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">
              {isOnline
                ? `${ready} of ${snapshot.shares.length} share${
                    snapshot.shares.length === 1 ? "" : "s"
                  } ready to transfer. Closing this tab makes every link offline — the links themselves stay saved.`
                : "Your links are kept but shown as offline until this browser reconnects. No one can download during this time."}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {!isOnline && (
            <button
              type="button"
              onClick={reconnect}
              className={buttonClasses({ variant: "secondary", size: "sm" })}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Reconnect now
            </button>
          )}
          <Link
            to="/app/shares"
            className={buttonClasses({ variant: "subtle", size: "sm" })}
          >
            Hosting controls
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </div>
  );
}

function HostDetailsCard() {
  const { snapshot } = useHost();
  const ready = snapshot.shares.filter((share) => snapshot.local[share.id]?.ready).length;
  const needingAccess = snapshot.shares.filter(
    (share) => snapshot.local[share.id]?.needsPermission,
  ).length;
  const missing = snapshot.shares.filter((share) => {
    const local = snapshot.local[share.id];
    return local && !local.ready && !local.needsPermission;
  }).length;

  return (
    <div className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5">
      <SectionTitle title="This device" description="What the browser can host right now" />
      <div className="mt-4 space-y-2.5">
        <HostRow
          icon={<CheckCircle2 className="h-3.5 w-3.5 text-success" />}
          label="Verified local files"
          value={String(ready)}
          tone="text-success"
        />
        <HostRow
          icon={<HardDrive className="h-3.5 w-3.5 text-violet-300" />}
          label="Needs permission"
          value={String(needingAccess)}
          tone={needingAccess > 0 ? "text-warning" : "text-muted"}
        />
        <HostRow
          icon={<Server className="h-3.5 w-3.5 text-muted" />}
          label="Missing on this device"
          value={String(missing)}
          tone={missing > 0 ? "text-danger" : "text-muted"}
        />
      </div>
      <div className="mt-4 rounded-xl border border-ink-600/70 bg-ink-900/50 px-3 py-2.5">
        <p className="text-[11px] leading-relaxed text-muted">
          <span className="text-white/85">Tip:</span> files chosen with the File System Access
          API can persist in this browser. After a restart, click “Restore access” once and your
          links go back online automatically.
        </p>
      </div>
    </div>
  );
}

function HostRow({
  icon,
  label,
  value,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="flex items-center gap-2 text-muted">
        {icon}
        {label}
      </span>
      <span className={cn("font-mono font-medium", tone)}>{value}</span>
    </div>
  );
}

function RecentDownloads({
  rows,
  loading,
  failed,
}: {
  rows: Array<{
    id: string;
    file_name: string;
    size_bytes: number;
    created_at: string;
    shares?: { name: string; slug: string } | null;
  }>;
  loading: boolean;
  failed: boolean;
}) {
  return (
    <div className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5">
      <SectionTitle
        title="Recent downloads"
        description="Completed transfers recorded by recipients"
        actions={<Download className="h-4 w-4 text-muted" />}
      />

      <div className="mt-4">
        {loading ? (
          <div className="space-y-2">
            {[0, 1, 2].map((index) => (
              <div key={index} className="h-10 animate-pulse rounded-lg bg-ink-800/60" />
            ))}
          </div>
        ) : failed ? (
          <p className="py-4 text-center text-xs text-muted">
            Downloads could not be loaded right now.
          </p>
        ) : rows.length === 0 ? (
          <div className="py-5 text-center">
            <Download className="mx-auto h-5 w-5 text-muted/50" />
            <p className="mt-2 text-xs text-muted">No downloads recorded yet.</p>
            <p className="mt-0.5 text-[11px] text-muted/60">
              They appear here after a recipient finishes a file.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-ink-600/60">
            {rows.map((row) => (
              <li key={row.id} className="flex items-center gap-3 py-2.5">
                <StatusDot tone="success" pulse={false} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-white">{row.file_name}</p>
                  <p className="truncate text-[10px] text-muted">
                    {row.shares?.name ?? "Share"} · {formatRelative(row.created_at)}
                  </p>
                </div>
                <span className="shrink-0 font-mono text-[10px] text-muted">
                  {formatBytes(Number(row.size_bytes))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function ShareSkeleton() {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {[0, 1].map((index) => (
        <div
          key={index}
          className="h-[186px] animate-pulse rounded-2xl border border-ink-600/60 bg-ink-850/50"
        />
      ))}
    </div>
  );
}
