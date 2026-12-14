import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  HardDrive,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  Sparkles,
  UserRound,
  WifiOff,
} from "lucide-react";
import { Logo, LogoMark } from "@/components/ui/Logo";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Field, Input, PasswordInput } from "@/components/ui/Input";
import { useAuth } from "@/context/AuthContext";
import { authErrorMessage } from "@/lib/auth-errors";

type Mode = "signin" | "signup" | "reset";
type Feedback = { kind: "confirm" | "reset"; email: string } | null;

export default function Login() {
  const { signIn, signUp, requestPasswordReset, resendConfirmation } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();

  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState<string | null>(null);

  const rawNext = params.get("next") ?? "";
  const next =
    rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/app";
  const callbackError =
    params.get("error_description") ??
    params.get("error") ??
    params.get("error_code");

  function switchMode(nextMode: Mode) {
    setMode(nextMode);
    setError(null);
    setFeedback(null);
    setResendMessage(null);
    setPassword("");
    setConfirmPassword("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setResendMessage(null);

    if (!email.trim()) {
      setError("Enter your email address.");
      return;
    }

    if (mode === "reset") {
      setLoading(true);
      try {
        await requestPasswordReset(email);
        setFeedback({ kind: "reset", email: email.trim() });
      } catch (cause) {
        setError(authErrorMessage(cause, "Could not send the recovery email."));
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!password) {
      setError("Enter your password.");
      return;
    }

    if (mode === "signup") {
      if (password.length < 8) {
        setError("Use at least 8 characters for your password.");
        return;
      }
      if (password !== confirmPassword) {
        setError("The two passwords do not match.");
        return;
      }
    }

    setLoading(true);
    try {
      if (mode === "signin") {
        await signIn(email, password);
        navigate(next, { replace: true });
      } else {
        const result = await signUp({
          email,
          password,
          displayName,
          nextPath: next,
        });
        if (result.needsEmailConfirmation) {
          setFeedback({ kind: "confirm", email: email.trim() });
        } else {
          navigate(next, { replace: true });
        }
      }
    } catch (cause) {
      setError(
        authErrorMessage(
          cause,
          mode === "signin"
            ? "Could not sign in. Please try again."
            : "Could not create your account. Please try again.",
        ),
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    if (!feedback) return;
    setResending(true);
    setResendMessage(null);
    try {
      await resendConfirmation(feedback.email);
      setResendMessage("Email sent again. Check your inbox and spam folder.");
    } catch (cause) {
      setResendMessage(authErrorMessage(cause, "Could not resend the email."));
    } finally {
      setResending(false);
    }
  }

  const heading =
    feedback?.kind === "confirm"
      ? "Check your inbox"
      : feedback?.kind === "reset"
        ? "Check your inbox"
        : mode === "signup"
          ? "Create your account"
          : mode === "reset"
            ? "Reset your password"
            : "Sign in to DROPly";

  const subheading =
    feedback?.kind === "confirm"
      ? "One more step to start sharing."
      : feedback?.kind === "reset"
        ? "We sent you a recovery link."
        : mode === "signup"
          ? "Email and password. No third-party account required."
          : mode === "reset"
            ? "Enter your email and we will send a secure recovery link."
            : "Use your email and password to manage your shares.";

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
            Email and password secured by Supabase Auth.
          </div>
        </div>

        <div className="mx-auto w-full max-w-md">
          <div className="overflow-hidden rounded-3xl border border-ink-600 bg-ink-850/90 shadow-soft backdrop-blur-xl">
            <div className="border-b border-ink-600/70 p-6 sm:p-8">
              <LogoMark className="h-11 w-11" />
              <h2 className="mt-5 font-display text-2xl font-semibold tracking-tight text-white">
                {heading}
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{subheading}</p>
            </div>

            <div className="p-6 sm:p-8">
              {(callbackError || error) && (
                <div
                  className="mb-4 rounded-xl border border-danger/25 bg-danger/[0.06] p-3 text-xs leading-relaxed text-danger"
                  role="alert"
                >
                  {callbackError
                    ? `Sign-in link failed: ${callbackError.replace(/\+/g, " ")}`
                    : error}
                </div>
              )}

              {feedback ? (
                <div className="space-y-4">
                  <div className="flex items-start gap-3 rounded-xl border border-violet-500/20 bg-violet-500/[0.06] p-4">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-violet-500/25 bg-violet-500/10 text-violet-200">
                      <Mail className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white">
                        {feedback.kind === "confirm" ? "Confirm your email" : "Recovery link sent"}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-muted">
                        {feedback.kind === "confirm"
                          ? "We sent a verification link to "
                          : "If an account exists for "}
                        <span className="font-medium text-white">{feedback.email}</span>
                        {feedback.kind === "confirm"
                          ? ". Open it to activate your account and sign in."
                          : ", a password reset link is on its way. It expires shortly."}
                      </p>
                    </div>
                  </div>

                  {resendMessage && (
                    <p className="text-xs leading-relaxed text-muted" role="status">
                      {resendMessage}
                    </p>
                  )}

                  <div className="flex flex-col gap-2">
                    {feedback.kind === "confirm" && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="md"
                        loading={resending}
                        onClick={() => void handleResend()}
                      >
                        Resend verification email
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="md"
                      onClick={() => switchMode("signin")}
                    >
                      Back to sign in
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  {mode !== "reset" && (
                    <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl border border-ink-600 bg-ink-950/60 p-1">
                      {(
                        [
                          { id: "signin", label: "Sign in" },
                          { id: "signup", label: "Create account" },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => switchMode(tab.id)}
                          aria-pressed={mode === tab.id}
                          className={`h-9 rounded-lg text-[13px] font-medium transition-colors ${
                            mode === tab.id
                              ? "bg-violet-500/15 text-white"
                              : "text-muted hover:text-white"
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  )}

                  <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
                    {mode === "signup" && (
                      <Field
                        label="Display name"
                        htmlFor="display-name"
                        hint="Optional. Shown on your dashboard and public links."
                      >
                        <Input
                          id="display-name"
                          autoComplete="name"
                          value={displayName}
                          onChange={(event) => setDisplayName(event.target.value)}
                          maxLength={80}
                          placeholder="Your name"
                        />
                      </Field>
                    )}

                    <Field label="Email" htmlFor="email">
                      <Input
                        id="email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        placeholder="you@example.com"
                        required
                      />
                    </Field>

                    {mode !== "reset" && (
                      <Field
                        label="Password"
                        htmlFor="password"
                        hint={mode === "signup" ? "At least 8 characters." : undefined}
                      >
                        <PasswordInput
                          id="password"
                          autoComplete={
                            mode === "signup" ? "new-password" : "current-password"
                          }
                          value={password}
                          onChange={(event) => setPassword(event.target.value)}
                          placeholder="Your password"
                          required
                        />
                      </Field>
                    )}

                    {mode === "signup" && (
                      <Field label="Confirm password" htmlFor="confirm-password">
                        <PasswordInput
                          id="confirm-password"
                          autoComplete="new-password"
                          value={confirmPassword}
                          onChange={(event) => setConfirmPassword(event.target.value)}
                          placeholder="Repeat your password"
                          required
                        />
                      </Field>
                    )}

                    {mode === "signin" && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => switchMode("reset")}
                          className="text-[12px] text-muted transition-colors hover:text-violet-200"
                        >
                          Forgot password?
                        </button>
                      </div>
                    )}

                    <Button
                      type="submit"
                      variant="primary"
                      size="lg"
                      loading={loading}
                      className="w-full"
                    >
                      {mode === "signin"
                        ? "Sign in"
                        : mode === "signup"
                          ? "Create account"
                          : "Send recovery link"}
                    </Button>
                  </form>

                  {mode === "reset" && (
                    <button
                      type="button"
                      onClick={() => switchMode("signin")}
                      className="mt-4 inline-flex items-center gap-1.5 text-[12px] text-muted transition-colors hover:text-white"
                    >
                      <ArrowLeft className="h-3 w-3" />
                      Back to sign in
                    </button>
                  )}
                </>
              )}

              <div className="mt-5 space-y-2.5 text-[11px] leading-relaxed text-muted">
                <p className="flex items-start gap-2">
                  <Check className="mt-0.5 h-3 w-3 shrink-0 text-success" />
                  {mode === "signup"
                    ? "Your email is only used for sign-in and account recovery."
                    : "Your password is hashed by Supabase Auth and never stored by DROPly."}
                </p>
                <p className="flex items-start gap-2">
                  {mode === "signup" ? (
                    <UserRound className="mt-0.5 h-3 w-3 shrink-0 text-success" />
                  ) : (
                    <Lock className="mt-0.5 h-3 w-3 shrink-0 text-success" />
                  )}
                  {mode === "signup"
                    ? "You choose the display name recipients may see."
                    : "Recipients never need an account to download."}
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
