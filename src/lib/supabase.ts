import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { env, isConfigured } from "./env";

/**
 * The Supabase anon key is intentionally public. Access control is enforced by
 * Row Level Security + SECURITY DEFINER RPCs in the database. The Discord
 * client secret and any service_role key must NEVER be shipped to the browser.
 */
export const supabase: SupabaseClient | null = isConfigured
  ? createClient(env.supabaseUrl, env.supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        // The callback page exchanges the PKCE code explicitly, which avoids
        // racing the client's automatic URL detection on cold loads.
        detectSessionInUrl: false,
        flowType: "pkce",
      },
      global: {
        headers: { "x-application-name": "droply" },
      },
    })
  : null;

export function getSupabase(): SupabaseClient {
  if (!supabase) {
    throw new Error(
      "Supabase is not configured. Copy .env.example to .env and add your project URL and anon key.",
    );
  }
  return supabase;
}

export async function getAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) return null;
  return data.session?.access_token ?? null;
}

/**
 * Token provider for the signaling server. Refreshes the Supabase session when
 * it is about to expire so host registrations never use a stale JWT.
 */
export async function getFreshAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) return null;
    const session = data.session;
    if (!session) return null;

    const expiresAt = (session.expires_at ?? 0) * 1000;
    if (expiresAt > 0 && expiresAt - Date.now() < 120_000) {
      const refreshed = await supabase.auth.refreshSession();
      if (!refreshed.error && refreshed.data.session) {
        return refreshed.data.session.access_token;
      }
    }
    return session.access_token;
  } catch {
    return null;
  }
}

export function discordIdentity(user: User): {
  username: string;
  displayName: string;
  avatarUrl: string | null;
  discordId: string | null;
} {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const pick = (...keys: string[]): string => {
    for (const key of keys) {
      const value = meta[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return "";
  };

  const username =
    pick("user_name", "preferred_username", "full_name", "name") ||
    user.email?.split("@")[0] ||
    "droply-user";
  const displayName = pick("full_name", "name") || username;
  const avatarUrl = pick("avatar_url", "picture") || null;
  const discordId = pick("provider_id", "sub") || null;

  return {
    username: username.slice(0, 64),
    displayName: displayName.slice(0, 80),
    avatarUrl: avatarUrl ? avatarUrl.slice(0, 2048) : null,
    discordId: discordId ? discordId.slice(0, 128) : null,
  };
}
