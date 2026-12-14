# Discord OAuth2 Setup

DROPly uses **Supabase Auth** as the OAuth broker for Discord. The browser starts a PKCE flow with Supabase, Supabase redirects to Discord, Discord redirects back to Supabase's callback, and Supabase redirects to DROPly's `/auth/callback` page where the one-time code is exchanged for a session.

Secrets involved:

| Secret | Where it lives | Never goes in |
| --- | --- | --- |
| Discord Client ID | Discord portal + Supabase provider settings | — (not secret, but not needed by the app) |
| Discord Client Secret | Discord portal + **Supabase provider settings only** | `.env`, `server/.env`, source code, browser |
| Supabase anon key | `.env` and `server/.env` | — (public by design; protected by RLS) |
| Supabase `service_role` key | Nowhere in DROPly | Any env file or client |

---

## 1. Create the Discord application

1. Go to the [Discord Developer Portal](https://discord.com/developers/applications) and click **New Application**. Name it e.g. `DROPly`.
2. In the left sidebar open **OAuth2**.
3. Copy the **Client ID** and click **Reset Secret** (or **Copy**) to get the **Client Secret**.
4. Under **Redirects**, click **Add Redirect** and add Supabase's callback URL:

   ```
   https://<your-project-ref>.supabase.co/auth/v1/callback
   ```

   Replace `<your-project-ref>` with your Supabase project reference (visible in the Supabase dashboard URL and under **Project Settings → General**). It is **not** your DROPly app URL and **not** `/auth/callback`.
5. Click **Save Changes**.
6. No bot, no privileged intents, and no additional scopes configuration are required. DROPly requests the standard `identify email` scopes.

> You do **not** need to add `http://localhost:5173/auth/callback` to Discord. Discord only ever redirects to Supabase's callback; Supabase then redirects to the URL allow-listed in Supabase (step 2).

## 2. Enable Discord in Supabase

1. Open your Supabase project → **Authentication → Sign In / Providers** (name varies slightly by dashboard version: also labelled **Providers**).
2. Find **Discord** and enable it.
3. Paste the **Discord Client ID** and **Discord Client Secret**.
4. Copy the **Callback URL (for OAuth)** shown on that panel — it should be
   `https://<your-project-ref>.supabase.co/auth/v1/callback` — and confirm it matches what you added in Discord.
5. Save.

## 3. Allow-list redirect URLs in Supabase

Go to **Authentication → URL Configuration**:

- **Site URL**: your primary app URL, e.g. `http://localhost:5173` for local development or `https://your-domain.com` in production.
- **Redirect URLs**: add every URL DROPly may redirect back to, including the `/auth/callback` path:

  ```
  http://localhost:5173/auth/callback
  http://localhost:4173/auth/callback
  https://your-domain.com/auth/callback
  ```

  Add your Netlify preview/branch URLs too if you use them. Wildcards are supported by Supabase (e.g. `https://*.netlify.app/auth/callback`), but prefer explicit URLs for production.

The app constructs `redirectTo` as exactly:

```
<current origin>/auth/callback
```

The post-login destination (for example `/app/shares/new`) is stored in `sessionStorage` for the duration of the OAuth round trip instead of being appended as a query parameter. This keeps the callback URL matching the exact allow-list entry and avoids failures caused by query-string matching.

If `redirectTo` is not allow-listed, Supabase falls back to the Site URL. DROPly handles that case too: if a `?code=` or `?error=` result lands on `/` or `/login`, it forwards it to `/auth/callback` instead of leaving the user silently signed out.

## 4. How the callback works in DROPly

- `src/lib/supabase.ts` creates the Supabase client with `flowType: "pkce"` and `detectSessionInUrl: false`.
- `signInWithDiscord(next)` (`src/context/AuthContext.tsx`) calls `supabase.auth.signInWithOAuth({ provider: "discord", options: { redirectTo, scopes: "identify email" } })`. The PKCE code verifier is stored in browser storage by the Supabase client.
- After Discord consent, Supabase redirects to `/auth/callback?code=...` (plus `?next=` if provided).
- `src/pages/AuthCallback.tsx` explicitly calls `supabase.auth.exchangeCodeForSession(code)` once (guarding against React StrictMode double effects), then navigates to `next` (only same-origin absolute paths are accepted) or `/app`.
- The `next` parameter is validated to start with `/` and not `//` on both the login and callback pages to prevent open redirects.
- On first sign-in, the Postgres trigger `handle_new_user` inserts a row into `public.profiles` using the Discord metadata (`user_name`, `full_name`, `avatar_url`, provider id).
- If anything fails, the callback page shows the error and a "Try signing in again" link; OAuth errors passed in the query string or hash are surfaced on `/auth/error` and the login page.

## 5. Test sign-in

1. Ensure your `.env`, `server/.env`, migration, Discord provider and redirect URLs are all set (see [SETUP.md](SETUP.md)).
2. Start the app with `npm run dev` and open `http://localhost:5173/login`.
3. Click **Continue with Discord**, approve the consent screen.
4. You should briefly see "Signing you in", then land on `/app`.
5. Check Supabase **Table Editor → profiles**: a row for your user with your Discord username/avatar should exist.

## 6. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Discord shows "Invalid OAuth2 redirect_uri" | Supabase callback URL missing/mistyped in Discord **OAuth2 → Redirects** | Add `https://<project-ref>.supabase.co/auth/v1/callback` exactly and save |
| Clicking **Continue with Discord** does nothing, or the page goes blank | Usually configuration: `.env` still has placeholders, Discord provider is disabled, the Discord OAuth2 redirect is wrong, or the app is opened over an insecure LAN IP | Check the browser console/network tab. Confirm real Supabase URL + anon key in `.env`, re-run `npm run dev`, use `http://localhost:5173` or HTTPS, and recheck steps 1–3 above |
| Callback page: "Discord did not return an authorization code" | `redirectTo` not allow-listed in Supabase, or provider disabled | Add `<origin>/auth/callback` to Supabase Redirect URLs; confirm Discord provider is enabled. DROPly now also forwards a code that lands on `/` or `/login` |
| Callback page: "invalid flow state" / "code verifier" error | The PKCE verifier was lost (different browser/profile, cleared storage, or two tabs racing) | Start sign-in again from `/login` in the same browser window; don't reuse an old callback URL |
| Callback page: `exchangeCodeForSession` error about redirect URL | Site URL / Redirect URL mismatch between Discord, Supabase and the browser origin | Ensure you opened `http://localhost:5173` (not `127.0.0.1`) if that is what is allow-listed, or allow-list both origins |
| `/auth/error` after Discord returns `access_denied` | User cancelled the consent screen | Click "Try signing in again" |
| Signed in but `/app` shows profile loading error | Migration not run (missing `profiles` table/trigger) | Run the migration SQL in [SUPABASE.md](SUPABASE.md) |
| Session disappears after ~1 hour | Access token expired and refresh failed | Check that the Supabase URL/anon key are correct and the project is not paused; sign in again |

## 7. Security notes

- DROPly uses PKCE, so no client secret is ever needed in the browser.
- The one-time `code` is exchanged and then removed from history with `navigate(..., { replace: true })`.
- RLS only allows users to read/update their own profile and their own shares. The signaling server verifies host JWTs with Supabase Auth (`/auth/v1/user`) and checks share ownership with the caller's own token, so ownership checks are enforced by the database.
- Signing out uses `signOut({ scope: "local" })` for the normal sign-out button; "sign out everywhere" uses the global scope.
