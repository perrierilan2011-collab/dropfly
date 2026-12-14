import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Check, KeyRound, Lock, ShieldCheck } from "lucide-react";
import { LogoMark } from "@/components/ui/Logo";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Field, PasswordInput } from "@/components/ui/Input";
import { FullPageLoader } from "@/components/layout/RouteGuards";
import { useAuth } from "@/context/AuthContext";
import { authErrorMessage } from "@/lib/auth-errors";

export default function ResetPassword() {
  const { session, user, loading, updatePassword } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError("Use at least 8 characters for your new password.");
      return;
    }
    if (password !== confirmPassword) {
      setError("The two passwords do not match.");
      return;
    }

    setSaving(true);
    try {
      await updatePassword(password);
      navigate("/app", { replace: true });
    } catch (cause) {
      setError(authErrorMessage(cause, "Could not update your password."));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <FullPageLoader label="Checking your recovery link…" />;

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4 py-12">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-grid mask-fade-radial opacity-60" />

      <Link to="/" className="mb-8 inline-flex items-center gap-2 text-sm text-muted hover:text-white">
        <ArrowLeft className="h-4 w-4" />
        Back to DROPly
      </Link>

      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-ink-600 bg-ink-850/90 shadow-soft backdrop-blur-xl">
        <div className="border-b border-ink-600/70 p-6 sm:p-8">
          <LogoMark className="h-11 w-11" />
          <h1 className="mt-5 font-display text-2xl font-semibold tracking-tight text-white">
            {session ? "Choose a new password" : "Recovery link required"}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            {session
              ? user?.email
                ? `Set a new password for ${user.email}.`
                : "Set a new password for your account."
              : "Open the recovery link from your email to reset your password."}
          </p>
        </div>

        <div className="p-6 sm:p-8">
          {!session ? (
            <div className="space-y-5">
              <div className="flex items-start gap-3 rounded-xl border border-warning/20 bg-warning/[0.05] p-4 text-xs leading-relaxed text-muted">
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                Recovery links expire quickly and can only be used once. Request a new one if
                yours is no longer valid.
              </div>
              <Link
                to="/login"
                className={buttonClasses({ variant: "primary", size: "lg", className: "w-full" })}
              >
                Request a new link
              </Link>
            </div>
          ) : (
            <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
              {error && (
                <div
                  className="rounded-xl border border-danger/25 bg-danger/[0.06] p-3 text-xs leading-relaxed text-danger"
                  role="alert"
                >
                  {error}
                </div>
              )}

              <Field label="New password" htmlFor="new-password" hint="At least 8 characters.">
                <PasswordInput
                  id="new-password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="New password"
                  required
                />
              </Field>

              <Field label="Confirm new password" htmlFor="confirm-new-password">
                <PasswordInput
                  id="confirm-new-password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  placeholder="Repeat the new password"
                  required
                />
              </Field>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={saving}
                className="w-full"
                leftIcon={<Check className="h-4 w-4" />}
              >
                Update password
              </Button>

              <p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted">
                <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-success" />
                Updating your password does not affect your hosted files. Keep this tab open
                while sharing.
              </p>
            </form>
          )}
        </div>
      </div>

      <p className="mt-6 inline-flex items-center gap-1.5 text-[11px] text-muted/60">
        <Lock className="h-3 w-3" /> Secured by Supabase Auth
      </p>
    </div>
  );
}
