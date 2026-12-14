import { Link, useSearchParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, RefreshCw, ShieldAlert } from "lucide-react";
import { ShareShell } from "@/components/layout/ShareShell";
import { buttonClasses } from "@/components/ui/Button";

const DEFAULT_MESSAGE =
  "Discord sign-in did not complete. The request may have expired, been cancelled, or the OAuth callback is not configured.";

export default function AuthError() {
  const [params] = useSearchParams();
  const message =
    params.get("error_description") ??
    params.get("message") ??
    params.get("error") ??
    DEFAULT_MESSAGE;

  return (
    <ShareShell>
      <div className="relative">
        <div className="pointer-events-none absolute inset-0 -z-10 bg-grid opacity-40 [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]" />
        <div className="mx-auto w-full max-w-md px-4 py-16 sm:py-24">
          <div className="overflow-hidden rounded-3xl border border-ink-600 bg-ink-850/90 shadow-soft">
            <div className="border-b border-ink-600/70 p-6 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-danger/25 bg-danger/10 text-danger">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <h1 className="mt-4 font-display text-xl font-semibold tracking-tight text-white">
                Authentication failed
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">
                We could not complete the secure sign-in handshake.
              </p>
            </div>

            <div className="space-y-4 p-6">
              <div className="flex items-start gap-2.5 rounded-xl border border-danger/20 bg-danger/[0.05] p-3.5 text-xs leading-relaxed text-danger">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{message.replace(/\+/g, " ")}</span>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <Link
                  to="/login"
                  className={buttonClasses({ variant: "primary", size: "md", className: "flex-1" })}
                >
                  <RefreshCw className="h-4 w-4" />
                  Try again
                </Link>
                <Link
                  to="/"
                  className={buttonClasses({ variant: "secondary", size: "md", className: "flex-1" })}
                >
                  <ArrowLeft className="h-4 w-4" />
                  Home
                </Link>
              </div>

              <div className="rounded-xl border border-ink-600/70 bg-ink-900/50 p-3.5">
                <p className="text-[11px] font-medium text-white">Still stuck?</p>
                <ul className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-muted">
                  <li>
                    • Confirm your Supabase redirect URL includes{" "}
                    <span className="font-mono text-violet-200">/auth/callback</span>.
                  </li>
                  <li>
                    • Confirm Discord is enabled in Supabase Auth → Providers with the Supabase
                    callback URL from the docs.
                  </li>
                  <li>• Details are in docs/DISCORD_OAUTH.md at the project root.</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </div>
    </ShareShell>
  );
}
