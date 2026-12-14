# Email & Password Authentication

DROPly uses **Supabase Auth email + password** accounts. There is no third-party
OAuth provider to create or configure. Senders sign up with an email address and
a password; recipients never need an account.

```
Browser ──signUp / signInWithPassword──▶ Supabase Auth
   │                                          │
   │◀──────── session (JWT) ──────────────────┘
   │
   └──▶ DROPly frontend + signaling server (verified with that JWT)
```

Passwords are hashed and managed by Supabase Auth. DROPly never sees or stores
them. The browser only holds the public anon key; database access is enforced by
RLS and `SECURITY DEFINER` RPCs.

---

## 1. Enable the Email provider

In the Supabase dashboard:

1. Open **Authentication → Providers**.
2. Make sure **Email** is enabled. It is enabled by default on new projects.
3. Leave **Allow new users to sign up** enabled.

No Client ID or secret is required.

## 2. Choose how confirmation works

Supabase has two modes. Either works with DROPly.

### A. Fast local development — disable confirmation

**Authentication → Providers → Email → Confirm email: off**

New accounts are signed in immediately after sign-up. No email is sent, so you
do not need SMTP for local testing. This is the quickest way to get started.

### B. Production — require email confirmation

Leave **Confirm email** enabled. After sign-up, DROPly shows a "Check your inbox"
screen and the user clicks the verification link before signing in.

Supabase's built-in email delivery is rate-limited and intended for testing. For
a real deployment, configure a custom SMTP provider under
**Project Settings → Auth → SMTP Settings** (many providers have a free tier),
or disable email confirmation as in option A if you accept unverified addresses.

Password recovery also needs working email delivery. If confirmation is disabled
but recovery should work, configure SMTP as well.

## 3. Configure redirect URLs

In **Authentication → URL Configuration**:

- **Site URL**: `http://localhost:5173` for local development, or your production
  URL (for example `https://dropfly.example.com`).
- **Redirect URLs**: add each origin plus `/auth/callback`:
  - `http://localhost:5173/auth/callback`
  - `https://dropfly.example.com/auth/callback`

DROPly sends exactly `<origin>/auth/callback` as the redirect target to keep
matching exact allow-list entries. The post-login destination is stored in
`sessionStorage` for the duration of the round trip instead of being appended as
a query parameter.

If a confirmation or recovery result lands on `/` or `/login` anyway (for
example because the allow-list rejected the callback), DROPly forwards the
`code`/`error` to `/auth/callback` so the flow still completes.

## 4. Apply the database update (existing projects)

The original migration used to include a Discord identifier. If you already ran
`20261214000000_init.sql`, also run:

[`supabase/migrations/20261215000000_email_auth.sql`](../supabase/migrations/20261215000000_email_auth.sql)

It removes the unused `discord_id` column and updates the signup trigger to build
profiles from email/display-name metadata. Fresh projects can run the init
migration only; the update is idempotent, so running both is always safe.

## 5. How the flows work

### Create account

`supabase.auth.signUp({ email, password, options: { data, emailRedirectTo } })`

- The display name is stored in user metadata and used by the `handle_new_user`
  trigger to create the profile row.
- If confirmation is disabled, a session is returned immediately and the user
  lands on the dashboard.
- If confirmation is enabled, DROPly shows the "Check your inbox" state and
  offers a resend button.

### Sign in

`supabase.auth.signInWithPassword({ email, password })`

Wrong credentials produce "Email or password is incorrect." Unconfirmed accounts
are told to check their inbox. Rate limits produce a "wait a moment" message.

### Forgot password

1. On `/login`, click **Forgot password?** and enter the account email.
2. Supabase sends a recovery link that returns through `/auth/callback`.
3. DROPly exchanges the one-time code and redirects to `/reset-password`.
4. The user chooses a new password; `supabase.auth.updateUser({ password })`
   saves it and the app opens the dashboard.

Recovery links expire quickly and can only be used once.

## 6. Verify it works

1. `npm run dev`, open `http://localhost:5173/login`.
2. Create an account. If confirmation is disabled you should land on `/app`
   immediately; otherwise check your inbox.
3. Confirm the `profiles` table in Supabase has a row with your email-derived
   username and display name.
4. Sign out, sign in again, and test **Forgot password?**.
5. Check that `/auth/callback` is listed in Supabase redirect URLs.

## 7. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| "New sign-ups are disabled for this project" | Sign-ups turned off in Supabase | Enable **Allow new users to sign up** under Authentication → Providers → Email |
| Sign-up succeeds but no email arrives | Built-in Supabase email is rate-limited, or SMTP is not configured | Wait for the rate limit, check spam, or configure custom SMTP; for local testing disable **Confirm email** |
| "Email not confirmed" when signing in | Confirmation is required and the link was not clicked | Open the verification email or resend it from the login screen |
| Recovery link says it is expired | One-time link already used or too old | Request a new link from **Forgot password?** |
| Callback page says the link returned no code | Callback URL not allow-listed, or the link was already used | Add `<origin>/auth/callback` under Authentication → URL Configuration, then request a new link |
| Sign-in works locally but not in production | Site URL / redirect URLs still point to localhost | Update both values to the production origin and redeploy |
| "Too many attempts" | Supabase Auth rate limit | Wait a minute and retry; adjust Auth rate limits in Supabase if needed |

## Security notes

- Passwords are hashed by Supabase Auth (bcrypt). DROPly never receives them
  after the auth request.
- Never put a Supabase `service_role` key in `.env` or `server/.env`.
- The anon/publishable key is public by design; RLS and RPC checks protect data.
- DROPly stores only account/profile metadata and share metadata — never file
  bytes.
