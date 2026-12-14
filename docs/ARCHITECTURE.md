# Architecture

DROPly is a single repository with four cooperating parts:

| Part | Location | Responsibility |
| --- | --- | --- |
| React app | `src/` | UI, auth, host runtime, recipient transfer engine, local file persistence |
| Shared protocol | `shared/protocol.ts` | Signaling message types, error codes, constants used by both browser and server |
| Signaling server | `server/src/` | Auth verification, authoritative presence, transfer routing, SDP/ICE relay, rate limits |
| Database | `supabase/migrations/` | Accounts, share/file metadata, password hashes, download accounting, RLS and RPCs |

File bytes exist only in the two peer browsers and in transit over an encrypted WebRTC DataChannel. They are never sent to Supabase or the signaling server.

---

## 1. High-level flow

```
                         ┌───────────────────────────────┐
                         │        Supabase (metadata)    │
                         │ Auth · Postgres · RPCs · RLS  │
                         └───────────▲───────────────────┘
                                     │ JWT / REST / RPC (anon key)
                    ┌────────────────┴─────────────────┐
                    │                                  │
        ┌───────────┴───────────┐          ┌───────────┴───────────┐
        │     Host browser      │          │   Recipient browser   │
        │  AuthContext          │          │   /d/:slug page       │
        │  HostProvider         │          │   ReceiverTransfer    │
        │   └─ HostEngine       │          │                       │
        │       ├─ SignalingClient         │       └─ SignalingClient
        │       ├─ HostTransferSession      │                       │
        │       └─ IndexedDB local files    │                       │
        └───────────┬───────────┘          └───────────┬───────────┘
                    │  WebSocket (control/presence)    │
                    └───────────────┬──────────────────┘
                                    ▼
                     ┌────────────────────────────────┐
                     │   Signaling server (Node + ws) │
                     │  in-memory presence & routing  │
                     └───────────────┬────────────────┘
                                     │
                     ════════════════╪════════════════
                     WebRTC DataChannel (DTLS encrypted)
                     direct P2P file bytes (or via TURN)
```

## 2. Signaling server (`server/`)

### Files

- `index.ts` — HTTP bootstrap, WebSocket upgrade gating, message handling state machine, rate limits, heartbeats, graceful shutdown.
- `config.ts` — zod-validated env config and origin allow-list.
- `supabase.ts` — Supabase REST helpers: verify access token (`GET /auth/v1/user`), fetch owned shares (user-scoped, batched 100 UUIDs per `in.(...)` query), call `get_share_status` and `verify_share_password` RPCs, cached share status, error mapping.
- `rate-limit.ts` — sliding-window counters.

### Connection lifecycle

1. HTTP upgrade checks `Origin` against `ALLOWED_ORIGINS` (or localhost patterns in non-production). Missing `Origin` header is allowed only outside production.
2. Per-IP connection limits apply: sliding window (60/min) and max 24 concurrent sockets. Client IP uses the right-most `X-Forwarded-For` entry (the one appended by the trusted proxy) to prevent spoofing.
3. On connect the server sends `hello` with `peerId` and `protocol: 2`.
4. Application-level ping/pong plus server WebSocket pings every 25 s detect dead sockets; dead clients are terminated and their presence/transfers cleaned up.
5. Each message is parsed with zod (`shared/protocol.ts`); malformed messages count toward a disconnect threshold. Messages from one client are processed sequentially via a per-client promise queue so async Supabase calls cannot interleave.
6. Rate limits: 300 messages / 10 s per socket, 12 transfer requests / minute per socket, 20 auth failures / 5 min per IP, configurable password attempts per IP+share / 10 min, per-host concurrent transfer cap (`MAX_TRANSFERS_PER_HOST`, default 8), max 50 watched shares per socket, max 2,000 shares per registration message, transfer start timeout 45 s.

### Host authentication and registration

- `auth` carries the user's Supabase access token. The server verifies it with Supabase Auth and stores `userId` + token on the socket. A socket cannot switch users.
- `host:register` accepts a list of share IDs. Using the **user's own access token** (so RLS applies), the server loads the user's shares and for each requested ID checks:
  - exists and is owned by the user (`not-owner` otherwise),
  - not expired (`expired`),
  - `is_active = true` (`inactive` for paused shares).
- Only accepted shares are added to `hostSocketsByShare`. The server responds with `host:registered { shares, rejected }`.
- Async close-race guards: after each Supabase await, the handler checks whether the socket has closed; cleanup also removes the client from all presence maps. This prevents "ghost hosts" that would show a share online without a live browser.

### Presence

- Presence is **derived from live host WebSocket registrations** in `hostSocketsByShare`: a share is online iff at least one authenticated, verified host socket is registered for it.
- Watchers send `presence:watch`. The server immediately replies with a `presence` snapshot (`online`, `hostCount`) and adds the socket to `watchersByShare`.
- When a host registers, unregisters, or disconnects, `broadcastPresence` pushes the new state to watchers. Transfer end/close paths call cleanup, which removes host shares and notifies watchers.
- Links never depend on presence: metadata remains in Postgres regardless of host state. When the host comes back and registers, watchers receive `online: true` again.

### Transfer routing

1. Recipient sends `transfer:request { requestId, shareId, fileIds, password? }`. `fileIds` is capped at 500 per request (`MAX_FILES_PER_TRANSFER_REQUEST`).
2. Server checks rate limit, whether the recipient socket already has an active transfer (`RECEIVER_BUSY`), and loads fresh share status from `get_share_status` (cached only for host registration, not for transfers).
3. It rejects with specific codes: `SHARE_NOT_FOUND`, `SHARE_EXPIRED`, `SHARE_INACTIVE`, `SHARE_EMPTY`, `INVALID_REQUEST` (file not in share / too many), `PASSWORD_REQUIRED`, `WRONG_PASSWORD`, `RATE_LIMITED`.
4. Password verification uses the `verify_share_password` RPC (bcrypt + SQL-side throttle) plus the server's per-IP+share sliding window.
5. It picks the least-loaded online host socket under the concurrency cap. If none: `HOST_OFFLINE` (no host sockets) or `NO_HOST_CAPACITY` (hosts all busy).
6. A `Transfer` record is created with a 45 s start timer. The host receives `transfer:request { transferId, shareId, fileIds }`; the recipient receives `transfer:accepted { transferId, requestId, shareId }` (echoing the client-generated `requestId` so late errors from earlier retries are ignored).
7. `rtc:signal` messages are relayed only between the two participants of an existing transfer, with SDP/ICE payload validation and size caps. The first signal marks the transfer started and clears the start timeout.
8. Only one active transfer per recipient socket and up to `MAX_TRANSFERS_PER_HOST` per host socket. Closing either socket ends its transfers (`host-offline` / `receiver-offline`) and notifies the other side. Explicit `transfer:cancel` ends with `cancelled`.
9. On `SIGINT`/`SIGTERM`, active transfers end with `server-shutdown`, clients close with code 1012, and the HTTP server drains (5 s force-exit fallback).

### What the server never does

- It does not receive, inspect, buffer, or forward file bytes. WebSocket payloads are capped at 64 KiB and carry JSON control messages only.
- It does not use the Supabase `service_role` key.
- It does not store presence on disk or share it across instances (single process by design).

## 3. Frontend host runtime (`src/lib/host-engine.ts`, `src/context/HostContext.tsx`)

`HostEngine` is created once per signed-in session inside `HostProvider` and drives everything the host browser does:

1. **Load shares** via `fetchMyShares()` (owner-scoped RLS read, batched queries) and watch every share for presence.
2. **Reconcile local files** against DB metadata per share:
   - Loads a persisted bundle from IndexedDB (`droply-local` database, `bundles` store, keyed by share ID). Handles (File System Access) are stored as handles; drag-and-drop files are stored as Blobs.
   - Matches local entries to metadata by file UUID and size; drops removed files; updates renamed paths; removes the bundle when the share has no files.
3. **Verify readability** of every local file (permission state for handles via `queryPermission`; `getFile()`/size check) and records a `HostLocalState` (`ready`, `needsPermission`, `missingFileIds`, `issues`, `reason`). A share is never registered if verification fails. `persisted` is tracked separately so the UI can tell when a re-grant user gesture is needed.
4. **Authenticate and register**: `SignalingClient` connects, sends the latest Supabase access token (`auth`), waits for `auth:ok`, then sends `host:register` with all shares that have `is_active && !expired && files.length > 0 && local.ready`. Re-registration happens after refresh, file changes, reconnect, auth refresh (every 15 min) and visibility changes.
5. **Presence display**: the engine consumes server `presence` messages into `snapshot.presence`. `deriveShareState()` only reports `online` when `snapshot.status === "ready"` (signaling socket up and authenticated) **and** `presence[shareId].online === true` **and** local files are ready. Anything else is honestly `offline`, `checking`, `needs-access`, `unavailable`, `paused`, `expired`, `empty`.
6. **Handle incoming transfers**: `transfer:request` is validated against the share's current file list; a `HostTransferSession` is created, which opens an `RTCPeerConnection` with configured ICE servers, waits for the recipient's offer, answers, and streams the requested files over an ordered reliable DataChannel when the recipient sends per-file `ready` messages.
7. **React to changes**: pause, expiry, edits and deletions trigger `refresh()`/`noteFileRemoved`/`endSessionsForShare`; paused/expired/removed shares are unregistered (or rejected by the server) and local bundles cleaned up when shares are deleted. Local `last_online_at` updates via `touchShareSeen` are best-effort.

Host actions exposed to pages: `refresh`, `reconnect`, `attachLocalFiles`, `restoreAccess` (re-request handle permissions inside a user gesture), `relinkFiles` (match newly picked files to missing metadata IDs by name/path/size or replace), `noteFileRemoved`, `clearLocalData`.

### Local file handling (`src/lib/local-files.ts`)

- File pickers store `FileSystemFileHandle`s where supported, so large files are never read into memory on the host.
- Folder picking walks directories recursively and records `relativePath`.
- Drag-and-drop and fallback pickers use `File`/`Blob` objects; when persisted to IndexedDB these consume browser quota.
- Every file metadata row gets a browser-generated UUID used to map local files to database rows across reloads.
- `verifyLocalFile` checks existence, size, and handle permission. Permission can only be re-requested in a user gesture, hence the explicit "restore access"/"re-link" UI actions.
- Filenames are sanitized; relative paths are cleaned (no leading slash, no traversal); limits: 10,000 files per share, path ≤2048 chars.

## 4. WebRTC transfer protocol

The wire protocol inside the DataChannel lives in `src/lib/transfer-protocol.ts`; constants are in `src/lib/ice.ts` and `shared/protocol.ts`.

- **Channel**: `pc.createDataChannel("droply", { ordered: true })` (reliable, ordered SCTP). Control frames are JSON strings; file bytes are binary `ArrayBuffer` chunks strictly between a `file-start` and `file-end` control frame.
- **Chunking**: 64 KiB (`TRANSFER_CHUNK_SIZE`). Host `Blob.slice(...).stream()` yields arbitrary buffer sizes which are re-sliced into 64 KiB chunks before `dc.send`.
- **Backpressure**: host pauses when `dc.bufferedAmount > 8 MiB` and resumes at `≤ 1 MiB` via `bufferedAmountLowThreshold` / `bufferedamountlow`, re-checking buffered amount after registering listeners. This bounds memory on the sender and keeps the UI responsive.
- **No manifest message**: recipient and host both know the file list from signaling/DB metadata. Recipient drives the session with `ready { fileId, offset }` per file; host validates each `file-start` target against the session's requested file IDs.
- **Session flow**:
  1. Recipient sends `transfer:request` for the next batch of up to 500 unfinished files.
  2. On `transfer:accepted`, recipient creates `RTCPeerConnection`, DataChannel, offer, and sends `rtc:signal`; host answers with its own description and trickles ICE candidates both ways.
  3. When the channel opens, recipient sends `ready` for the first unfinished file with its current byte offset.
  4. Host sends `file-start { fileId, offset, size }`, binary chunks, then `file-end { fileId, bytes }`. For 0-byte files it sends start/end with no chunks.
  5. Recipient writes each chunk and sends throttled `progress` updates; after `file-end` verifies the file reached its expected size, closes the writable, records the download (`record_download` with a per-attempt `transfer_key`, awaited briefly before completion), and requests the next file. After the batch finishes it sends `done` and the host closes cleanly.
- **Destination**:
  - Chromium with `showSaveFilePicker` + `showDirectoryPicker` (`supportsStreamToDisk()`): for multi-file selections the recipient picks a directory once; each file gets a handle (creating subdirectories from `relative_path`) and is written with `createWritable({ keepExistingData: offset > 0 })` and explicit `write({ type: "write", position, data })` calls. Memory usage stays bounded; files stream straight to disk. A single-file selection can use `showSaveFilePicker`.
  - Other browsers: chunks are accumulated as `BlobPart`s per file and saved with an object-URL download at file completion. Large files are bounded by memory.
- **Checks and validation**: message shape/length checks, offset monotonicity, total bytes ≤ declared size, host rejects unknown file IDs, receiver aborts on oversize chunks (>16 MiB) or unexpected offsets, host validates requested `offset ≤ size`.

### Resume and reconnection

Both sides preserve progress across failures:

- **Recipient offsets**: `file.offset` advances only after a successful write/append. On any interruption (host offline, signaling loss, channel stall, ICE failure, timeout, server restart), `handleInterruption` detaches the current attempt, tears down the peer connection, aborts any stale writable, and preserves offsets and written data. Stale events from old attempts are ignored by attempt `token`/`transferId` matching and an `incomingQueue` that is awaited before writable teardown/open (generation-guarded).
- **Waiting for host**: if the host is offline, the phase becomes `waiting-host` and no retries are attempted until presence says online again. Recipient tracks signaling status too: when the recipient's own signaling socket drops, it shows `reconnecting` and retries when reconnected.
- **Retries**: when host is online and an attempt fails without being fatal, the recipient retries with exponential backoff (1.2 s base, ×1.7, capped 10 s, jitter). `RATE_LIMITED` waits 10 s; `NO_HOST_CAPACITY` (host busy) retries in ~2 s and does not count as a connection failure. After 6 non-progress connection failures it fails with `CONNECTION_FAILED` and a TURN hint. Slow but progressing transfers reset the failure counter. Fatal share errors (`SHARE_NOT_FOUND`, `SHARE_INACTIVE`, `SHARE_EXPIRED`, `SHARE_EMPTY`, `PASSWORD_REQUIRED`, `WRONG_PASSWORD`, `INVALID_REQUEST`, `FORBIDDEN`) stop immediately with a specific UI state.
- **Host verification before resume**: the host re-verifies local files (`verifyLocalFile`) before registering on reconnect, so it will not advertise a share whose files became unreadable; once registered, the recipient's `ready` carries its exact offset and the host seeks with `Blob.slice(offset)`.
- **Idempotent download accounting**: each attempt has a fresh UUID `transfer_key`. The DB unique constraint on `(share_id, file_id, transfer_key)` and the fact that a file only records on completion mean resumed files are counted exactly once.
- **Timeouts**: recipient watchdog tracks accept, offer, channel, and data stall deadlines and triggers interruption + resume if the host stops responding; the server ends un-started transfers after 45 s. The signaling client has a heartbeat/watchdog and reconnects with backoff, re-authenticating and re-watching shares.

## 5. Frontend structure

- **`src/App.tsx`** — providers (`QueryClient`, `Toast`, `Auth`), routes, setup gate when env is missing.
- **`src/context/AuthContext.tsx`** — Supabase session lifecycle (PKCE, `detectSessionInUrl: false`), email/password sign-up and sign-in, password recovery, confirmation resend, profile fetch/ensure/update, local and global sign-out.
- **`src/context/HostContext.tsx`** — creates/destroys `HostEngine` for the signed-in user and exposes snapshot + actions.
- **`src/lib/api.ts`** — thin typed wrappers around Supabase queries and RPCs (`createShare`, `updateShare`, `setSharePassword`, `addShareFiles`, `deleteShareFile`, `deleteShare`, `getPublicShare`, `recordDownload`, `touchShareSeen`, etc.) plus profile helpers.
- **`src/lib/signaling.ts`** — reconnecting WebSocket client with auth, message dispatch, watches, heartbeat/watchdog, backoff, manual `reconnect()`.
- **`src/lib/host-transfer.ts`** — `HostTransferSession`: sender peer connection, streaming, backpressure, progress stats, speed sampling.
- **`src/lib/receiver-transfer.ts`** — recipient state machine: queued/requesting/transferring/waiting-host/reconnecting/completed/error/cancelled, batching, FSA disk streaming, resume, download accounting.
- **`src/lib/ice.ts`** — ICE server list (Google STUN by default, optional TURN from env) and flow-control constants.
- **`src/lib/share-state.ts`** — owner-facing share state derivation and labels.
- **`src/lib/share-links.ts`, `slug.ts`, `format.ts`, `utils.ts`** — link building, slug generation/validation, formatting helpers.
- **`src/pages/`** — pages listed in the README. `PublicShare.tsx` uses `get_share_public`, optional password prompt, `SignalingClient` presence watch, `ReceiverTransfer`, and a destination picker flow; it renders honest presence from the server snapshot and handles expired/paused/missing/password-locked states.
- **`src/components/`** — layout shell, guards, error boundary, UI primitives (buttons, inputs, modals, toasts, logos), share cards and copy fields.

## 6. Database layer

Detailed in [SUPABASE.md](SUPABASE.md). Key points relevant to architecture:

- Owner tables use RLS keyed on `auth.uid()`.
- All multi-row mutations (`create_share`, `add_share_files`, `set_share_password`, `update_share`) are atomic `SECURITY DEFINER` RPCs with explicit ownership checks and pinned `search_path`.
- Password hashes live in `share_secrets` with no client policies; verification uses bcrypt inside RPCs (`get_share_public`, `verify_share_password`) with per-share attempt throttling.
- `get_share_public` is callable by anon for the public page and applies pause/expiry flags and the password lock (no file list when locked). `get_share_status` is used by the signaling server. `record_download` is idempotent per transfer key.
- Download counts are incremented by an insert trigger on `downloads`.

## 7. Tests (`tests/integration/`)

- `mock-supabase.mjs` — local HTTP mock implementing the Supabase Auth/REST/RPC endpoints DROPly uses (including profiles, shares, downloads, public/status/password/download RPCs), with a `/__control` endpoint to toggle share active state, password requirement, auth validity, batch mode, and reset download records.
- `fixtures.ts` — deterministic fixture file metadata and content, SHA-256 helpers.
- `host.html` / `host.ts` — page harness instantiating the real `HostEngine` with fake local files and an in-memory hash manifest.
- `receiver.html` / `receiver.ts` — page harness instantiating the real `ReceiverTransfer` with a fake in-memory File System Access directory that records writes by position (so resume offsets and committed files can be verified).
- `run.mjs` — launches mock Supabase, the real signaling server, Vite, and headless Chrome; drives pages over CDP; runs the scenarios listed in the README and compares hashes/sizes/download records.

The harness exercises the real browser WebRTC stack, real signaling server code and real transfer engines. It does not replace testing against your live Supabase project (including real email delivery), which requires your own credentials (see the manual checklist in [SETUP.md](SETUP.md#8-verify-the-important-behaviors-manually)).

## 8. Design decisions and trade-offs

- **Authoritative presence over optimistic UI**: the host dashboard does not show online until the server echoes verified registration; the public page does not show online until a presence snapshot says so. This avoids false "online" states at the cost of a small delay and means a dead signaling server honestly appears offline.
- **In-memory signaling state**: simple, free-tier friendly, and sufficient for a single signaling instance. Scaling out requires shared state; documented instead of pretending it works.
- **No file-size cap, but no magic**: streaming to disk keeps host and Chromium recipients memory-bounded; non-Chromium recipients and browser storage quotas define real-world limits, which are surfaced in the UI and docs.
- **500-file batches**: keeps signaling payloads and DataChannel control manageable while still allowing the 10,000-file metadata limit.
- **Local persistence via IndexedDB**: lets shares recover across reloads/restarts without re-uploading or re-picking handles, while respecting browser security (permission re-grant needs a click).
- **Best-effort unknown accounting**: recipients are anonymous by design, so download records are idempotent client-reported events rather than server-verified transfers.
