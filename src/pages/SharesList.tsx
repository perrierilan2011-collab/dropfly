import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Plus,
  Search,
  FolderOpen,
  Radio,
  WifiOff,
  TriangleAlert,
  Clock,
  CirclePause,
  SlidersHorizontal,
  RefreshCw,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { buttonClasses } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Input";
import { EmptyState } from "@/components/ui/EmptyState";
import { ShareCard } from "@/components/share/ShareCard";
import { useHost } from "@/context/HostContext";
import { deriveShareState, type ShareStateKind } from "@/lib/share-state";
import { cn } from "@/lib/utils";

type Filter = "all" | "online" | "offline" | "attention" | "paused" | "expired";

const filters: Array<{ id: Filter; label: string; icon: typeof Radio }> = [
  { id: "all", label: "All", icon: SlidersHorizontal },
  { id: "online", label: "Online", icon: Radio },
  { id: "offline", label: "Offline", icon: WifiOff },
  { id: "attention", label: "Needs attention", icon: TriangleAlert },
  { id: "paused", label: "Paused", icon: CirclePause },
  { id: "expired", label: "Expired", icon: Clock },
];

function matchesFilter(kind: ShareStateKind, filter: Filter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "online":
      return kind === "online";
    case "offline":
      return kind === "offline" || kind === "checking" || kind === "empty";
    case "attention":
      return kind === "needs-access" || kind === "unavailable";
    case "paused":
      return kind === "paused";
    case "expired":
      return kind === "expired";
  }
}

type SortKey = "recent" | "downloads" | "name";

export default function SharesList() {
  const { snapshot, refresh } = useHost();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<SortKey>("recent");

  const counts = useMemo(() => {
    const result: Record<Filter, number> = {
      all: snapshot.shares.length,
      online: 0,
      offline: 0,
      attention: 0,
      paused: 0,
      expired: 0,
    };
    for (const share of snapshot.shares) {
      const kind = deriveShareState(share, snapshot).kind;
      for (const item of filters) {
        if (item.id !== "all" && matchesFilter(kind, item.id)) result[item.id] += 1;
      }
    }
    return result;
  }, [snapshot]);

  const shares = useMemo(() => {
    const term = query.trim().toLowerCase();
    const visible = snapshot.shares.filter((share) => {
      const kind = deriveShareState(share, snapshot).kind;
      if (!matchesFilter(kind, filter)) return false;
      if (!term) return true;
      return (
        share.name.toLowerCase().includes(term) ||
        share.slug.toLowerCase().includes(term) ||
        share.share_files.some((file) => file.name.toLowerCase().includes(term))
      );
    });

    return [...visible].sort((a, b) => {
      if (sort === "downloads") return b.download_count - a.download_count;
      if (sort === "name") return a.name.localeCompare(b.name);
      return b.created_at.localeCompare(a.created_at);
    });
  }, [snapshot, query, filter, sort]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="My shares"
        title="Every link, one place"
        description="Online means this browser is verified as hosting. Offline links are kept and come back when you reopen DROPly with the files."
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

      {!snapshot.loaded ? (
        <div className="grid gap-3 md:grid-cols-2">
          {[0, 1, 2, 3].map((index) => (
            <div
              key={index}
              className="h-[220px] animate-pulse rounded-2xl border border-ink-600/60 bg-ink-850/50"
            />
          ))}
        </div>
      ) : snapshot.shares.length === 0 ? (
        <div className="rounded-2xl border border-ink-600/80 bg-ink-850/60">
          <EmptyState
            icon={<FolderOpen className="h-5 w-5" />}
            title="No shares yet"
            description="Your shares live here with their live hosting state, download counts and local file health."
            action={
              <Link to="/app/shares/new" className={buttonClasses({ variant: "primary", size: "md" })}>
                <Plus className="h-4 w-4" />
                Create a share
              </Link>
            }
          />
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-3 rounded-2xl border border-ink-600/70 bg-ink-850/50 p-3 sm:flex-row sm:items-center">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search by name, link or file…"
                className="pl-9"
                aria-label="Search shares"
              />
            </div>
            <Select
              value={sort}
              onChange={(event) => setSort(event.target.value as SortKey)}
              className="sm:w-44"
              aria-label="Sort shares"
            >
              <option value="recent">Newest first</option>
              <option value="downloads">Most downloaded</option>
              <option value="name">Name A–Z</option>
            </Select>
          </div>

          <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
            {filters.map((item) => {
              const active = filter === item.id;
              const count = counts[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilter(item.id)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-2 text-[12px] font-medium transition-all duration-200",
                    active
                      ? "border-violet-500/30 bg-violet-500/10 text-white"
                      : "border-ink-600 bg-ink-900/50 text-muted hover:border-ink-500 hover:text-white",
                  )}
                >
                  <item.icon
                    className={cn("h-3.5 w-3.5", active ? "text-violet-300" : "text-muted")}
                  />
                  {item.label}
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 font-mono text-[10px]",
                      active ? "bg-violet-500/15 text-violet-200" : "bg-ink-800 text-muted/80",
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {shares.length === 0 ? (
            <div className="rounded-2xl border border-ink-600/80 bg-ink-850/60">
              <EmptyState
                icon={<Search className="h-5 w-5" />}
                title="No shares match"
                description={
                  query
                    ? `Nothing matched “${query}” in this filter. Try a different term.`
                    : "No shares are in this state right now."
                }
                action={
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      setFilter("all");
                    }}
                    className={buttonClasses({ variant: "secondary", size: "sm" })}
                  >
                    Clear filters
                  </button>
                }
              />
            </div>
          ) : (
            <>
              <p className="text-xs text-muted">
                Showing <span className="text-white">{shares.length}</span> of{" "}
                {snapshot.shares.length} share{snapshot.shares.length === 1 ? "" : "s"}
              </p>
              <div className="grid gap-3 md:grid-cols-2">
                {shares.map((share) => (
                  <ShareCard key={share.id} share={share} snapshot={snapshot} />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
