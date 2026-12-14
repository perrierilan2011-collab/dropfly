# Deployment

DROPly deploys as two independent pieces plus Supabase:

1. **Frontend** — static Vite build on Netlify (or any static host).
2. **Signaling server** — a small long-running Node service with WebSocket support on Render (or any Node host), defined in [`render.yaml`](../render.yaml).
3. **Supabase** — hosted Auth + Postgres; no file storage.

Everything can run on free tiers. There are no paid APIs, paid storage, AI services, or payment integrations.

---

## 0. Before deploying

Complete [SETUP.md](SETUP.md) locally, including the database migration and email auth configuration. You should have:

- Supabase project URL + anon key.
- Supabase email auth configured and `<production-origin>/auth/callback` allow-listed.
- A local build that passes `npm run check`.

Deploy in this order: **Supabase → signaling server → frontend**. The frontend build needs the final signaling URL.

---

## 1. Deploy the signaling server (Render)

### Option A — Blueprint (recommended)

1. Push this repository to GitHub/GitLab.
2. In [Render](https://render.com), choose **New → Blueprint**, select the repository, and apply the `render.yaml` at the repo root.
3. Render creates a **free** Node web service named `droply-signaling`.
4. Set the secret environment variables when prompted (or in **Service → Environment**):
   - `SUPABASE_URL` — `https://<project-ref>.supabase.co`
   - `SUPABASE_ANON_KEY` — the public anon key
   - `ALLOWED_ORIGINS` — the exact frontend origin(s), comma-separated, no trailing slash. Example:
     `https://droply.netlify.app,https://droply.example.com`
5. Deploy. Confirm `https://<service>.onrender.com/health` returns JSON like:

   ```json
   {"ok":true,"service":"droply-signal","protocol":2,...}
   ```

6. Copy the public URL. Use the **WebSocket** form in the frontend env:
   `VITE_SIGNALING_URL=wss://<service>.onrender.com`

### Option B — Manual Render web service

- Environment: Node
- Build command: `npm ci`
- Start command: `npm run start:server`
- Health check path: `/health`
- Instance type: Free
- Env vars as above plus `NODE_ENV=production`, and optionally `PORT` (Render sets `PORT` automatically — don't hardcode it), `MAX_TRANSFERS_PER_HOST`, `PASSWORD_ATTEMPTS_PER_10_MIN`, `PRESENCE_CACHE_MS`.

### Runtime dependency note

The server runs TypeScript directly through `tsx`, which is declared as a **runtime dependency** in `package.json`. A normal `npm ci` (including with `NODE_ENV=production`) installs it. If you prefer to compile the server to plain JavaScript before deploying, change the start command accordingly.

### Free-tier behavior (important)

Render free web services **spin down after ~15 minutes without traffic** and cold-start in roughly 30–60 seconds. Consequences:

- While spun down, there is no signaling server and no presence. Hosts automatically reconnect when it wakes; recipients may briefly see "Host offline" or "Reconnecting".
- The first request after idle can take a while. DROPly keeps the host tab retrying and resumes transfers once signaling is restored.
- This is a hosting limitation, not a DROPly bug. Paid instances or a small always-on host remove the cold start.

### Single instance only

Presence, host registrations and transfer routing live **in memory** in one process. Do **not** scale the signaling service to multiple instances or run multiple replicas behind a load balancer without adding shared state (e.g. Redis pub/sub and a shared presence store). If you need high availability, that is the extension point.

### Other Node hosts

Any host that supports WebSockets and a long-running process works: Railway, Fly.io, Koyeb, a VPS, etc. Requirements:

- Run `npm ci && npm run start:server` (or compile the server yourself).
- Set `PORT` if the platform provides one (DROPly reads it).
- Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `ALLOWED_ORIGINS`, `NODE_ENV=production`.
- Terminate TLS at the platform and expose it via `wss://`.
- One instance only (see above).

---

## 2. Deploy the frontend (Netlify)

The included [`netlify.toml`](../netlify.toml) configures:

- Build: `npm run build:web`
- Publish directory: `dist`
- SPA fallback redirect to `/index.html`
- Security headers (frame deny, nosniff, referrer policy, permissions policy, CSP)
- Node 22

Steps:

1. In Netlify, **Add new site → Import an existing project** and pick the repository.
2. Accept the detected settings (or verify build `npm run build:web`, publish `dist`).
3. Add build-time environment variables under **Site configuration → Environment variables**:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_SIGNALING_URL=wss://<service>.onrender.com`
   - Optional: `VITE_TURN_URL`, `VITE_TURN_USERNAME`, `VITE_TURN_CREDENTIAL`, `VITE_PUBLIC_APP_URL`
4. Deploy.
5. In **Supabase → Authentication → URL Configuration**, add `https://<netlify-site>/auth/callback` to **Redirect URLs** and set the Site URL to the production site (keep localhost entries for development).
6. In the Render service, add the production origin to `ALLOWED_ORIGINS` and redeploy/restart if it wasn't already set.
7. Open the deployed site, sign up / sign in with email and password, and create/download a test share.

> Vite environment variables are baked in at **build time**. Changing them in Netlify requires a new deploy.

### Other static hosts

Works on Vercel, Cloudflare Pages, GitHub Pages (with SPA fallback), S3+CloudFront, etc. Requirements: SPA fallback to `index.html`, build `npm run build:web`, output `dist`, HTTPS (required for File System Access API and WebRTC permissions in production), and the same environment variables.

### CSP notes

The CSP in `netlify.toml` allows `connect-src` to `https://*.supabase.co`, `wss://*.supabase.co`, and generic `ws:`/`wss:` origins. Tighten it for production by replacing the generic schemes with your exact signaling host, for example:

```
connect-src 'self' https://<project-ref>.supabase.co wss://<service>.onrender.com;
```

Also update `img-src` if you change the Supabase project domain.

---

## 3. Optional: TURN server

STUN (Google's public STUN servers) is configured by default and is enough for most home/mobile networks. TURN is a relay fallback for restrictive NATs and firewalls; the traffic is still encrypted WebRTC (DTLS-SRTP) and is not stored.

Configure via frontend env (these values are public to users by necessity):

```env
VITE_TURN_URL=turn:turn.example.com:3478
VITE_TURN_USERNAME=droply
VITE_TURN_CREDENTIAL=...
```

Options:

- **Self-host coturn** on a small VPS with `use-auth-secret` and time-limited credentials (preferred; avoids static public credentials).
- **Managed free/low-cost TURN** from providers that support WebRTC (Metered/Twilio have free allowances; availability and terms change).
- `VITE_TURN_URL` may contain multiple URLs separated by commas (passed through to `RTCPeerConnection` as `urls`).

Rebuild/redeploy the frontend after changing TURN settings. If peers still fail, open `chrome://webrtc-internals` on both sides to inspect ICE candidate pairs (host/srflx/relay).

---

## 4. Custom domain

1. Add the domain in Netlify and configure DNS.
2. Set `VITE_PUBLIC_APP_URL=https://your-domain.com` so copied links use it.
3. Add `https://your-domain.com/auth/callback` to Supabase Redirect URLs and update the Site URL.
4. Add `https://your-domain.com` to `ALLOWED_ORIGINS` on the signaling service.
5. Optionally put the signaling server behind a custom subdomain (Render supports custom domains) and update `VITE_SIGNALING_URL` to `wss://signal.your-domain.com`.

---

## 5. Post-deployment checklist

- [ ] `/health` on the signaling service returns `ok: true` and protocol `2`.
- [ ] Frontend loads; no setup screen; browser console has no CSP violations or WebSocket 403s.
- [ ] `VITE_SIGNALING_URL` is a public `wss://` URL, not `ws://localhost:8787` (which points at each visitor's machine and is blocked as mixed content on HTTPS).
- [ ] Email/password sign-up and sign-in work on the production domain; confirmation/recovery links return to `/auth/callback`.
- [ ] Creating a share shows **Online** within a few seconds.
- [ ] Public `/d/<slug>` in an incognito window shows **Host online** and downloads with a matching hash.
- [ ] Closing the host tab flips the public page to **Host offline**; reopening restores online and resumes interrupted downloads.
- [ ] Pausing a share blocks downloads; resuming restores them.
- [ ] Password-protected share rejects wrong passwords and accepts the correct one.
- [ ] After ~20 minutes idle on Render free, the first visitor experience (cold start) is understood: host/recipient reconnect automatically.
- [ ] `https://` and `wss://` are used everywhere in production (no mixed content).

---

## 6. Scaling and limits

| Concern | Current design | If you outgrow it |
| --- | --- | --- |
| Signaling state | In-memory, single instance | Add Redis-backed presence/transfer routing or sticky sessions; document protocol changes |
| Concurrent transfers per host | `MAX_TRANSFERS_PER_HOST` (default 8) | Raise cautiously; the host streams files sequentially per session and the browser/network is the real limit |
| Host bandwidth | All traffic is P2P; the host uploads once per recipient | This is inherent to P2P; TURN relays only when direct connectivity fails |
| Metadata volume | Postgres free tier; 10,000 files/share limit | Add retention/cleanup for `downloads` and `share_password_attempts` |
| File size | No app-level cap | Recipient memory (non-Chromium) and available disk/network are the practical limits |

DROPly is intentionally serverless for file data. There is no queue, no object storage, and no upload path to scale.
