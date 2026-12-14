/**
 * Minimal mock of the Supabase endpoints DROPly uses, for local integration
 * tests only. It is NOT part of the production app and never ships.
 *
 * Run with: node tests/integration/mock-supabase.mjs
 */
import http from "node:http";

const PORT = Number(process.env.MOCK_SUPABASE_PORT || 54321);

export const USER_ID = "22222222-2222-4222-8222-222222222222";
export const SHARE_ID = "11111111-1111-4111-8111-111111111111";
export const BATCH_SHARE_ID = "33333333-3333-4333-8333-333333333333";

const FILES = [
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
    name: "small.bin",
    relative_path: null,
    size_bytes: 1_500_000,
    mime_type: "application/octet-stream",
    position: 0,
  },
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
    name: "medium.bin",
    relative_path: "docs/medium.bin",
    size_bytes: 8_000_000,
    mime_type: "application/octet-stream",
    position: 1,
  },
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
    name: "empty.txt",
    relative_path: "docs/empty.txt",
    size_bytes: 0,
    mime_type: "text/plain",
    position: 2,
  },
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4",
    name: "large.bin",
    relative_path: "large.bin",
    size_bytes: 48_000_000,
    mime_type: "application/octet-stream",
    position: 3,
  },
];

const BATCH_FILES = Array.from({ length: 520 }, (_, index) => ({
  id: `bbbbbbbb-bbbb-4bbb-8bbb-${index.toString(16).padStart(12, "0")}`,
  name: `file-${String(index).padStart(4, "0")}.bin`,
  relative_path: `batch/file-${String(index).padStart(4, "0")}.bin`,
  size_bytes: 100 + (index % 7),
  mime_type: "application/octet-stream",
  position: index,
}));

const state = {
  shareActive: true,
  requirePassword: false,
  password: "droply-test-password",
  authValid: true,
  batchMode: false,
  requireEmailConfirmation: true,
  signups: [],
  downloads: [],
  shareSeenCalls: 0,
};

const TEST_EMAIL = "tester@example.com";
const TEST_PASSWORD = "droply-test-password";

function makeUser(email, metadata = {}) {
  return {
    id: USER_ID,
    aud: "authenticated",
    role: "authenticated",
    email,
    email_confirmed_at: "2026-01-01T00:00:00.000Z",
    app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: metadata,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
}

function makeSession(email, metadata = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: USER_ID,
      aud: "authenticated",
      role: "authenticated",
      exp: now + 3600,
      email,
    }),
  ).toString("base64url");
  return {
    access_token: `${header}.${payload}.mock-signature`,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: now + 3600,
    refresh_token: "mock-refresh-token",
    user: makeUser(email, metadata),
  };
}

function activeShareId() {
  return state.batchMode ? BATCH_SHARE_ID : SHARE_ID;
}

function activeFiles() {
  return state.batchMode ? BATCH_FILES : FILES;
}

function shareName() {
  return state.batchMode ? "Batch test share" : "Integration test share";
}

function shareSlug() {
  return state.batchMode ? "batch-test" : "integration-test";
}

function shareRow() {
  const id = activeShareId();
  return {
    id,
    owner_id: USER_ID,
    name: shareName(),
    slug: shareSlug(),
    is_active: state.shareActive,
    has_password: state.requirePassword,
    expires_at: null,
    download_count: state.downloads.filter((item) => item.shareId === id).length,
    last_online_at: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    share_files: activeFiles().map((file) => ({
      ...file,
      share_id: id,
      created_at: "2026-01-01T00:00:00.000Z",
    })),
  };
}

function publicShare(password) {
  const locked = state.requirePassword && password !== state.password;
  const files = activeFiles();
  return {
    id: activeShareId(),
    name: shareName(),
    slug: shareSlug(),
    created_at: "2026-01-01T00:00:00.000Z",
    expires_at: null,
    is_active: state.shareActive,
    expired: false,
    download_count: state.downloads.filter(
      (item) => item.shareId === activeShareId(),
    ).length,
    file_count: files.length,
    total_size: files.reduce((sum, file) => sum + file.size_bytes, 0),
    requires_password: state.requirePassword,
    locked,
    owner: { display_name: "Integration Tester", avatar_url: null },
    files: locked ? [] : files,
  };
}

const profile = {
  id: USER_ID,
  username: "integration-tester",
  display_name: "Integration Tester",
  avatar_url: null,
  show_display_name: true,
  preferences: {},
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

function wantsSingleObject(req) {
  return String(req.headers.accept ?? "").includes("pgrst.object");
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (chunks.length === 0) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

function parseIn(value) {
  const match = /^in\.\((.*)\)$/.exec(value ?? "");
  if (!match) return null;
  return new Set(match[1].split(",").filter(Boolean));
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin ?? "*";
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Expose-Headers", "Content-Range");
  res.setHeader("Vary", "Origin");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);

  if (url.pathname === "/health") {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (url.pathname === "/__control") {
    if (req.method === "GET") {
      sendJson(res, 200, state);
      return;
    }
    if (req.method === "POST") {
      const body = (await readBody(req)) ?? {};
      if (typeof body.shareActive === "boolean") state.shareActive = body.shareActive;
      if (typeof body.requirePassword === "boolean") {
        state.requirePassword = body.requirePassword;
      }
      if (typeof body.password === "string") state.password = body.password;
      if (typeof body.authValid === "boolean") state.authValid = body.authValid;
      if (typeof body.batchMode === "boolean") state.batchMode = body.batchMode;
      if (typeof body.requireEmailConfirmation === "boolean") {
        state.requireEmailConfirmation = body.requireEmailConfirmation;
      }
      if (body.resetDownloads) state.downloads = [];
      if (body.resetSignups) state.signups = [];
      sendJson(res, 200, state);
      return;
    }
  }

  if (url.pathname === "/auth/v1/token" && req.method === "POST") {
    const grantType = url.searchParams.get("grant_type");
    const body = (await readBody(req)) ?? {};
    if (grantType === "password") {
      if (body.email !== TEST_EMAIL || body.password !== TEST_PASSWORD) {
        sendJson(res, 400, {
          code: 400,
          error_code: "invalid_credentials",
          msg: "Invalid login credentials",
        });
        return;
      }
      sendJson(
        res,
        200,
        makeSession(TEST_EMAIL, {
          username: "integration-tester",
          full_name: "Integration Tester",
          display_name: "Integration Tester",
        }),
      );
      return;
    }
    if (grantType === "refresh_token") {
      sendJson(res, 200, makeSession(TEST_EMAIL));
      return;
    }
    sendJson(res, 400, { message: "Unsupported grant type" });
    return;
  }

  if (url.pathname === "/auth/v1/signup" && req.method === "POST") {
    const body = (await readBody(req)) ?? {};
    const email = typeof body.email === "string" ? body.email : "";
    const metadata = body.data && typeof body.data === "object" ? body.data : {};
    state.signups.push({ email, metadata });
    if (state.requireEmailConfirmation) {
      sendJson(res, 200, makeUser(email, metadata));
    } else {
      sendJson(res, 200, makeSession(email, metadata));
    }
    return;
  }

  if (
    (url.pathname === "/auth/v1/recover" || url.pathname === "/auth/v1/resend") &&
    req.method === "POST"
  ) {
    sendJson(res, 200, {});
    return;
  }

  if (url.pathname === "/auth/v1/logout") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (url.pathname === "/auth/v1/user") {
    const auth = req.headers.authorization ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (state.authValid && token.length > 0) {
      sendJson(res, 200, {
        ...makeUser(TEST_EMAIL, {
          username: "integration-tester",
          full_name: "Integration Tester",
          display_name: "Integration Tester",
        }),
      });
      return;
    }
    sendJson(res, 401, { message: "invalid token" });
    return;
  }

  if (url.pathname === "/rest/v1/profiles") {
    if (req.method === "GET") {
      const row = { ...profile };
      sendJson(res, 200, wantsSingleObject(req) ? row : [row]);
      return;
    }
    if (req.method === "PATCH") {
      const body = (await readBody(req)) ?? {};
      if (typeof body.display_name === "string") profile.display_name = body.display_name;
      if (typeof body.show_display_name === "boolean") {
        profile.show_display_name = body.show_display_name;
      }
      if (body.preferences && typeof body.preferences === "object") {
        profile.preferences = body.preferences;
      }
      if (typeof body.avatar_url === "string") profile.avatar_url = body.avatar_url;
      const row = { ...profile };
      sendJson(res, 200, wantsSingleObject(req) ? row : [row]);
      return;
    }
  }

  if (url.pathname === "/rest/v1/downloads" && req.method === "GET") {
    sendJson(res, 200, []);
    return;
  }

  if (url.pathname === "/rest/v1/shares" && req.method === "GET") {
    const idFilter = parseIn(url.searchParams.get("id") ?? "");
    if (idFilter) {
      const rows = [shareRow()]
        .filter((row) => idFilter.has(row.id))
        .map((row) => ({
          id: row.id,
          is_active: row.is_active,
          expires_at: row.expires_at,
        }));
      sendJson(res, 200, rows);
      return;
    }
    sendJson(res, 200, [shareRow()]);
    return;
  }

  if (url.pathname.startsWith("/rest/v1/rpc/")) {
    const fn = decodeURIComponent(url.pathname.slice("/rest/v1/rpc/".length));
    const body = (await readBody(req)) ?? {};

    switch (fn) {
      case "get_share_status": {
        if (body.p_share_id !== activeShareId()) {
          sendJson(res, 200, { exists: false });
          return;
        }
        const files = activeFiles();
        sendJson(res, 200, {
          exists: true,
          is_active: state.shareActive,
          expired: false,
          requires_password: state.requirePassword,
          file_ids: files.map((file) => file.id),
          file_count: files.length,
        });
        return;
      }
      case "verify_share_password": {
        sendJson(res, 200, !state.requirePassword || body.p_password === state.password);
        return;
      }
      case "get_share_public": {
        sendJson(res, 200, publicShare(body.p_password ?? null));
        return;
      }
      case "record_download": {
        if (
          typeof body.p_share_id === "string" &&
          typeof body.p_file_id === "string" &&
          !state.downloads.some(
            (item) =>
              item.shareId === body.p_share_id &&
              item.fileId === body.p_file_id &&
              item.transferKey === body.p_transfer_key,
          )
        ) {
          state.downloads.push({
            shareId: body.p_share_id,
            fileId: body.p_file_id,
            transferKey: body.p_transfer_key,
            bytes: body.p_bytes,
          });
        }
        sendJson(res, 200, true);
        return;
      }
      case "touch_share_seen": {
        state.shareSeenCalls += 1;
        sendJson(res, 200, null);
        return;
      }
      case "is_slug_available": {
        sendJson(res, 200, true);
        return;
      }
      default: {
        sendJson(res, 404, { message: `Unknown mock RPC: ${fn}` });
        return;
      }
    }
  }

  sendJson(res, 404, { message: `No mock route for ${req.method} ${url.pathname}` });
});

export function startMockSupabase(port = PORT) {
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}`) {
  startMockSupabase().then(() => {
    console.log(`[mock-supabase] listening on http://127.0.0.1:${PORT}`);
  });
}

export { FILES, BATCH_FILES, state, profile };
