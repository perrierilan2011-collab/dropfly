import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  WifiOff,
} from "lucide-react";
import { Logo, LogoMark } from "@/components/ui/Logo";
import { DiscordIcon } from "@/components/ui/icons";
import { buttonClasses } from "@/components/ui/Button";
import { useAuth } from "@/context/AuthContext";

export default function Login() {
  const { signInWithDiscord } = useAuth();
  const [params] = useSearchParams();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rawNext = params.get("next") ?? "";
  const next = rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/app";
  const oauthError = params.get("error_description") ?? params.get("error");

  const handleDiscord = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithDiscord(next);
      // Redirect happens on OAuth consent; keep the spinner until the browser leaves.
    } catch (cause) {
      setLoading(false);
      setError(
        cause instanceof Error ? cause.message : "Could not start Discord sign-in.",
      );
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden">
      <div className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute inset-0 bg-grid mask-fade-radial opacity-60" />
        <div className="absolute -top-40 left-1/2 h-[480px] w-[720px] -translate-x-1/2 rounded-full bg-violet-600/10 blur-[130px]" />
      </div>

      <div className="mx-auto flex w-full max-w-7xl items-center justify-between px-4 py-6 sm:px-6 lg:px-8">
        <Logo />
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] text-muted transition-colors hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to home
        </Link>
      </div>

      <main className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-12 px-4 py-10 sm:px-6 lg:grid-cols-[1.02fr_0.98fr] lg:gap-16 lg:px-8">
        <div className="hidden lg:block">
          <div className="inline-flex items-center gap-2 rounded-full border border-violet-500/20 bg-violet-500/[0.07] px-3 py-1.5 text-xs font-medium text-violet-200">
            <Sparkles className="h-3.5 w-3.5" />
            Your dashboard for direct transfers
          </div>

          <h1 className="mt-6 font-display text-[3.2rem] font-semibold leading-[0.98] tracking-[-0.03em] text-white">
            Links in.
            <br />
            <span className="text-gradient">Bytes straight out.</span>
          </h1>

          <p className="mt-5 max-w-md text-[15px] leading-relaxed text-muted">
            Sign in once to create links, see authoritative host status and manage your
            shares. Recipients never need an account.
          </p>

          <div className="mt-9 space-y-4">
            {[
              {
                icon: HardDrive,
                title: "Files stay on your device",
                detail: "No upload, no storage bucket, no hidden copies.",
              },
              {
                icon: WifiOff,
                title: "Honest availability",
                detail: "Online only when your browser is actually hosting.",
              },
              {
                icon: KeyRound,
                title: "You control every link",
                detail: "Custom slug, password, expiry and pause — any time.",
              },
            ].map((item) => (
              <div key={item.title} className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-ink-600 bg-ink-850 text-violet-300">
                  <item.icon className="h-4 w-4" strokeWidth={1.9} />
                </span>
                <div>
                  <p className="text-sm font-medium text-white">{item.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">{item.detail}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-10 flex items-center gap-2 text-[11px] text-muted/70">
            <ShieldCheck className="h-3.5 w-3.5" />
            Discord OAuth2 secured by Supabase Auth — no extra password.
          </div>
        </div>

        <div className="mx-auto w-full max-w-md">
          <div className="overflow-hidden rounded-3xl border border-ink-600 bg-ink-850/90 shadow-soft backdrop-blur-xl">
            <div className="border-b border-ink-600/70 p-6 sm:p-8">
              <LogoMark className="h-11 w-11" />
              <h2 className="mt-5 font-display text-2xl font-semibold tracking-tight text-white">
                Sign in to DROPly
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">
                Continue with Discord to manage your shares. It takes one click.
              </p>
            </div>

            <div className="p-6 sm:p-8">
              {(oauthError || error) && (
                <div
                  className="mb-4 rounded-xl border border-danger/25 bg-danger/[0.06] p-3 text-xs leading-relaxed text-danger"
                  role="alert"
                >
                  <p>
                    {oauthError
                      ? `Discord sign-in failed: ${oauthError}`
                      : error}
                  </p>
                  <p className="mt-2 border-t border-danger/15 pt-2 text-[11px] leading-relaxed text-danger/80">
                    Check that Discord is enabled in Supabase Authentication → Providers,
                    the Discord OAuth2 redirect is{" "}
                    <span className="font-mono">
                      https://&lt;project-ref&gt;.supabase.co/auth/v1/callback
                    </span>
                    , and{" "}
                    <span className="font-mono">
                      {window.location.origin}/auth/callback
                    </span>{" "}
                    is allow-listed in Supabase URL Configuration.
                  </p>
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleDiscord()}
                disabled={loading}
                className="flex h-12 w-full items-center justify-center gap-2.5 rounded-xl bg-[#5865F2] px-5 text-[15px] font-medium text-white transition-all duration-200 hover:bg-[#4752c4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-850 disabled:cursor-wait disabled:opacity-70"
              >
                {loading ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <DiscordIcon className="h-5 w-5" />
                )}
                {loading ? "Opening Discord…" : "Continue with Discord"}
              </button>

              <div className="mt-5 space-y-2.5 text-[11px] leading-relaxed text-muted">
                <p className="flex items-start gap-2">
                  <Check className="mt-0.5 h-3 w-3 shrink-0 text-success" />
                  We only read your Discord username, avatar and email to create your profile.
                </p>
                <p className="flex items-start gap-2">
                  <Lock className="mt-0.5 h-3 w-3 shrink-0 text-success" />
                  Your Discord password is never shared with DROPly.
                </p>
              </div>

              <div className="my-6 flex items-center gap-3">
                <div className="h-px flex-1 bg-ink-600" />
                <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted/60">
                  Only senders sign in
                </span>
                <div className="h-px flex-1 bg-ink-600" />
              </div>

              <p className="text-center text-xs leading-relaxed text-muted">
                Opening a shared link?{" "}
                <span className="text-white/85">Recipients never need an account.</span>
              </p>
            </div>
          </div>

          <p className="mt-5 text-center text-[11px] leading-relaxed text-muted/70">
            By continuing you agree to share only files you have the right to distribute.
            DROPly does not store or inspect file contents.
          </p>

          <div className="mt-6 flex justify-center">
            <Link to="/" className={buttonClasses({ variant: "ghost", size: "sm" })}>
              Explore DROPly first
            </Link>
          </div>
        </div>
      </main>

      <footer className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-6 text-[11px] text-muted/60 sm:px-6 lg:px-8">
        <p>© {new Date().getFullYear()} DROPly</p>
        <p className="inline-flex items-center gap-1.5">
          <Lock className="h-3 w-3" /> Files never touch our servers
        </p>
      </footer>
    </div>
  );
}
