# Supabase Setup and Schema

DROPly uses Supabase for **Auth** and **Postgres metadata only**. File contents are never uploaded, stored, or proxied by Supabase. There is no Storage bucket, no Edge Function requirement, and no Realtime subscription requirement.

- Auth: email + password via Supabase Auth (PKCE for confirmation/recovery links). See [AUTH.md](AUTH.md).
- Database: schema, RLS and RPCs in [supabase/migrations/20261214000000_init.sql](../supabase/migrations/20261214000000_init.sql), with the email-auth profile update in [20261215000000_email_auth.sql](../supabase/migrations/20261215000000_email_auth.sql).
- Access keys: the frontend and signaling server use the **anon/publishable** key. DROPly never needs `service_role`.

---

## 1. Create the project

1. Create a project at [supabase.com](https://supabase.com).
2. Keep the database password somewhere safe (only needed for direct psql access; DROPly does not use it).
3. From **Project Settings → API**, note:
   - **Project URL** → `VITE_SUPABASE_URL` and `SUPABASE_URL`
   - **anon / publishable key** → `VITE_SUPABASE_ANON_KEY` and `SUPABASE_ANON_KEY`

Run the migration SQL once in the **SQL Editor** (or `supabase db push` with the Supabase CLI). The script creates the extensions, tables, triggers, RLS policies, and RPCs. If your project already ran the original init migration, also apply `20261215000000_email_auth.sql`, which removes the unused Discord column and updates the signup trigger.

Sanity check after running it:

```sql
select table_name from information_schema.tables
where table_schema = 'public' order by 1;
-- downloads, profiles, share_files, share_password_attempts, share_secrets, shares

select proname from pg_proc
join pg_namespace n on n.oid = pronamespace
where n.nspname = 'public' order by 1;
```

## 2. Schema overview

### `profiles`

One row per `auth.users` user, created automatically by the `handle_new_user` trigger after email sign-up.

| Column | Notes |
| --- | --- |
| `id` | PK, FK to `auth.users(id)` on delete cascade |
| `username` | 1–64 chars, derived from the email local part (or display name) |
| `display_name` | Optional, 1–80 chars |
| `avatar_url` | Optional, ≤2048 chars (set from metadata when available) |
| `show_display_name` | When false, public pages show "Private sender" and hide the avatar |
| `preferences` | JSON object (reserved for UI preferences) |
| timestamps | `created_at`, `updated_at` (trigger-maintained) |

RLS: owners can select/insert/update only their own row. No client delete policy.

### `shares`

Share metadata. The public URL is `/d/<slug>`.

| Column | Notes |
| --- | --- |
| `id` | UUID PK |
| `owner_id` | FK to `profiles(id)`, cascade delete |
| `name` | 1–120 chars |
| `slug` | Case-insensitive (`citext`), unique, 1–60 chars, lowercase letters/numbers/dashes, must start/end alphanumeric |
| `is_active` | `false` = paused; the signaling server refuses to host or transfer paused shares |
| `has_password` | Denormalized flag kept in sync with `share_secrets` |
| `expires_at` | Optional; expired shares cannot be hosted or downloaded |
| `download_count` | Incremented by trigger when a `downloads` row is inserted |
| `last_online_at` | Best-effort timestamp updated by `touch_share_seen`; presence itself is authoritative from the signaling server |
| timestamps | `created_at`, `updated_at` |

RLS: owners can select/insert/update/delete only their own shares.

### `share_secrets`

Stores bcrypt password hashes (`extensions.crypt(..., extensions.gen_salt('bf', 10))`), or a row with `password_hash = null` when no password is set.

- No RLS policies, and `all` privileges are revoked from `anon`/`authenticated`. Only `SECURITY DEFINER` RPCs can read or write it.
- Password hashes never leave the database.

### `share_files`

File **metadata only**: browser-generated file UUID, `share_id`, `name` (1–255, no slashes/control chars), optional `relative_path` (folder structure, no `..`, ≤2048), `size_bytes` (0 to JS safe integer), `mime_type`, `position`.

RLS: owners can select/insert/update/delete files belonging to their own shares.

### `downloads`

One row per completed file per transfer attempt key:

- `share_id`, `file_id` (nullable if the file metadata is deleted), `file_name` snapshot, `size_bytes`, `transfer_key` (UUID generated per receiver attempt), `completed`, `created_at`.
- Unique `(share_id, file_id, transfer_key)` makes accounting idempotent: a retried completion call does not double count.
- Trigger `bump_share_download_count` increments `shares.download_count` on insert when `completed`.
- RLS: owners can read downloads for their own shares. Inserts happen only via `record_download`.

### `share_password_attempts`

Per-share attempt log used to rate-limit password checks. No client access. Rows older than the window are ignored for throttling, and successful verification clears the share's rows.

## 3. RPCs

All `are SECURITY DEFINER` unless noted, with a pinned `search_path`, and `EXECUTE` granted explicitly. Function-level privileges are revoked from `PUBLIC` first.

| Function | Callable by | Purpose |
| --- | --- | --- |
| `is_slug_available(p_slug text, p_exclude_share_id uuid default null) → boolean` | anon, authenticated | Availability check, used by Create/Manage share |
| `create_share(p_name, p_slug, p_expires_at, p_password, p_files jsonb) → jsonb` | authenticated | Atomically creates the share, optional bcrypt secret, and file metadata; validates name/slug/expiry/password/file count and returns share info |
| `update_share(p_share_id, p_name, p_slug, p_expires_at, p_is_active) → jsonb` | authenticated | Rename, re-slug, change/clear expiry, pause/resume; verifies ownership |
| `set_share_password(p_share_id, p_password) → boolean` | authenticated | Set, replace, or remove (`null`/empty) the password; verifies ownership |
| `add_share_files(p_share_id, p_files jsonb) → jsonb` | authenticated | Adds metadata; rejects total > 10,000 files |
| `delete_share_file(p_file_id) → boolean` | authenticated | Removes a file from an owned share |
| `get_share_public(p_slug, p_password default null) → jsonb` | anon, authenticated | Public page data: share info, owner display info, file list when unlocked; enforces password with throttling. Shows lock state but no file list when locked |
| `get_share_status(p_share_id) → jsonb` | anon, authenticated | Signaling-server view: exists, `is_active`, `expired`, `requires_password`, file IDs/count |
| `verify_share_password(p_share_id, p_password) → boolean` | anon, authenticated | Server-side transfer password verification with throttling |
| `record_download(p_share_id, p_file_id, p_transfer_key, p_bytes) → boolean` | anon, authenticated | Idempotent completed-download accounting; validates file belongs to share and byte count ≤ metadata size |
| `touch_share_seen(p_share_ids uuid[]) → void` | authenticated | Updates `last_online_at` for the caller's shares (SECURITY INVOKER, RLS applies) |

Internal helpers (`assert_password_rate`, `log_password_failure`, `validate_share_files`) are not executable by clients.

### Validation limits

- Share name: 1–120 characters.
- Slug: UI requires 2–60 characters; SQL pattern is 1–60 lowercase `[a-z0-9-]`, starting/ending alphanumeric. Auto-generated slugs use a readable base plus a 10-character cryptographic suffix.
- Password: 4–128 characters when set; hashed with bcrypt (cost 10) via pgcrypto.
- Expiry: must be in the future when set; may be cleared by updating with `null` (the UI exposes "no expiry"/presets).
- Files: up to 10,000 per share. File size: 0 to `Number.MAX_SAFE_INTEGER` bytes (metadata validation; there is no artificial size cap).
- Download bytes: must be between 0 and the stored file size.

## 4. Security model

- **RLS everywhere it matters.** Owner tables (`profiles`, `shares`, `share_files`, `downloads`) only allow the authenticated owner to read/modify their data. `share_secrets` and `share_password_attempts` are fully closed to clients.
- **No service role in app code.** All privileged logic is implemented as `SECURITY DEFINER` functions that check `auth.uid()` and ownership inside the function, and pin `search_path`.
- **Public access is narrow.** Anonymous users can only call `get_share_public`, `get_share_status`, `verify_share_password`, `record_download` and `is_slug_available` (availability is intentionally public). They cannot select from `shares`/`share_files` directly. Public responses never include file contents, only names, sizes and MIME types after the password gate.
- **Password hardening.** Hashes are bcrypt with per-password salt. Attempts are throttled per share in SQL (30 attempts per 10-minute window) and by the signaling server per IP+share (`PASSWORD_ATTEMPTS_PER_10_MIN`, default 10). A valid password clears the SQL attempt count.
- **File bytes never reach the database.** There is no Storage bucket or object storage integration. The signaling server forwards only SDP/ICE, transfer requests, presence and control messages.
- **Download accounting is best-effort and anonymous.** Recipients report completion through `record_download`. It is idempotent per transfer key but, like any client-reported metric, cannot be made fully tamper-proof without authenticated recipients (which DROPly deliberately does not require).

## 5. Operational notes

- **Free-tier pause:** Supabase pauses inactive free projects after a period of inactivity. If the app fails to load auth/database data after a long idle period, open the Supabase dashboard and restore the project.
- **Backups:** free-tier projects have limited backup retention. For production use, schedule your own logical backups (`pg_dump`) if download history matters.
- **Migrations:** keep the timestamped files under `supabase/migrations/` as the source of truth. If you change the schema, add a new timestamped migration rather than editing one that has already been applied.
- **Resetting locally:** for a throwaway project, dropping and recreating the six public tables (or recreating the project) and re-running the migration is safe; no file contents are lost because none are stored.
- **Data retention:** download records and password attempt rows can grow over time. Optional cleanup (run periodically if desired):

  ```sql
  delete from public.share_password_attempts
  where attempted_at < now() - interval '1 day';

  -- Keep download history according to your own retention policy, e.g.:
  -- delete from public.downloads where created_at < now() - interval '180 days';
  ```

- **Auth:** email/password is handled entirely by Supabase Auth. Keep email confirmation/SMTP and redirect URLs configured as described in [AUTH.md](AUTH.md). No OAuth client secret is involved.

## 6. Verifying RLS quickly

With the anon key and no user session, this should return no rows (permission denied or empty), not share data:

```sql
-- Run in the SQL editor as the anon role is not directly possible;
-- use the REST API with the anon key instead:
-- GET https://<project>.supabase.co/rest/v1/shares?select=*
```

`shares` should return `[]`/permission denied for anon. The public page must use the `get_share_public` RPC instead. With an authenticated user, the same query returns only that user's shares.
