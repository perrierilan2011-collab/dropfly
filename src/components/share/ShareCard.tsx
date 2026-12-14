import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  Clock,
  Download,
  Files,
  Lock,
  PauseCircle,
  Settings2,
} from "lucide-react";
import type { ShareWithFiles } from "@/lib/database.types";
import { expiryLabel, formatBytes, formatDate, formatNumber, totalFileSize } from "@/lib/format";
import { deriveShareState, type ShareStateInfo } from "@/lib/share-state";
import type { HostSnapshot } from "@/lib/host-engine";
import { prettyShareUrl, shareUrl } from "@/lib/share-links";
import { Badge, StatusDot } from "@/components/ui/Badge";
import { FileTypeIcon } from "@/components/ui/FileTypeIcon";
import { ShareLinkBox } from "./CopyField";
import { cn } from "@/lib/utils";

export function ShareStateBadge({
  state,
  className,
}: {
  state: ShareStateInfo;
  className?: string;
}) {
  const toneToDot = {
    success: "success",
    warning: "warning",
    danger: "danger",
    muted: "muted",
    violet: "violet",
  } as const;

  return (
    <Badge
      variant={
        state.tone === "violet"
          ? "violet"
          : state.tone === "success"
            ? "success"
            : state.tone === "danger"
              ? "danger"
              : state.tone === "warning"
                ? "warning"
                : "neutral"
      }
      className={cn("gap-1.5", className)}
    >
      <StatusDot
        tone={toneToDot[state.tone]}
        pulse={state.kind === "online" || state.kind === "checking"}
        className="h-1.5 w-1.5"
      />
      {state.label}
    </Badge>
  );
}

export function ShareCard({
  share,
  snapshot,
  className,
}: {
  share: ShareWithFiles;
  snapshot: HostSnapshot;
  className?: string;
}) {
  const state = deriveShareState(share, snapshot);
  const size = totalFileSize(share.share_files);
  const previewFiles = share.share_files.slice(0, 3);
  const url = shareUrl(share.slug);

  return (
    <article
      className={cn(
        "group rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5 transition-all duration-300 hover:border-ink-500 hover:bg-ink-850",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-ink-600 bg-ink-800">
            {previewFiles[0] ? (
              <FileTypeIcon
                name={previewFiles[0].name}
                mime={previewFiles[0].mime_type}
                className="h-full w-full rounded-xl border-0 bg-transparent"
              />
            ) : (
              <Files className="h-5 w-5 text-muted" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to={`/app/shares/${share.id}`}
                className="truncate font-display text-[15px] font-semibold tracking-tight text-white hover:text-violet-200"
                title={share.name}
              >
                {share.name}
              </Link>
              {share.has_password && (
                <Lock className="h-3.5 w-3.5 shrink-0 text-muted" aria-label="Password protected" />
              )}
            </div>
            <p className="mt-0.5 truncate font-mono text-[11px] text-muted" title={prettyShareUrl(share.slug)}>
              {prettyShareUrl(share.slug)}
            </p>
          </div>
        </div>
        <ShareStateBadge state={state} />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <Files className="h-3 w-3" />
          {share.share_files.length} file{share.share_files.length === 1 ? "" : "s"}
        </span>
        <span>{size > 0 ? formatBytes(size) : "—"}</span>
        <span className="inline-flex items-center gap-1.5">
          <Download className="h-3 w-3" />
          {formatNumber(share.download_count)} download{share.download_count === 1 ? "" : "s"}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Clock className="h-3 w-3" />
          {expiryLabel(share.expires_at)}
        </span>
      </div>

      {state.kind !== "online" && state.detail && (
        <p className="mt-3 line-clamp-2 rounded-lg border border-ink-600/70 bg-ink-900/50 px-2.5 py-2 text-[11px] leading-relaxed text-muted">
          {state.detail}
        </p>
      )}

      <div className="mt-4">
        <ShareLinkBox url={url} compact />
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-ink-600/60 pt-3.5">
        <p className="text-[11px] text-muted/80">Created {formatDate(share.created_at)}</p>
        <div className="flex items-center gap-1.5">
          {state.kind === "needs-access" && (
            <Link
              to={`/app/shares/${share.id}`}
              className="inline-flex items-center gap-1 rounded-lg border border-warning/25 bg-warning/10 px-2.5 py-1.5 text-[11px] font-medium text-warning transition-colors hover:bg-warning/15"
            >
              Restore access
            </Link>
          )}
          <Link
            to={`/app/shares/${share.id}`}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-muted transition-colors hover:bg-white/[0.05] hover:text-white"
          >
            <Settings2 className="h-3.5 w-3.5" />
            Manage
          </Link>
          <Link
            to={`/d/${share.slug}`}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-violet-200 transition-colors hover:bg-violet-500/10 hover:text-white"
          >
            Open
            <ArrowUpRight className="h-3 w-3" />
          </Link>
        </div>
      </div>
    </article>
  );
}

export function ActiveTransfersPanel({ snapshot }: { snapshot: HostSnapshot }) {
  const transfers = snapshot.activeTransfers.filter(
    (transfer) => transfer.phase !== "completed" && transfer.phase !== "failed",
  );

  if (transfers.length === 0) return null;

  return (
    <div className="rounded-2xl border border-violet-500/20 bg-violet-500/[0.05] p-4">
      <div className="flex items-center gap-2">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-violet-400/50" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-violet-400" />
        </span>
        <p className="text-xs font-medium text-violet-100">
          {transfers.length} active transfer{transfers.length === 1 ? "" : "s"} from this browser
        </p>
      </div>
      <div className="mt-3 space-y-2">
        {transfers.slice(0, 4).map((transfer) => {
          const percent =
            transfer.totalBytes > 0
              ? Math.min(100, (transfer.transferredBytes / transfer.totalBytes) * 100)
              : 0;
          return (
            <div key={transfer.transferId} className="rounded-xl bg-ink-900/60 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 truncate text-[11px] text-white">
                  {transfer.currentFileName ?? transfer.shareName}
                </p>
                <span className="shrink-0 font-mono text-[10px] text-violet-200">{percent.toFixed(0)}%</span>
              </div>
              <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-ink-700">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-violet-600 to-violet-400 transition-[width]"
                  style={{ width: `${percent}%` }}
                />
              </div>
              <div className="mt-1 flex items-center justify-between text-[10px] text-muted">
                <span>{transfer.shareName}</span>
                <span className="capitalize">{transfer.phase}</span>
              </div>
            </div>
          );
        })}
      </div>
      <Link
        to="/app/shares"
        className="mt-3 inline-flex items-center gap-1 text-[11px] font-medium text-violet-200 hover:text-white"
      >
        View all shares <ArrowUpRight className="h-3 w-3" />
      </Link>
    </div>
  );
}

export function LocalStateNotice({
  share,
  snapshot,
  onRestore,
  restoring,
}: {
  share: ShareWithFiles;
  snapshot: HostSnapshot;
  onRestore?: () => void;
  restoring?: boolean;
}) {
  const state = deriveShareState(share, snapshot);
  if (state.kind === "online" || state.kind === "checking") return null;

  const isWarning = state.kind === "needs-access" || state.kind === "offline";

  return (
    <div
      className={cn(
        "rounded-xl border p-4",
        isWarning
          ? "border-warning/20 bg-warning/[0.05]"
          : "border-ink-600 bg-ink-900/50",
      )}
    >
      <p className="flex items-center gap-2 text-xs font-medium text-white">
        {state.kind === "paused" ? (
          <PauseCircle className="h-3.5 w-3.5 text-warning" />
        ) : (
          <span className="h-1.5 w-1.5 rounded-full bg-current text-warning" />
        )}
        {state.label}
      </p>
      <p className="mt-1 text-xs leading-relaxed text-muted">{state.detail}</p>
      {state.kind === "needs-access" && onRestore && (
        <button
          type="button"
          onClick={onRestore}
          disabled={restoring}
          className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg border border-violet-400/40 bg-violet-500 px-3 text-xs font-medium text-white transition-colors hover:bg-violet-400 disabled:opacity-50"
        >
          {restoring ? "Requesting…" : "Restore file access"}
        </button>
      )}
    </div>
  );
}
