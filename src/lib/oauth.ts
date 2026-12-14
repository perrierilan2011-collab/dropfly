/**
 * OAuth navigation state.
 *
 * Supabase matches `redirectTo` against the project's Redirect URLs allow-list.
 * Instead of appending a `next` query parameter (which can make an otherwise
 * correct `/auth/callback` allow-list entry fail to match), DROPly remembers the
 * post-login destination in sessionStorage for the duration of the round trip.
 */
const OAUTH_NEXT_KEY = "droply:oauth-next";

function isSafeNext(value: string | null): value is string {
  return Boolean(value && value.startsWith("/") && !value.startsWith("//"));
}

export function rememberOAuthNext(next: string | null | undefined): void {
  try {
    if (isSafeNext(next ?? null)) {
      window.sessionStorage.setItem(OAUTH_NEXT_KEY, next!);
    } else {
      window.sessionStorage.removeItem(OAUTH_NEXT_KEY);
    }
  } catch {
    /* sessionStorage can be unavailable in strict privacy modes */
  }
}

/** Read and clear the pending destination. Defaults to the dashboard. */
export function consumeOAuthNext(): string | null {
  try {
    const value = window.sessionStorage.getItem(OAUTH_NEXT_KEY);
    window.sessionStorage.removeItem(OAUTH_NEXT_KEY);
    return isSafeNext(value) ? value : null;
  } catch {
    return null;
  }
}
