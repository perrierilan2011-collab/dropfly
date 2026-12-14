import type { PostgrestError, User } from "@supabase/supabase-js";
import { discordIdentity, getSupabase } from "./supabase";
import { cleanRelativePath, safeFileName } from "./utils";
import type {
  CreateShareFileInput,
  DownloadRow,
  ProfileRow,
  PublicShare,
  ShareFileRow,
  ShareRow,
  ShareWithFiles,
} from "./database.types";

export class ApiError extends Error {
  code?: string;
  status?: number;
  constructor(message: string, code?: string, status?: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

const MAX_SAFE_FILE_SIZE = 9_007_199_254_740_991;

function mapError(error: PostgrestError | Error | unknown): ApiError {
  if (error instanceof ApiError) return error;
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? String((error as { message?: unknown }).message ?? "")
      : String(error ?? "");
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : undefined;
  const lower = message.toLowerCase();

  if (lower.includes("failed to fetch") || lower.includes("networkerror")) {
    return new ApiError(
      "Network error — could not reach Supabase. Check your connection and configuration.",
      code,
    );
  }
  if (lower.includes("duplicate key") && lower.includes("slug")) {
    return new ApiError("That link is already taken. Choose another slug.", code);
  }
  if (lower.includes("duplicate key") && lower.includes("share_files")) {
    return new ApiError("One of these files was already added. Refresh and try again.", code);
  }
  if (lower.includes("jwt") && (lower.includes("expired") || lower.includes("invalid"))) {
    return new ApiError("Your session has expired. Please sign in again.", code);
  }
  if (lower.includes("too many password attempts")) {
    return new ApiError(
      "Too many password attempts. Please try again in a few minutes.",
      code,
    );
  }
  if (lower.includes("share not found")) {
    return new ApiError("Share not found.", code);
  }

  return new ApiError(message || "Something went wrong. Please try again.", code);
}

function fail(error: unknown): never {
  throw mapError(error);
}

/* ───────────────────────────── profiles ───────────────────────────── */

export async function fetchProfile(userId: string): Promise<ProfileRow | null> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();

  if (error) fail(error);
  return (data as ProfileRow | null) ?? null;
}

/**
 * Load the user's profile, self-healing from Discord metadata if the signup
 * trigger has not created it yet, and synchronize avatar/username with Discord.
 */
export async function ensureProfile(user: User): Promise<ProfileRow> {
  const supabase = getSupabase();
  const identity = discordIdentity(user);
  let profile = await fetchProfile(user.id);

  if (!profile) {
    const { data, error } = await supabase
      .from("profiles")
      .insert({
        id: user.id,
        discord_id: identity.discordId,
        username: identity.username,
        display_name: identity.displayName,
        avatar_url: identity.avatarUrl,
      })
      .select("*")
      .single();

    if (error) {
      // A concurrent insert may have won the race — try reading again.
      const retry = await fetchProfile(user.id);
      if (retry) return retry;
      fail(error);
    }
    return data as ProfileRow;
  }

  const updates: Record<string, unknown> = {};
  if (identity.avatarUrl && identity.avatarUrl !== profile.avatar_url) {
    updates.avatar_url = identity.avatarUrl;
  }
  if (identity.username && identity.username !== profile.username) {
    updates.username = identity.username;
  }
  if (!profile.discord_id && identity.discordId) {
    updates.discord_id = identity.discordId;
  }
  if (!profile.display_name && identity.displayName) {
    updates.display_name = identity.displayName;
  }

  if (Object.keys(updates).length === 0) return profile;

  const { data, error } = await supabase
    .from("profiles")
    .update(updates)
    .eq("id", user.id)
    .select("*")
    .single();

  if (error) {
    // Non-fatal: keep the existing profile if the sync fails.
    return profile;
  }
  profile = data as ProfileRow;
  return profile;
}

export async function updateProfile(
  userId: string,
  patch: {
    display_name?: string;
    show_display_name?: boolean;
    preferences?: Record<string, unknown>;
  },
): Promise<ProfileRow> {
  const supabase = getSupabase();
  const updates: Record<string, unknown> = {};

  if (patch.display_name !== undefined) {
    const name = patch.display_name.trim();
    if (name.length < 1 || name.length > 80) {
      throw new ApiError("Display name must be between 1 and 80 characters.");
    }
    updates.display_name = name;
  }
  if (patch.show_display_name !== undefined) {
    updates.show_display_name = Boolean(patch.show_display_name);
  }
  if (patch.preferences !== undefined) {
    updates.preferences = patch.preferences;
  }

  const { data, error } = await supabase
    .from("profiles")
    .update(updates)
    .eq("id", userId)
    .select("*")
    .single();

  if (error) fail(error);
  return data as ProfileRow;
}

/* ───────────────────────────── shares (owner) ───────────────────────────── */

function normalizeShare(row: Record<string, unknown>): ShareWithFiles {
  const files = Array.isArray(row.share_files)
    ? ([...(row.share_files as ShareFileRow[])].sort(
        (a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at),
      ) as ShareFileRow[])
    : [];
  return {
    ...(row as unknown as ShareRow),
    download_count: Number(row.download_count ?? 0),
    share_files: files,
  };
}

export async function fetchMyShares(): Promise<ShareWithFiles[]> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("shares")
    .select("*, share_files(*)")
    .order("created_at", { ascending: false });

  if (error) fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map(normalizeShare);
}

export async function fetchMyShare(shareId: string): Promise<ShareWithFiles | null> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("shares")
    .select("*, share_files(*)")
    .eq("id", shareId)
    .maybeSingle();

  if (error) fail(error);
  if (!data) return null;
  return normalizeShare(data as Record<string, unknown>);
}

function validateFilesPayload(files: CreateShareFileInput[]): CreateShareFileInput[] {
  if (!Array.isArray(files) || files.length === 0) {
    throw new ApiError("Add at least one file to create a share.");
  }
  if (files.length > 10_000) {
    throw new ApiError("A share can contain at most 10,000 files.");
  }

  const seen = new Set<string>();
  return files.map((file) => {
    if (!file.id || seen.has(file.id)) {
      throw new ApiError("Duplicate or invalid file identifier.");
    }
    seen.add(file.id);

    const name = safeFileName(file.name);
    if (!name || name.length > 255) {
      throw new ApiError("Invalid file name.");
    }

    const size = Number(file.size_bytes);
    if (!Number.isFinite(size) || size < 0 || size > MAX_SAFE_FILE_SIZE) {
      throw new ApiError(`Invalid size for "${name}".`);
    }

    return {
      id: file.id,
      name,
      relative_path: cleanRelativePath(file.relative_path),
      size_bytes: Math.trunc(size),
      mime_type: (file.mime_type || "application/octet-stream").slice(0, 255),
    };
  });
}

export interface CreateShareInput {
  name: string;
  slug: string;
  expiresAt: string | null;
  password: string | null;
  files: CreateShareFileInput[];
}

export async function createShare(input: CreateShareInput): Promise<{
  id: string;
  name: string;
  slug: string;
  expires_at: string | null;
  created_at: string;
}> {
  const supabase = getSupabase();
  const name = input.name.trim();
  if (name.length < 1 || name.length > 120) {
    throw new ApiError("Share name must be between 1 and 120 characters.");
  }
  const slug = input.slug.trim().toLowerCase();
  const files = validateFilesPayload(input.files);
  const password = input.password && input.password.length > 0 ? input.password : null;
  if (password && (password.length < 4 || password.length > 128)) {
    throw new ApiError("Password must be between 4 and 128 characters.");
  }
  if (input.expiresAt && new Date(input.expiresAt).getTime() <= Date.now()) {
    throw new ApiError("Expiration date must be in the future.");
  }

  const { data, error } = await supabase.rpc("create_share", {
    p_name: name,
    p_slug: slug,
    p_expires_at: input.expiresAt,
    p_password: password,
    p_files: files,
  });

  if (error) fail(error);
  return data as {
    id: string;
    name: string;
    slug: string;
    expires_at: string | null;
    created_at: string;
  };
}

export interface UpdateShareInput {
  shareId: string;
  name: string;
  slug: string;
  expiresAt: string | null;
  isActive: boolean;
}

export async function updateShare(input: UpdateShareInput): Promise<void> {
  const supabase = getSupabase();
  const name = input.name.trim();
  if (name.length < 1 || name.length > 120) {
    throw new ApiError("Share name must be between 1 and 120 characters.");
  }
  if (input.expiresAt && new Date(input.expiresAt).getTime() <= Date.now()) {
    throw new ApiError("Expiration date must be in the future.");
  }

  const { error } = await supabase.rpc("update_share", {
    p_share_id: input.shareId,
    p_name: name,
    p_slug: input.slug.trim().toLowerCase(),
    p_expires_at: input.expiresAt,
    p_is_active: input.isActive,
  });
  if (error) fail(error);
}

export async function setSharePassword(
  shareId: string,
  password: string | null,
): Promise<void> {
  const supabase = getSupabase();
  if (password !== null && password.length > 0 && (password.length < 4 || password.length > 128)) {
    throw new ApiError("Password must be between 4 and 128 characters.");
  }
  const { error } = await supabase.rpc("set_share_password", {
    p_share_id: shareId,
    p_password: password && password.length > 0 ? password : null,
  });
  if (error) fail(error);
}

export async function addShareFiles(
  shareId: string,
  files: CreateShareFileInput[],
): Promise<number> {
  const supabase = getSupabase();
  const payload = validateFilesPayload(files);
  const { data, error } = await supabase.rpc("add_share_files", {
    p_share_id: shareId,
    p_files: payload,
  });
  if (error) fail(error);
  return Number(data ?? payload.length);
}

export async function deleteShareFile(fileId: string): Promise<boolean> {
  const supabase = getSupabase();
  const { data, error } = await supabase.rpc("delete_share_file", {
    p_file_id: fileId,
  });
  if (error) fail(error);
  return Boolean(data);
}

export async function deleteShare(shareId: string): Promise<void> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("shares")
    .delete()
    .eq("id", shareId)
    .select("id");

  if (error) fail(error);
  if (!data || data.length === 0) {
    throw new ApiError("Share not found or already deleted.");
  }
}

export async function isSlugAvailable(
  slug: string,
  excludeShareId?: string,
): Promise<boolean> {
  const supabase = getSupabase();
  const { data, error } = await supabase.rpc("is_slug_available", {
    p_slug: slug,
    p_exclude_share_id: excludeShareId ?? null,
  });
  if (error) fail(error);
  return Boolean(data);
}

export async function fetchRecentDownloads(limit = 10): Promise<DownloadRow[]> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("downloads")
    .select("*, shares(name, slug)")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) fail(error);
  return ((data ?? []) as unknown as DownloadRow[]).map((row) => ({
    ...row,
    size_bytes: Number(row.size_bytes),
    shares: Array.isArray(row.shares) ? row.shares[0] ?? null : row.shares ?? null,
  }));
}

/* ───────────────────────────── public share ───────────────────────────── */

export async function getPublicShare(
  slug: string,
  password?: string | null,
): Promise<PublicShare | null> {
  const supabase = getSupabase();
  const { data, error } = await supabase.rpc("get_share_public", {
    p_slug: slug,
    p_password: password && password.length > 0 ? password : null,
  });
  if (error) fail(error);
  if (!data) return null;
  const share = data as PublicShare;
  return {
    ...share,
    download_count: Number(share.download_count ?? 0),
    file_count: Number(share.file_count ?? 0),
    total_size: Number(share.total_size ?? 0),
    files: (share.files ?? []).map((file) => ({
      ...file,
      size_bytes: Number(file.size_bytes),
    })),
  };
}

export async function recordDownload(input: {
  shareId: string;
  fileId: string;
  transferKey: string;
  bytes: number;
}): Promise<boolean> {
  const supabase = getSupabase();
  const { data, error } = await supabase.rpc("record_download", {
    p_share_id: input.shareId,
    p_file_id: input.fileId,
    p_transfer_key: input.transferKey,
    p_bytes: Math.trunc(input.bytes),
  });
  if (error) throw mapError(error);
  return Boolean(data);
}

/* ───────────────────────────── host presence ───────────────────────────── */

export async function touchShareSeen(shareIds: string[]): Promise<void> {
  if (shareIds.length === 0) return;
  const supabase = getSupabase();
  const { error } = await supabase.rpc("touch_share_seen", {
    p_share_ids: shareIds,
  });
  if (error) throw mapError(error);
}

/* ───────────────────────────── auth helpers ───────────────────────────── */

export async function signOutEverywhere(): Promise<void> {
  const supabase = getSupabase();
  const { error } = await supabase.auth.signOut({ scope: "global" });
  if (error) fail(error);
}
