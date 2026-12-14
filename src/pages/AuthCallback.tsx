import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, Loader2, ShieldCheck } from "lucide-react";
import { LogoMark } from "@/components/ui/Logo";
import { buttonClasses } from "@/components/ui/Button";
import { consumeAuthNext } from "@/lib/auth-navigation";
import { getSupabase } from "@/lib/supabase";

type Phase = "working" | "error";

function safeNext(raw: string | null): string {
  if (!raw) return "/app";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/app";
  return raw;
}

function readHashError(): string | null {
  if (!window.location.hash) return null;
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const description = params.get("error_description") ?? params.get("error");
  return description ? description.replace(/\+/g, " ") : null;
}

export default function AuthCallback() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [phase, setPhase] = useState<Phase>("working");
  const [message, setMessage] = useState("Completing secure sign-in…");
  const settled = useRef(false);
  const started = useRef(false);

  useEffect(() => {
    // StrictMode mounts effects twice in development; exchanging the same PKCE
    // code twice would fail even though the first exchange succeeded.
    if (started.current) return;
    started.current = true;

    const supabase = getSupabase();
    // `next` is normally recovered from sessionStorage. The query fallback
    // keeps custom callback links working.
    const next = safeNext(params.get("next") ?? consumeAuthNext());
    const code = params.get("code");
    const queryError =
      params.get("error_description") ??
      params.get("error") ??
      params.get("error_code") ??
      readHashError();

    const succeed = (): void => {
      if (settled.current) return;
      settled.current = true;
      // `replace` removes the one-time code from browser history.
      navigate(next, { replace: true });
    };

    const fail = (reason: string): void => {
      if (settled.current) return;
      settled.current = true;
      setPhase("error");
      setMessage(reason);
    };

    void (async () => {
      if (queryError) {
        fail(queryError.replace(/\+/g, " "));
        return;
      }

      const existing = await supabase.auth.getSession();
      if (existing.error) {
        fail(existing.error.message);
        return;
      }

      if (!code) {
        if (existing.data.session) {
          succeed();
        } else {
          fail(
            "This link did not return an authorization code. It may have expired or already been used.",
          );
        }
        return;
      }

      // Always exchange a fresh code, even if this browser already has a
      // session: recovery links must apply to the account that owns the link.
      const { data, error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) {
        fail(error.message);
        return;
      }
      if (!data.session) {
        fail("Supabase did not return a session for this link.");
        return;
      }
      succeed();
    })();
  }, [navigate, params]);

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-grid mask-fade-radial opacity-60" />
      <LogoMark className="h-12 w-12" />

      {phase === "working" ? (
        <div className="mt-6 flex flex-col items-center gap-3 text-center">
          <h1 className="font-display text-xl font-semibold tracking-tight text-white">
            Verifying your link
          </h1>
          <p className="flex items-center gap-2 text-sm text-muted">
            <Loader2 className="h-4 w-4 animate-spin" />
            {message}
          </p>
          <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-muted/70">
            <ShieldCheck className="h-3 w-3" /> Verifying with Supabase Auth
          </p>
        </div>
      ) : (
        <div className="mt-6 w-full max-w-md rounded-2xl border border-ink-600 bg-ink-850 p-6 text-center shadow-soft">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-danger/25 bg-danger/10 text-danger">
            <AlertCircle className="h-5 w-5" />
          </div>
          <h1 className="mt-4 font-display text-xl font-semibold tracking-tight text-white">
            Link could not be verified
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">{message}</p>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Link to="/login" className={buttonClasses({ variant: "primary" })}>
              Back to sign in
            </Link>
            <Link to="/" className={buttonClasses({ variant: "secondary" })}>
              <ArrowLeft className="h-4 w-4" />
              Back to home
            </Link>
          </div>
        </div>
      )}

      {phase === "error" && (
        <p className="mt-5 max-w-md text-center text-[11px] leading-relaxed text-muted/70">
          Confirmation and recovery links expire quickly and can only be used once. Request a
          new one from the sign-in page if needed.
        </p>
      )}
    </div>
  );
}
