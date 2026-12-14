/**
 * Post-verification navigation state.
 *
 * Email confirmation and password-recovery links round-trip through Supabase
 * and land on `/auth/callback`. The destination (for example `/app/shares/new`
 * or `/reset-password`) is remembered in sessionStorage instead of being
 * appended as a query parameter, keeping the callback URL matching the
 * project's exact redirect allow-list entry.
 */
const AUTH_NEXT_KEY = "droply:auth-next";

function isSafeNext(value: string | null): value is string {
  return Boolean(value && value.startsWith("/") && !value.startsWith("//"));
}

export function rememberAuthNext(next: string | null | undefined): void {
  try {
    if (isSafeNext(next ?? null)) {
      window.sessionStorage.setItem(AUTH_NEXT_KEY, next!);
    } else {
      window.sessionStorage.removeItem(AUTH_NEXT_KEY);
    }
  } catch {
    /* sessionStorage can be unavailable in strict privacy modes */
  }
}

/** Read and clear the pending destination. */
export function consumeAuthNext(): string | null {
  try {
    const value = window.sessionStorage.getItem(AUTH_NEXT_KEY);
    window.sessionStorage.removeItem(AUTH_NEXT_KEY);
    return isSafeNext(value) ? value : null;
  } catch {
    return null;
  }
}
