import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  LayoutDashboard,
  FolderOpen,
  Plus,
  Settings,
  UserRound,
  LogOut,
  Menu,
  X,
  ArrowLeftRight,
  Radio,
  ShieldCheck,
  ChevronRight,
} from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { Avatar } from "@/components/ui/Avatar";
import { buttonClasses } from "@/components/ui/Button";
import { StatusDot } from "@/components/ui/Badge";
import { useAuth } from "@/context/AuthContext";
import { useHost } from "@/context/HostContext";
import { cn } from "@/lib/utils";

const navItems = [
  { to: "/app", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/app/shares", label: "My shares", icon: FolderOpen, end: false },
];

const secondaryItems = [
  { to: "/app/settings", label: "Settings", icon: Settings },
  { to: "/app/profile", label: "Profile", icon: UserRound },
];

function hostingInfo(status: string): {
  label: string;
  detail: string;
  tone: "success" | "warning" | "danger" | "muted";
} {
  switch (status) {
    case "ready":
      return {
        label: "Host connected",
        detail: "Keep this tab open to host files.",
        tone: "success",
      };
    case "reconnecting":
    case "connecting":
      return {
        label: "Reconnecting",
        detail: "Shares stay offline until the link is verified.",
        tone: "warning",
      };
    case "auth-error":
      return {
        label: "Session issue",
        detail: "Hosting is paused. Sign in again if this persists.",
        tone: "danger",
      };
    default:
      return {
        label: "Starting host",
        detail: "Checking which local files are available.",
        tone: "muted",
      };
  }
}

export function AppShell() {
  const { profile, user, signOut } = useAuth();
  const { snapshot } = useHost();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const displayName = profile?.display_name || profile?.username || user?.email || "Account";
  const info = hostingInfo(snapshot.status);
  const onlineCount = snapshot.shares.filter(
    (share) => snapshot.presence[share.id]?.online,
  ).length;
  const activeTransfers = snapshot.activeTransfers.filter(
    (transfer) => transfer.phase === "transferring" || transfer.phase === "connecting",
  ).length;

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [mobileOpen]);

  const handleSignOut = async () => {
    await signOut();
    navigate("/", { replace: true });
  };

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center justify-between px-5">
        <Logo />
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-white/[0.05] hover:text-white lg:hidden"
          aria-label="Close menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="px-4 pt-4">
        <Link
          to="/app/shares/new"
          className={buttonClasses({ variant: "primary", size: "md", className: "w-full justify-between" })}
        >
          <span className="flex items-center gap-2">
            <Plus className="h-4 w-4" />
            New share
          </span>
          <ChevronRight className="h-4 w-4 opacity-70" />
        </Link>
      </div>

      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-6" aria-label="Workspace">
        <div className="space-y-1">
          <p className="px-3 pb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-muted/60">
            Workspace
          </p>
          {navItems.map((item) => (
            <NavItem key={item.to} {...item} />
          ))}
        </div>

        <div className="space-y-1">
          <p className="px-3 pb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-muted/60">
            Account
          </p>
          {secondaryItems.map((item) => (
            <NavItem key={item.to} {...item} />
          ))}
        </div>

        {activeTransfers > 0 && (
          <div className="mx-1 rounded-xl border border-violet-500/20 bg-violet-500/[0.06] p-3">
            <div className="flex items-center gap-2 text-violet-200">
              <ArrowLeftRight className="h-3.5 w-3.5" />
              <p className="text-xs font-medium">
                {activeTransfers} active transfer{activeTransfers > 1 ? "s" : ""}
              </p>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              Direct P2P data is flowing from this browser.
            </p>
          </div>
        )}
      </nav>

      <div className="space-y-3 border-t border-ink-600/50 p-4">
        <div className="rounded-xl border border-ink-600/80 bg-ink-900/60 p-3">
          <div className="flex items-center gap-2">
            <StatusDot
              tone={info.tone === "muted" ? "muted" : info.tone}
              pulse={info.tone === "success" || info.tone === "warning"}
            />
            <span className="text-xs font-medium text-white">{info.label}</span>
            {onlineCount > 0 && (
              <span className="ml-auto text-[10px] text-muted">
                {onlineCount} online
              </span>
            )}
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-muted">{info.detail}</p>
        </div>

        <div className="flex items-center gap-2.5 rounded-xl p-1.5">
          <Link to="/app/profile" className="shrink-0" aria-label="Open profile">
            <Avatar src={profile?.avatar_url} name={displayName} className="h-9 w-9" />
          </Link>
          <div className="min-w-0 flex-1">
            <Link
              to="/app/profile"
              className="block truncate text-[13px] font-medium text-white hover:text-violet-200"
            >
              {displayName}
            </Link>
            <p className="truncate text-[11px] text-muted">
              {profile?.username ? `@${profile.username}` : user?.email ?? "Account"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-white/[0.05] hover:text-white"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 px-2 text-[10px] text-muted/60">
          <ShieldCheck className="h-3 w-3" />
          Files never touch DROPly servers
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-ink-950">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[272px] border-r border-ink-600/60 bg-ink-900/50 backdrop-blur-xl lg:block">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 animate-fade-in bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="absolute inset-y-0 left-0 w-[290px] animate-fade-in border-r border-ink-600 bg-ink-900 shadow-soft">
            {sidebarContent}
          </div>
        </div>
      )}

      <div className="lg:pl-[272px]">
        <header className="sticky top-0 z-30 border-b border-ink-600/50 bg-ink-950/80 backdrop-blur-xl">
          <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-ink-600 text-muted hover:bg-white/[0.04] hover:text-white lg:hidden"
                aria-label="Open menu"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="flex items-center gap-2 text-[12px] text-muted">
                <Radio
                  className={cn(
                    "h-3.5 w-3.5",
                    snapshot.status === "ready" ? "text-success" : "text-warning",
                  )}
                />
                <span className="hidden sm:inline">
                  {snapshot.status === "ready"
                    ? "Hosting is live on this device"
                    : "Verifying host connection"}
                </span>
                <span className="sm:hidden">{info.label}</span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Link
                to="/app/shares"
                className={buttonClasses({ variant: "ghost", size: "sm", className: "hidden sm:inline-flex" })}
              >
                My links
              </Link>
              <Link
                to="/app/shares/new"
                className={buttonClasses({ variant: "secondary", size: "sm" })}
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">New share</span>
              </Link>
              <Link to="/app/profile" aria-label="Profile">
                <Avatar src={profile?.avatar_url} name={displayName} className="h-8 w-8" />
              </Link>
            </div>
          </div>
        </header>

        {(snapshot.status === "reconnecting" ||
          snapshot.status === "auth-error" ||
          snapshot.error) &&
          snapshot.loaded && (
            <div className="border-b border-warning/15 bg-warning/[0.05]">
              <div className="mx-auto flex w-full max-w-[1440px] items-center gap-2 px-4 py-2 text-xs text-warning/90 sm:px-6 lg:px-8">
                <StatusDot tone="warning" pulse />
                <p>
                  {snapshot.status === "auth-error"
                    ? "Hosting paused — your session could not be verified. Reconnecting automatically."
                    : snapshot.error
                      ? snapshot.error
                      : "Signaling disconnected — shares are shown offline until the connection is verified."}
                </p>
              </div>
            </div>
          )}

        <main className="mx-auto w-full max-w-[1440px] px-4 pb-16 pt-6 sm:px-6 lg:px-8 lg:pt-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function NavItem({
  to,
  label,
  icon: Icon,
  end,
}: {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          "group flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-all duration-200",
          isActive
            ? "bg-violet-500/10 text-white shadow-[inset_0_0_0_1px_rgba(139,92,246,0.18)]"
            : "text-muted hover:bg-white/[0.04] hover:text-white",
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon
            className={cn(
              "h-4 w-4 transition-colors",
              isActive ? "text-violet-300" : "text-muted group-hover:text-white/80",
            )}
            strokeWidth={1.9}
          />
          {label}
          {isActive && <span className="ml-auto h-1 w-1 rounded-full bg-violet-400" />}
        </>
      )}
    </NavLink>
  );
}
