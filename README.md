# DROPly

**Send files. Not to the cloud.**

DROPly is a peer-to-peer file-sharing SaaS. Files travel directly from the sender's browser to the recipient's browser over an encrypted WebRTC DataChannel. DROPly's servers only keep accounts, share metadata, links, presence and SDP/ICE signaling — **file bytes are never uploaded to or stored on any server**.

A share link keeps working across host disconnects: the public page honestly reports **Host offline** while the sender's browser is away, then transfers resume automatically from the exact byte offset once the host is back online and its local files are verified.

---

## Features

- **Real P2P transfers** — WebRTC DataChannel, chunked (64 KiB) with backpressure, STUN by default and optional TURN.
- **No file storage** — no Supabase Storage buckets, no object storage, no upload endpoints. Only metadata lives in Postgres.
- **Authoritative presence** — a share is shown as online only when the signaling server has verified the host's JWT and ownership and broadcasts that the host socket is connected. Links survive disconnects; presence flips to offline immediately.
- **Resumable transfers** — in-session auto-resume from the last written byte after a host disconnect, network drop or signaling restart. Host files are re-verified before re-registering.
- **Streams to disk** — recipients on Chromium browsers stream directly to a folder you pick (File System Access API); other browsers fall back to in-memory Blob downloads.
- **Never whole-file in memory on the sender** — the host streams chunks from `Blob.slice()` (file handles or local blobs) with `bufferedAmount` backpressure.
- **Email & password accounts** via Supabase Auth (PKCE for confirmation and recovery links). Recipients never need an account.
- **Share controls** — custom slug, optional password (bcrypt-hashed server-side), expiry, pause/resume, rename, add/remove files, re-link files, delete.
- **Download counts** — per-share counters plus a recent-downloads feed on the dashboard.
- **Local persistence** — file handles/blobs are stored per share in IndexedDB so shares can go back online after a reload or browser restart (permission re-grant may be required).
- **Premium dark violet UI** — React + TypeScript + Tailwind, responsive, Lucide icons.
- **Free-tier deployable** — Supabase (Auth + Postgres) + static frontend (Netlify config included) + Node signaling server (Render blueprint included).

## Pages

| Route | Purpose |
| --- | --- |
| `/` | Landing page |
| `/login` | Sign in, create account, reset password |
| `/auth/callback` | Supabase confirmation / recovery code exchange |
| `/reset-password` | Choose a new password after a recovery link |
| `/auth/error` | Sign-in error page |
| `/d/:slug` | Public download page (presence, password gate, download progress) |
| `/expired` | Expired-share page |
| `/app` | Dashboard overview |
| `/app/shares` | All shares |
| `/app/shares/new` | Create a share |
| `/app/shares/:shareId` | Manage a share (rename, slug, password, expiry, pause, files, delete) |
| `/app/settings` | Connection/hosting status, storage, diagnostics |
| `/app/profile` | Profile (display name, avatar visibility) |
| `*` | 404 |

If required frontend environment variables are missing, the app renders a setup screen with the exact snippets to add instead of crashing.

## How it works

```
Sender browser (host)                         Recipient browser
┌──────────────────────┐                     ┌──────────────────────┐
│ Dashboard + HostEngine│                     │ /d/:slug PublicShare │
│ local files (disk/IDB)│                     │ ReceiverTransfer     │
└───────┬──────┬────────┘                     └───────┬──────┬───────┘
        │      │  WebRTC DataChannel (file bytes)     │      │
        │      └══════════════════════════════════════┘      │
        │  WebSocket (presence + SDP/ICE only)               │ WebSocket
        ▼                                                    ▼
   ┌─────────────────────────────────────────────────────────────────┐
   │              DROPly signaling server (Node + ws)                │
   │   verifies host JWT + share ownership via Supabase REST (RLS)   │
   │   tracks presence in memory, routes transfer requests/signals   │
   └──────────────────────────────┬──────────────────────────────────┘
                                  │ anon key + user JWT, RLS/RPCs
                                  ▼
   ┌─────────────────────────────────────────────────────────────────┐
   │                     Supabase (free tier)                        │
   │   Auth (email/password) · Postgres: profiles, shares,            │
   │   share_secrets (bcrypt), share_files, downloads                 │
   │   NO file contents, NO storage bucket                            │
   └─────────────────────────────────────────────────────────────────┘
```

1. The host creates an account / signs in with email and password and creates a share. Metadata (share name, slug, file names/sizes/MIME types) is written to Supabase; files stay in the host's browser/disk.
2. The host browser verifies each local file is readable, connects to the signaling server, authenticates with its Supabase access token and registers the share. The server confirms ownership through user-scoped REST (RLS) and only then broadcasts `online: true` to watchers.
3. A recipient opens `/d/:slug`. The public metadata comes from a Supabase RPC (`get_share_public`); the page subscribes to presence for that share. It only shows online after a server presence snapshot says so.
4. When the recipient clicks download, the signaling server validates the request (share active, not expired, file list, password via `verify_share_password` with rate limiting), picks a connected host socket and relays SDP/ICE between the two peers.
5. A reliable, ordered WebRTC DataChannel is opened. The recipient drives the protocol (`ready` per file with a byte offset); the host streams the requested files sequentially, respecting DataChannel backpressure. The recipient writes to disk at explicit positions (or to Blob parts), and reports completion. Download records are written via `record_download`.
6. If the host drops mid-transfer, the signaling server ends the transfer, presence flips to offline and the recipient keeps its byte offset. When the host reconnects and registers again (after local file verification), the recipient opens a fresh WebRTC session and resumes each incomplete file from its offset.

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Tech stack

- **Frontend:** React 18, TypeScript, Vite 6, Tailwind CSS, React Router, TanStack Query, Lucide icons, `@supabase/supabase-js`.
- **Backend:** Supabase (Auth + Postgres with RLS and `SECURITY DEFINER` RPCs).
- **Signaling:** Node.js, Express (health + upgrade gating), `ws`, `zod`, `tsx` runtime.
- **Shared protocol:** `shared/protocol.ts` (TypeScript, used by both Vite app and server).
- **Tests:** dependency-free CDP harness driving real headless Chrome against a local mock Supabase.

## Quick start

Prerequisites: Node.js 20+ (tested on Node 24), npm, a free Supabase project, and a Chromium-based browser for development.

```bash
npm install
cp .env.example .env
cp server/.env.example server/.env
# fill in Supabase URL + anon key in both files
npm run dev
```

`npm run dev` starts Vite on `http://localhost:5173` and the signaling server on `ws://localhost:8787`.

The full walkthrough (Supabase project, database migration, email auth settings, env files, first share) is in **[docs/SETUP.md](docs/SETUP.md)**.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run the Vite frontend and signaling server together |
| `npm run dev:web` | Frontend only |
| `npm run dev:server` | Signaling server with watch mode |
| `npm run start:server` | Signaling server (used in production) |
| `npm run typecheck` | TypeScript check for frontend/shared and server |
| `npm run build` | Typecheck + production frontend build to `dist/` |
| `npm run build:web` | Production frontend build only |
| `npm run check` | Typecheck + frontend build |
| `npm run test:integration` | Real-browser WebRTC/presence/resume tests against a local mock backend |

## Environment variables

### Frontend (`.env` — only public values)

| Variable | Required | Description |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Yes | Supabase project URL (`https://<project>.supabase.co`) |
| `VITE_SUPABASE_ANON_KEY` | Yes | Supabase anon/publishable key |
| `VITE_SIGNALING_URL` | Yes (prod) | Public signaling URL (`ws://localhost:8787` for local dev; `wss://...` in production). In dev, if omitted it defaults to `<current host>:8787`. |
| `VITE_TURN_URL` | No | TURN URL(s), e.g. `turn:turn.example.com:3478` |
| `VITE_TURN_USERNAME` | No | TURN username |
| `VITE_TURN_CREDENTIAL` | No | TURN credential |
| `VITE_PUBLIC_APP_URL` | No | Public base URL used in copyable links (defaults to `window.location.origin`) |

Never put a Supabase `service_role` key in any frontend env file. No `service_role` key is needed anywhere in DROPly — the frontend and signaling server both use the public anon key under RLS, and privileged operations are `SECURITY DEFINER` RPCs with explicit checks.

### Signaling server (`server/.env`)

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `PORT` | No | `8787` | HTTP/WebSocket port |
| `NODE_ENV` | No | `development` | `development`, `test` or `production` |
| `SUPABASE_URL` | Yes | — | Supabase project URL |
| `SUPABASE_ANON_KEY` | Yes | — | Supabase anon key (≥20 chars) |
| `ALLOWED_ORIGINS` | Yes (prod) | `http://localhost:5173,http://localhost:4173` | Comma-separated browser origins allowed to open WebSockets (`*` allows all; avoid in production). Non-browser clients without an `Origin` header are allowed only outside production. |
| `MAX_TRANSFERS_PER_HOST` | No | `8` | Max concurrent incoming WebRTC transfers per host socket (1–64) |
| `PASSWORD_ATTEMPTS_PER_10_MIN` | No | `10` | Per-IP/share password attempt rate limit (1–100) |
| `PRESENCE_CACHE_MS` | No | `10000` | Max age of the cached share-status lookup when registering hosts (0–60000) |

## Testing

### Typecheck and production build

```bash
npm run check
```

### Real-browser integration tests

```bash
npm run test:integration
```

The harness (`tests/integration/run.mjs`) starts a mock Supabase REST/Auth/RPC server, the **real** signaling server and Vite dev server, then drives two headless Chrome instances over the Chrome DevTools Protocol. It temporarily writes `.env.local` (restored on exit) and requires Chrome at the default Windows path or `CHROME_PATH` set to your Chrome/Chromium binary.

Covered scenarios (all run against real WebRTC DataChannels in Chrome):

1. **Presence + full transfer** — recipient sees the host offline before registration, then 4 files (1.5 MB, 8 MB, 0-byte, 48 MB, including nested paths) transfer with SHA-256 and size verification and exactly one download record per file.
2. **Host disconnect + resume** — the host page is closed mid-transfer of the 48 MB file; the recipient observes offline, keeps its offset, and after a new host page registers, the transfer resumes as a new attempt, finishes, and matches hashes with exactly one download record.
3. **Auth + password gates** — an invalid host token never reaches the hosted state; after the token becomes valid the host recovers; a password-protected share transfers with the right password; a wrong password is rejected with `WRONG_PASSWORD` and produces no download record. Paused shares are not hosted online.
4. **500-file batching** — a 520-file share transfers across two sequential WebRTC sessions with all hashes verified.
5. **Real public page** — `/d/integration-test` renders, reports "Host online", clicks the real Download button and writes all 4 files through a fake File System Access directory, verified by SHA-256.
6. **Authenticated pages** — with a seeded Supabase session, the real app renders `/app`, `/app/shares`, `/app/shares/:id`, `/app/settings`, `/app/profile` and `/app/shares/new` alongside the live `HostEngine` with no page exceptions or console errors.
7. **Email sign-in** — the real login form rejects a wrong password with a friendly message, then signs in with valid credentials, creates a session and follows the `next` path.
8. **Account creation** — the signup form sends the display name and email-local username to Supabase Auth, shows the "check your inbox" state when confirmation is required, and signs the user straight in when confirmation is disabled.
9. **Auth fallback** — a `?code=` result landing on the Site URL root is forwarded to `/auth/callback` with the code preserved.

**What is not covered by automated tests:** live Supabase Auth email delivery, a real Supabase Postgres instance (the SQL migration and RPC/RLS behavior are exercised only by the mock), deployed signaling on Render, and NAT traversal through real TURN. Those require your own credentials/hosting and are listed in the manual verification checklist in [docs/SETUP.md](docs/SETUP.md).

## Limits and browser support

DROPly intentionally imposes **no arbitrary file-size cap**. Real limits come from the browsers and network:

- **Recipient memory/disk:** Chromium-based browsers (Chrome, Edge, Opera, Brave) with `showSaveFilePicker`/`showDirectoryPicker` stream directly to disk, so files larger than RAM work. Firefox and Safari fall back to buffering each file in memory as a Blob before saving — very large files are limited by available memory and there is no resume-to-disk across sessions in that mode.
- **Host storage persistence:** when picking files/folders through the File System Access picker, DROPly stores lightweight file handles in IndexedDB. Drag-and-dropped files are persisted as Blobs in IndexedDB (bounded by browser storage quota; browsers may evict non-persistent data). Settings offers "request persistent storage". After a browser restart, handles may require clicking a re-grant button because browsers require a user gesture for permission.
- **Metadata limit:** up to 10,000 files per share. Recipients transfer selections in batches of at most 500 files per WebRTC session, sequentially.
- **DataChannel message size:** 64 KiB chunks, ordered and reliable; well below every major browser's SCTP limits.
- **Host tab:** the host browser must keep the DROPly dashboard open. Closing it or sleeping the machine makes shares honestly offline; shares come back when reopened with local files still accessible.
- **Signaling process:** presence and transfer routing are in-memory in a single signaling instance. Do not horizontally scale the signaling server without adding shared state (e.g. Redis).
- **Networks:** STUN handles most home/mobile networks. Symmetric NATs, some corporate firewalls and carrier-grade NAT may require TURN (`VITE_TURN_*`), which relays encrypted WebRTC traffic when direct P2P fails.

## Security model

- Files travel only over WebRTC DataChannel (DTLS-encrypted). The signaling server relays SDP/ICE and presence; it never handles file bytes.
- The signaling server verifies host access tokens with Supabase Auth and checks share ownership with the user's own token, so RLS enforces ownership.
- Share passwords are bcrypt-hashed (`pgcrypto`) in a separate `share_secrets` table with RLS and no client access; verification happens only inside `SECURITY DEFINER` RPCs, rate-limited by the signaling server and in SQL.
- Public metadata (including file lists) is exposed only through `get_share_public`, which enforces expiry, pause and password locks.
- Rate limits on the signaling server: WebSocket connections per IP, messages per 10 s, transfers per minute, auth failures, password attempts, transfer start timeout, and message size caps.
- The frontend and signaling server only ever use the Supabase anon key. No `service_role` key belongs in DROPly code or env files. Passwords are hashed by Supabase Auth and never touch DROPly servers.

## Documentation

- [Setup guide](docs/SETUP.md) — from zero to a working local DROPly
- [Email auth](docs/AUTH.md) — Supabase email/password settings, confirmation emails, redirect URLs, password recovery
- [Supabase](docs/SUPABASE.md) — schema, RPCs, RLS, migration
- [Deployment](docs/DEPLOYMENT.md) — Netlify + Render free-tier, TURN, custom domains
- [Architecture](docs/ARCHITECTURE.md) — components, protocol, presence, resume logic

## Project structure

```
dropfly/
├─ src/                    React app
│  ├─ components/          layout, UI primitives, share components
│  ├─ context/             Auth, Host (HostEngine), Toast
│  ├─ lib/                 Supabase API, signaling, transfer engines, local files
│  └─ pages/               Landing, Login, Dashboard, PublicShare, ...
├─ shared/protocol.ts      signaling protocol shared with server
├─ server/                 signaling server (Express + ws)
├─ supabase/migrations/    schema, RLS, RPCs (init + email auth update)
├─ tests/integration/      CDP-driven real browser test harness
├─ docs/                   setup, auth, Supabase, deployment, architecture
├─ netlify.toml            static SPA deployment config
└─ render.yaml             signaling server blueprint (Render free tier)
```
