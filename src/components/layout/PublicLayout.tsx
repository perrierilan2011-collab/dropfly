import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Logo } from "@/components/ui/Logo";
import { buttonClasses } from "@/components/ui/Button";
import { Avatar } from "@/components/ui/Avatar";
import { useAuth } from "@/context/AuthContext";
import { ArrowUpRight } from "lucide-react";

export function PublicNav({ compact = false }: { compact?: boolean }) {
  const { session, profile } = useAuth();
  const displayName = profile?.display_name || profile?.username || "Account";

  return (
    <header className="sticky top-0 z-40 border-b border-ink-600/50 bg-ink-950/75 backdrop-blur-xl">
      <div className="mx-auto flex h-16 w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-8">
          <Logo />
          {!compact && (
            <nav className="hidden items-center gap-1 md:flex" aria-label="Main navigation">
              {[
                ["How it works", "/#how-it-works"],
                ["Features", "/#features"],
                ["Security", "/#security"],
                ["FAQ", "/#faq"],
              ].map(([label, href]) => (
                <Link
                  key={href}
                  to={href}
                  className="rounded-lg px-3 py-2 text-[13px] font-medium text-muted transition-colors hover:bg-white/[0.04] hover:text-white"
                >
                  {label}
                </Link>
              ))}
            </nav>
          )}
        </div>

        <div className="flex items-center gap-2">
          {session ? (
            <>
              <Link
                to="/app"
                className={buttonClasses({ variant: "secondary", size: "sm" })}
              >
                Dashboard
              </Link>
              <Link
                to="/app/profile"
                className="ml-1 rounded-full outline-none ring-offset-2 ring-offset-ink-950 focus-visible:ring-2 focus-visible:ring-violet-400"
                aria-label={`Open ${displayName}'s profile`}
              >
                <Avatar
                  src={profile?.avatar_url}
                  name={displayName}
                  className="h-8 w-8"
                />
              </Link>
            </>
          ) : (
            <>
              <Link
                to="/login"
                className={buttonClasses({ variant: "ghost", size: "sm", className: "hidden sm:inline-flex" })}
              >
                Sign in
              </Link>
              <Link
                to="/login?next=/app/shares/new"
                className={buttonClasses({ variant: "primary", size: "sm" })}
              >
                Start sharing
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-ink-600/50 bg-ink-950">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 py-10 sm:px-6 lg:px-8">
        <div className="flex flex-col justify-between gap-8 md:flex-row">
          <div className="max-w-sm space-y-3">
            <Logo />
            <p className="text-sm leading-relaxed text-muted">
              Peer-to-peer file sharing without the cloud. Your files stay on your
              devices — DROPly only keeps the link.
            </p>
            <div className="inline-flex items-center gap-2 rounded-full border border-ink-600 bg-ink-900/60 px-3 py-1 text-[11px] text-muted">
              <span className="h-1.5 w-1.5 rounded-full bg-success" />
              Built on encrypted WebRTC
            </div>
          </div>

          <div className="grid grid-cols-2 gap-8 text-sm sm:grid-cols-3">
            <div className="space-y-2.5">
              <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted/70">Product</p>
              <FooterLink href="/#how-it-works">How it works</FooterLink>
              <FooterLink href="/#features">Features</FooterLink>
              <FooterLink href="/#availability">Availability</FooterLink>
              <FooterLink href="/#faq">FAQ</FooterLink>
            </div>
            <div className="space-y-2.5">
              <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted/70">Account</p>
              <FooterLink href="/app">Dashboard</FooterLink>
              <FooterLink href="/app/shares/new">New share</FooterLink>
              <FooterLink href="/app/settings">Settings</FooterLink>
              <FooterLink href="/login">Sign in</FooterLink>
            </div>
            <div className="space-y-2.5">
              <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted/70">Trust</p>
              <FooterLink href="/#security">Security model</FooterLink>
              <FooterLink href="/#faq">Browser support</FooterLink>
              <FooterLink href="/#faq">Host offline</FooterLink>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-ink-600/50 pt-6 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} DROPly. No files stored on our servers.</p>
          <p>Made for direct transfers. Respect the files you share.</p>
        </div>
      </div>
    </footer>
  );
}

function FooterLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link to={href} className="block text-muted transition-colors hover:text-white">
      {children}
    </Link>
  );
}

export function PublicLayout({
  children,
  compactNav = true,
}: {
  children: ReactNode;
  compactNav?: boolean;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <PublicNav compact={compactNav} />
      <main className="flex-1">{children}</main>
      <SiteFooter />
    </div>
  );
}
