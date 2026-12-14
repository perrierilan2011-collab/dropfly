# DROPly Setup Guide

This guide takes you from a fresh checkout to a working local DROPly instance using a free Supabase project.

**Estimated time:** 15–20 minutes.
**Cost:** $0 (Supabase free tier, local Node).

---

## 1. Prerequisites

- **Node.js 20+** and npm (tested with Node 24 / npm 11).
- A **Chromium-based browser** (Chrome or Edge recommended) for the best experience with streaming to disk and persistent file handles. Firefox and Safari can receive files but buffer them in memory.
- A free **[Supabase](https://supabase.com)** account.
- No third-party auth provider is needed — DROPly uses Supabase email + password accounts.

## 2. Install dependencies

From the project root:

```bash
npm install
```

## 3. Create and migrate the Supabase project

1. In the Supabase dashboard, create a new project (any region close to you; save the database password).
2. Open **SQL Editor → New query**, paste the entire contents of
   [`supabase/migrations/20261214000000_init.sql`](../supabase/migrations/20261214000000_init.sql) and click **Run**.
   - Run it once on a fresh project. It creates the `profiles`, `shares`, `share_secrets`, `share_files`, `downloads` and `share_password_attempts` tables, triggers, RLS policies, and all RPCs, and enables the `pgcrypto` and `citext` extensions in the `extensions` schema.
   - **Already ran the init migration before the email-auth update?** Also run [`supabase/migrations/20261215000000_email_auth.sql`](../supabase/migrations/20261215000000_email_auth.sql). It removes the unused Discord column and updates the signup trigger. Running it on a fresh project is harmless.
   - Alternatively, with the Supabase CLI linked to your project: `supabase db push`.
3. Confirm under **Table Editor** that the six tables exist and under **Database → Functions** that functions such as `create_share`, `get_share_public`, `get_share_status`, `verify_share_password`, `update_share`, `set_share_password`, `add_share_files`, `delete_share_file`, `record_download`, `is_slug_available` and `touch_share_seen` are listed.
4. You do **not** need to create any Storage bucket. DROPly never stores files in Supabase.

Details about the schema and security: [SUPABASE.md](SUPABASE.md).

## 4. Configure email authentication

Follow [AUTH.md](AUTH.md). In short:

1. In Supabase **Authentication → Providers → Email**, keep Email enabled and allow new users.
2. For the fastest local start, turn **Confirm email** off. New accounts are signed in immediately and no SMTP is needed.
3. For production, you can keep confirmation on and configure custom SMTP under **Project Settings → Auth → SMTP Settings**.
4. In Supabase **Authentication → URL Configuration**, set the Site URL and add redirect URLs:
   - Local: `http://localhost:5173/auth/callback`
   - Production: `https://<your-domain>/auth/callback`

No OAuth client, client secret or Discord application is involved.

## 5. Configure environment files

You need two env files (both are gitignored).

### Frontend — `.env` in the repo root

```bash
cp .env.example .env
```

Fill in from Supabase **Project Settings → API**:

```env
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon publishable key>
VITE_SIGNALING_URL=ws://localhost:8787
```

Leave `VITE_TURN_*` blank unless you have a TURN server (see [DEPLOYMENT.md](DEPLOYMENT.md#optional-turn-server)).

### Signaling server — `server/.env`

```bash
cp server/.env.example server/.env
```

```env
PORT=8787
NODE_ENV=development
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_ANON_KEY=<anon publishable key>
ALLOWED_ORIGINS=http://localhost:5173,http://localhost:4173
```

Use the **same public anon key** in both files. Do not use the `service_role` key anywhere.

> The server also reads the root `.env` as a fallback after `server/.env`, so shared values work, but keeping `server/.env` explicit is recommended.

## 6. Run locally

```bash
npm run dev
```

This starts:

- **Vite** on `http://localhost:5173` (if port 5173 is busy, Vite picks the next available port — update `ALLOWED_ORIGINS` or rely on the dev convenience rule that accepts `http://localhost:<port>` / `http://127.0.0.1:<port>` when `NODE_ENV` is not `production`).
- **Signaling server** on `http://localhost:8787` (health check: `http://localhost:8787/health`).

Open `http://localhost:5173`. You should see the landing page. If env values are missing or still placeholders, a configuration screen lists exactly what to fix.

## 7. First end-to-end check

1. Click **Sign in**, then **Create account**, and register with an email and password. If email confirmation is enabled, click the link in your inbox; otherwise you land on `/app` immediately.
2. Click **New share**. Add one or more files (or a folder), optionally set a custom slug, password and expiry, then create the share.
3. The share appears in the dashboard. Once local files are verified and the signaling server confirms registration, its status becomes **Online**.
4. Open the share link (`/d/<slug>`) in a second browser profile or an incognito window (or another device on the same network/deployed URL). It should show **Host online** and the file list.
5. Click **Download**. With a Chromium browser you'll choose a destination folder (or file) and the files stream directly from the host tab to disk. On other browsers files are downloaded as Blobs.
6. Keep the share manageable: rename, change slug, add/remove files, set/remove password, change expiry, pause/resume, or delete.

## 8. Verify the important behaviors manually

Automated tests cover the transfer engine against a mock backend (see below). Because live auth and Postgres need your credentials, run this short checklist against your real Supabase project:

- [ ] **Email sign-up** completes (immediately or after clicking the confirmation link) and redirects to `/app`; a row appears in `profiles` with your display name.
- [ ] **Sign out / sign in** with the same email and password works.
- [ ] **Password recovery**: request a reset link, open it, choose a new password, and sign in with it.
- [ ] **Create share** with a file; dashboard shows **Online**; `shares`/`share_files` rows exist and `share_secrets` exists only when a password was set.
- [ ] **Recipient page** in another browser shows **Host online** and downloads the file with matching hash.
- [ ] **Download count** increments after a completed download (Dashboard/Shares).
- [ ] **Host offline**: close the host tab. Within a second or two the recipient page shows **Host offline** and the link still resolves. Reopen the dashboard, re-grant file access if prompted; the share becomes online again and downloads work.
- [ ] **Resume**: start a large-file download, close the host tab mid-transfer, reopen it. The recipient should wait for the host, then automatically resume from where it stopped (same attempt flow, no restart from zero) and finish with a matching hash.
- [ ] **Pause**: pause the share. Public page shows it is paused; attempting to download is rejected (`SHARE_INACTIVE`). Resume makes it hostable again.
- [ ] **Password**: protect the share. Public page asks for a password; wrong password shows an error; correct password unlocks and transfers. Attempts are rate-limited.
- [ ] **Expiry**: set an expiry in the past isn't allowed; create a share expiring in 1–2 minutes. After it passes, the public page shows the expired state (`/expired`-style UI) and transfers are rejected.
- [ ] **Delete**: deleting a share removes its metadata; the public link returns not-found; local IndexedDB data for it is removed.
- [ ] **Server restart**: restart the signaling server while a host is online. The host reconnects automatically and the share returns to online.
- [ ] **Settings**: connection status and storage diagnostics update; **Profile** name changes reflect on public pages.

## 9. Automated checks

```bash
npm run check              # typecheck + production build
npm run test:integration   # real headless-Chrome WebRTC tests against mock backend
```

`npm run test:integration` needs Google Chrome installed at the default Windows path (`C:\Program Files\Google\Chrome\Application\chrome.exe`) or `CHROME_PATH` pointing at Chrome/Chromium. It uses a mock Supabase server and temporary `.env.local`, so it never touches your real project. See the README "Testing" section for the covered scenarios.

## 10. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| "DROPly needs configuration" screen | Missing/placeholder `VITE_*` env values | Fill `.env`, restart `npm run dev` (Vite reads env at startup) |
| Signaling server exits with "Invalid environment configuration" | Missing `SUPABASE_URL` / `SUPABASE_ANON_KEY` / bad URL | Fill `server/.env`; the anon key must be ≥20 chars |
| WebSocket 403 in browser console | Page origin not allowed | Add the exact origin (no trailing slash) to `ALLOWED_ORIGINS` and restart the server |
| Clicking **Create account** does nothing or shows an error | Missing real `.env` values, Email sign-ups disabled, or an insecure non-localhost origin | Confirm `.env` exists and contains your real Supabase URL/anon key, restart `npm run dev`, use `http://localhost:5173` (not a LAN IP) or HTTPS, then recheck [AUTH.md](AUTH.md) |
| Sign-up works but no confirmation email arrives | Supabase built-in email is rate-limited or SMTP is not configured | Disable **Confirm email** for local development, or configure custom SMTP; check spam |
| Recovery/confirmation link fails | `/auth/callback` missing from Supabase redirect URLs, or the link expired | Add `<origin>/auth/callback` in Authentication → URL Configuration and request a new link |
| Host dashboard says "Host offline" / "Access needed" | Browser denied file handle permission after reload, files moved/deleted, or signaling disconnected | Click re-grant/relink on the share page; check `/app/settings` connection status; confirm `VITE_SIGNALING_URL` is reachable |
| Recipient always sees "Host offline" even though dashboard looks open | Host token rejected (expired session), paused/expired share, or server cannot reach Supabase | Check host requests in `/app/settings` and signaling logs; sign out and in again; ensure `SUPABASE_URL` is reachable from the server |
| Download fails with "Host offline" after starting | Host tab closed/slept or network changed | Keep the host tab open; when it reconnects the recipient resumes automatically |
| Two peers on restrictive networks can never connect | Symmetric NAT / firewall blocks direct UDP | Configure TURN (`VITE_TURN_*`) and rebuild/redeploy the frontend |
| Large files fail or browser tab crashes on recipient | Non-Chromium browser buffering whole file in memory | Use Chrome/Edge for recipients, or a TURN relay if connectivity is the issue |
| After browser restart, share needs permission again | Browsers require a user gesture to re-grant File System Access permission | Open the share page and click the re-grant/re-link button |
| Production: share goes offline after ~15 minutes of no traffic | Render free tier spins down idle services | Expected on free tier; first visitor wakes it (cold start), host reconnects automatically. See [DEPLOYMENT.md](DEPLOYMENT.md) |
