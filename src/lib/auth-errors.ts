interface AuthLikeError {
  message?: string;
  code?: string;
  status?: number;
}

/**
 * Translate Supabase Auth errors into plain, actionable messages.
 */
export function authErrorMessage(error: unknown, fallback: string): string {
  const raw =
    typeof error === "object" && error !== null
      ? ((error as AuthLikeError).message ?? (error as AuthLikeError).code ?? "")
      : typeof error === "string"
        ? error
        : "";
  const message = raw.trim();
  const lower = message.toLowerCase();

  if (!message) return fallback;
  if (lower.includes("invalid login credentials") || lower.includes("invalid_credentials")) {
    return "Email or password is incorrect.";
  }
  if (lower.includes("email not confirmed") || lower.includes("email_not_confirmed")) {
    return "Confirm your email address first — check your inbox for the verification link.";
  }
  if (lower.includes("user already registered") || lower.includes("already been registered")) {
    return "An account with this email already exists. Sign in instead.";
  }
  if (lower.includes("password should be at least")) {
    return "Password is too short. Use at least 8 characters.";
  }
  if (lower.includes("unable to validate email") || lower.includes("invalid email")) {
    return "Enter a valid email address.";
  }
  if (lower.includes("signups not allowed") || lower.includes("signup is disabled")) {
    return "New sign-ups are disabled for this project. Enable Email sign-ups in Supabase Authentication settings.";
  }
  if (lower.includes("email address not authorized")) {
    return "This email address is not allowed to sign up.";
  }
  if (
    lower.includes("rate limit") ||
    lower.includes("too many") ||
    lower.includes("you can only request this after") ||
    lower.includes("over_email_send_rate_limit")
  ) {
    return "Too many attempts. Please wait a moment and try again.";
  }
  if (lower.includes("failed to fetch") || lower.includes("networkerror")) {
    return "Network error — could not reach Supabase. Check your connection and configuration.";
  }
  return message;
}

export function isEmailNotConfirmed(error: unknown): boolean {
  const message =
    typeof error === "object" && error !== null
      ? String((error as AuthLikeError).message ?? "")
      : "";
  return (
    message.toLowerCase().includes("email not confirmed") ||
    (typeof error === "object" &&
      error !== null &&
      (error as AuthLikeError).code === "email_not_confirmed")
  );
}
