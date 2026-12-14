import { createHash } from "node:crypto";
import { config } from "./config.js";

export class SupabaseError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = "SupabaseError";
    this.status = status;
  }
}

function baseHeaders(token?: string): Record<string, string> {
  return {
    apikey: config.supabaseAnonKey,
    Authorization: `Bearer ${token ?? config.supabaseAnonKey}`,
    "Content-Type": "application/json",
  };
}

async function safeFetch(
  url: string,
  init: RequestInit,
  timeoutMs = 8000,
): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Supabase request failed";
    throw new SupabaseError(`Supabase unreachable: ${message}`, 503);
  }
}

async function parseError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      message?: string;
      error_description?: string;
      msg?: string;
    };
    return body.message ?? body.error_description ?? body.msg ?? "Request failed";
  } catch {
    return `Request failed (${response.status})`;
  }
}

/** Call a Supabase Postgres RPC with the anon key (or a user's JWT). */
export async function rpc<T>(
  fn: string,
  body: Record<string, unknown>,
  token?: string,
): Promise<T> {
  const response = await safeFetch(
    `${config.supabaseUrl}/rest/v1/rpc/${encodeURIComponent(fn)}`,
    {
      method: "POST",
      headers: baseHeaders(token),
      body: JSON.stringify(body),
    },
  );

  if (!response.ok) {
    throw new SupabaseError(await parseError(response), response.status);
  }

  return (await response.json()) as T;
}

/* ───────────────────────────── auth verification ───────────────────────────── */

type CachedUser = { userId: string; expiresAt: number };
const userCache = new Map<string, CachedUser>();
const USER_CACHE_MS = 60_000;

function tokenKey(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Verify a Supabase access token by asking Supabase Auth who it belongs to.
 * Returns null for missing/expired/invalid tokens.
 */
export async function verifyAccessToken(token: string): Promise<string | null> {
  if (!token || token.length > 8192) return null;

  const key = tokenKey(token);
  const cached = userCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.userId;

  try {
    const response = await safeFetch(
      `${config.supabaseUrl}/auth/v1/user`,
      {
        method: "GET",
        headers: {
          apikey: config.supabaseAnonKey,
          Authorization: `Bearer ${token}`,
        },
      },
      6000,
    );

    if (!response.ok) {
      userCache.delete(key);
      return null;
    }

    const user = (await response.json()) as { id?: string };
    if (!user?.id) return null;

    if (userCache.size > 2000) userCache.clear();
    userCache.set(key, { userId: user.id, expiresAt: Date.now() + USER_CACHE_MS });
    return user.id;
  } catch {
    return null;
  }
}

/* ───────────────────────────── share status ───────────────────────────── */

export interface ShareStatus {
  exists: boolean;
  is_active?: boolean;
  expired?: boolean;
  requires_password?: boolean;
  file_ids?: string[];
  file_count?: number;
}

type CachedStatus = { status: ShareStatus; expiresAt: number };
const statusCache = new Map<string, CachedStatus>();

export async function getShareStatus(
  shareId: string,
  options: { fresh?: boolean } = {},
): Promise<ShareStatus> {
  const cached = statusCache.get(shareId);
  if (!options.fresh && cached && cached.expiresAt > Date.now()) {
    return cached.status;
  }

  const status = await rpc<ShareStatus>("get_share_status", {
    p_share_id: shareId,
  });

  if (statusCache.size > 5000) statusCache.clear();
  statusCache.set(shareId, {
    status,
    expiresAt: Date.now() + config.presenceCacheMs,
  });

  return status;
}

export async function verifySharePassword(
  shareId: string,
  password: string,
): Promise<boolean> {
  return rpc<boolean>("verify_share_password", {
    p_share_id: shareId,
    p_password: password,
  });
}

/* ───────────────────────────── share ownership ───────────────────────────── */

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

interface OwnedShareRow {
  id: string;
  is_active: boolean;
  expires_at: string | null;
}

/**
 * Verify that the authenticated user owns the requested shares.
 * Uses the user's own JWT so RLS enforces ownership server-side.
 * Returns a map of share id → row for shares that were found.
 */
export async function getOwnedShares(
  token: string,
  userId: string,
  shareIds: string[],
): Promise<Map<string, OwnedShareRow>> {
  const ids = Array.from(new Set(shareIds.filter(isUuid))).slice(0, 2000);
  if (ids.length === 0) return new Map();

  const map = new Map<string, OwnedShareRow>();

  // Keep each PostgREST URL small. A single request with thousands of UUIDs
  // can exceed reverse-proxy URL limits (typically 8–16 KB).
  const CHUNK = 100;
  for (let offset = 0; offset < ids.length; offset += CHUNK) {
    const chunk = ids.slice(offset, offset + CHUNK);
    const params = new URLSearchParams();
    params.set("select", "id,is_active,expires_at");
    params.set("id", `in.(${chunk.join(",")})`);
    params.set("owner_id", `eq.${userId}`);

    const response = await safeFetch(
      `${config.supabaseUrl}/rest/v1/shares?${params.toString()}`,
      {
        method: "GET",
        headers: {
          apikey: config.supabaseAnonKey,
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
      },
    );

    if (!response.ok) {
      throw new SupabaseError(await parseError(response), response.status);
    }

    const rows = (await response.json()) as OwnedShareRow[];
    for (const row of rows) map.set(row.id, row);
  }

  return map;
}
