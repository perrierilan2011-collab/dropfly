/**
 * Browser integration test for DROPly.
 *
 * Starts a mock Supabase backend, the real signaling server and a Vite dev
 * server, then drives two headless Chrome pages (host + receiver) over the
 * Chrome DevTools Protocol. It verifies:
 *   1. Authoritative presence (receiver sees offline before host registers).
 *   2. A real WebRTC DataChannel transfer of 4 files (including 0-byte and
 *      48 MB files) with byte-for-byte SHA-256 verification.
 *   3. Host disconnect mid-transfer and automatic resume after reconnect.
 *   4. Download accounting reaches Supabase exactly once per file.
 *
 * Usage: node tests/integration/run.mjs
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import {
  startMockSupabase,
  state as mockState,
  FILES,
  BATCH_FILES,
  USER_ID,
  SHARE_ID,
} from "./mock-supabase.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const CHROME =
  process.env.CHROME_PATH ||
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const CDP_PORT = 9333;
const APP_PORT = 5199;
const SIGNAL_PORT = 8787;
const MOCK_PORT = 54321;
const APP_ORIGIN = `http://127.0.0.1:${APP_PORT}`;
const SIGNAL_ORIGIN = `ws://127.0.0.1:${SIGNAL_PORT}`;
const MOCK_ORIGIN = `http://127.0.0.1:${MOCK_PORT}`;

const children = [];
const pages = [];
let browser;
let mockServer;
let viteProcess;
let signalProcess;
let chromeProcess;
let envBackup = null;
const envLocalPath = path.join(ROOT, ".env.local");

/* ───────────────────────────── process helpers ───────────────────────────── */

function log(...args) {
  console.log("[test]", ...args);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(fn, timeoutMs, label) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const result = await fn();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await sleep(40);
  }
  throw new Error(
    `Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ""}`,
  );
}

async function fetchOk(url, attempts = 60) {
  for (let index = 0; index < attempts; index += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch {
      /* not ready */
    }
    await sleep(150);
  }
  throw new Error(`Service did not become ready: ${url}`);
}

function startProcess(name, command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: ROOT,
    env: { ...process.env, ...(options.env ?? {}) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const logs = [];
  const onData = (chunk) => {
    const text = chunk.toString();
    logs.push(text);
    if (logs.length > 200) logs.shift();
    if (process.env.DROPLY_TEST_VERBOSE) process.stderr.write(`[${name}] ${text}`);
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("exit", (code) => {
    if (code && code !== 0 && !options.allowExit) {
      console.error(`[${name}] exited with code ${code}\n${logs.slice(-30).join("")}`);
    }
  });
  // Track so cleanup can terminate everything.
  children.push({ name, child, logs });
  return { child, logs };
}

function stopProcess(proc) {
  if (!proc || proc.killed) return;
  try {
    proc.kill();
  } catch {
    /* ignore */
  }
}

/* ───────────────────────────── CDP client ───────────────────────────── */

class CdpConnection {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl, { perMessageDeflate: false });
    await new Promise((resolve, reject) => {
      this.ws.once("open", resolve);
      this.ws.once("error", reject);
    });
    this.ws.on("message", (raw) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      } else if (message.method) {
        const handlers = this.listeners.get(message.method);
        if (handlers) for (const handler of handlers) handler(message.params);
      }
    });
    this.ws.on("close", () => {
      for (const { reject } of this.pending.values()) {
        reject(new Error("CDP connection closed"));
      }
      this.pending.clear();
    });
  }

  on(method, handler) {
    const handlers = this.listeners.get(method) ?? [];
    handlers.push(handler);
    this.listeners.set(method, handlers);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP timeout for ${method}`));
        }
      }, 30_000);
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

class CdpPage {
  constructor(targetId, connection) {
    this.targetId = targetId;
    this.cdp = connection;
    this.consoleLogs = [];
    this.exceptions = [];
    this.cdp.on("Runtime.consoleAPICalled", (event) => {
      const text = (event.args ?? [])
        .map((arg) => arg.value ?? arg.description ?? "")
        .join(" ");
      this.consoleLogs.push(`[${event.type}] ${text}`);
    });
    this.cdp.on("Runtime.exceptionThrown", (event) => {
      const details = event.exceptionDetails;
      const text =
        details?.exception?.description ??
        details?.text ??
        "Unknown exception";
      this.exceptions.push(text);
    });
  }

  async evaluate(expression) {
    const result = await this.cdp.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      const description =
        result.exceptionDetails.exception?.description ??
        result.exceptionDetails.text ??
        "Evaluation error";
      throw new Error(description);
    }
    return result.result?.value;
  }

  async close() {
    try {
      await browser.send("Target.closeTarget", { targetId: this.targetId });
    } catch {
      /* ignore */
    }
    this.cdp.close();
  }
}

async function createPage(url) {
  const { targetId } = await browser.send("Target.createTarget", { url });
  let target;
  await waitFor(
    async () => {
      const response = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
      const list = await response.json();
      target = list.find((item) => item.id === targetId);
      return Boolean(target?.webSocketDebuggerUrl);
    },
    10_000,
    `CDP target for ${url}`,
  );
  const connection = new CdpConnection(target.webSocketDebuggerUrl);
  await connection.connect();
  await connection.send("Runtime.enable");
  await connection.send("Page.enable");
  const page = new CdpPage(targetId, connection);
  pages.push(page);
  return page;
}

async function createPageWithScript(url, script) {
  const { targetId } = await browser.send("Target.createTarget", {
    url: "about:blank",
  });
  let target;
  await waitFor(
    async () => {
      const response = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
      const list = await response.json();
      target = list.find((item) => item.id === targetId);
      return Boolean(target?.webSocketDebuggerUrl);
    },
    10_000,
    "CDP about:blank target",
  );
  const connection = new CdpConnection(target.webSocketDebuggerUrl);
  await connection.connect();
  await connection.send("Runtime.enable");
  await connection.send("Page.enable");
  await connection.send("Page.addScriptToEvaluateOnNewDocument", { source: script });
  const page = new CdpPage(targetId, connection);
  pages.push(page);
  await page.cdp.send("Page.navigate", { url });
  return page;
}

const FAKE_FS_SCRIPT = `(() => {
  const committed = new Map();
  function getStore(key) {
    let store = committed.get(key);
    if (!store) { store = new Map(); committed.set(key, store); }
    return store;
  }
  function makeFileHandle(key, name) {
    return {
      kind: "file",
      name,
      async createWritable(options) {
        const staged = new Map();
        if (options && options.keepExistingData) {
          for (const [position, bytes] of getStore(key)) staged.set(position, new Uint8Array(bytes));
        }
        let closed = false;
        return {
          async write(chunk) {
            if (closed) throw new Error("writable closed");
            if (!chunk || chunk.type !== "write") return;
            let bytes;
            if (chunk.data instanceof Uint8Array) bytes = new Uint8Array(chunk.data);
            else if (chunk.data instanceof ArrayBuffer) bytes = new Uint8Array(chunk.data.slice(0));
            else if (chunk.data && ArrayBuffer.isView(chunk.data)) {
              bytes = new Uint8Array(chunk.data.buffer.slice(chunk.data.byteOffset, chunk.data.byteOffset + chunk.data.byteLength));
            } else throw new Error("unsupported write payload");
            const position = typeof chunk.position === "number" ? chunk.position : 0;
            staged.set(position, bytes);
          },
          async truncate(size) {
            for (const position of Array.from(staged.keys())) if (position >= size) staged.delete(position);
          },
          async close() { if (closed) return; closed = true; committed.set(key, staged); },
          async abort() { closed = true; },
        };
      },
    };
  }
  function makeDirHandle(prefix) {
    prefix = prefix || "";
    return {
      kind: "directory",
      name: "downloads",
      async getDirectoryHandle(name) { return makeDirHandle(prefix + "/" + name); },
      async getFileHandle(name) { return makeFileHandle((prefix + "/" + name).replace(/^\\/+/, ""), name); },
    };
  }
  window.showDirectoryPicker = async () => makeDirHandle("");
  window.showSaveFilePicker = async () => makeFileHandle("single-output", "download.bin");
  window.__fakeFsDigest = async () => {
    const result = {};
    for (const [key, store] of committed) {
      const chunks = Array.from(store.entries()).sort((a, b) => a[0] - b[0]);
      let total = 0;
      for (const [, bytes] of chunks) total += bytes.byteLength;
      const merged = new Uint8Array(total);
      let cursor = 0;
      for (const [, bytes] of chunks) { merged.set(bytes, cursor); cursor += bytes.byteLength; }
      const digest = await crypto.subtle.digest("SHA-256", merged);
      result[key] = {
        hash: Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join(""),
        size: total,
      };
    }
    return result;
  };
})();`;

/* ───────────────────────────── test helpers ───────────────────────────── */

async function mockControl(patch) {
  const response = await fetch(`${MOCK_ORIGIN}/__control`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return response.json();
}

async function receiverState(page) {
  return page.evaluate(`(() => {
    const r = window.__receiver;
    if (!r) return null;
    return {
      snapshot: r.snapshot,
      signalStatus: r.signalStatus,
      hostOnline: r.hostOnline,
      completed: r.completed,
      filesCompleted: r.filesCompleted,
      error: r.error,
      unavailableCode: r.unavailableCode,
      hashes: r.hashes,
      sizes: r.sizes,
      gaps: r.gaps,
      done: r.done,
    };
  })()`);
}

async function hostState(page) {
  return page.evaluate(`(() => {
    const h = window.__host;
    if (!h) return null;
    const s = h.snapshot;
    const id = h.shareId;
    return {
      shareId: id,
      ready: h.ready,
      error: h.error,
      hashes: h.hashes,
      status: s ? s.status : null,
      loaded: s ? s.loaded : null,
      localReady: s && s.local ? Boolean(s.local[id]?.ready) : null,
      presenceOnline: s && s.presence ? (s.presence[id]?.online ?? null) : null,
      activeTransfers: s ? s.activeTransfers.map((t) => ({
        phase: t.phase,
        transferredBytes: t.transferredBytes,
        totalBytes: t.totalBytes,
        error: t.error,
        currentFileName: t.currentFileName,
      })) : [],
      rejections: s ? s.serverRejections : null,
    };
  })()`);
}

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

function compareHashes(expected, actual, files, label) {
  assert(expected && actual, `${label}: missing hashes`);
  for (const file of files) {
    const key = (file.relative_path ?? file.name).replace(/^\/+/, "");
    assert(
      expected[key] && actual[key],
      `${label}: missing hash for ${key} (expected=${expected[key]}, actual=${actual[key]})`,
    );
    assert(
      expected[key] === actual[key],
      `${label}: hash mismatch for ${key}`,
    );
  }
}

/* ───────────────────────────── test scenarios ───────────────────────────── */

async function testNormalTransfer() {
  log("TEST 1 — offline presence, then full multi-file transfer");
  await mockControl({ shareActive: true, requirePassword: false, resetDownloads: true });
  const receiver = await createPage(
    `${APP_ORIGIN}/tests/integration/receiver.html`,
  );
  await waitFor(
    async () => {
      const state = await receiverState(receiver);
      return (
        state &&
        state.signalStatus === "ready" &&
        state.hostOnline === false &&
        state.snapshot?.phase === "waiting-host"
      );
    },
    15_000,
    "receiver to report host offline before host starts",
  );
  log("  receiver sees host OFFLINE before host registers");

  const host = await createPage(`${APP_ORIGIN}/tests/integration/host.html`);
  await waitFor(
    async () => {
      const state = await hostState(host);
      return state && state.ready;
    },
    20_000,
    "host engine ready",
  );

  await waitFor(
    async () => {
      const state = await receiverState(receiver);
      return state && state.done;
    },
    90_000,
    "receiver transfer completion",
  );

  const [receiverResult, hostResult] = await Promise.all([
    receiverState(receiver),
    hostState(host),
  ]);

  assert(
    receiverResult.snapshot.phase === "completed",
    `receiver phase ${receiverResult.snapshot.phase} (${receiverResult.snapshot.error ?? ""})`,
  );
  assert(receiverResult.completed?.files === FILES.length, "completed file count");
  const totalBytes = FILES.reduce((sum, file) => sum + file.size_bytes, 0);
  assert(
    receiverResult.completed?.bytes === totalBytes,
    `completed byte count: got ${receiverResult.completed?.bytes}, expected ${totalBytes}`,
  );
  assert(Object.keys(receiverResult.gaps).length === 0, `contiguity gaps ${JSON.stringify(receiverResult.gaps)}`);
  assert(receiverResult.unavailableCode === null, "no unavailable code");
  assert(hostResult.error === null, `host notice error: ${hostResult.error}`);

  await waitFor(
    async () => {
      const state = await hostState(host);
      return state && Object.keys(state.hashes).length === FILES.length;
    },
    15_000,
    "host hash calculation",
  );
  const hostFinal = await hostState(host);
  compareHashes(hostFinal.hashes, receiverResult.hashes, FILES, "TEST 1");
  for (const file of FILES) {
    const key = (file.relative_path ?? file.name).replace(/^\/+/, "");
    assert(
      receiverResult.sizes[key] === file.size_bytes,
      `size mismatch for ${key}: ${receiverResult.sizes[key]} !== ${file.size_bytes}`,
    );
  }

  assert(
    mockState.downloads.length === FILES.length,
    `expected ${FILES.length} download records, got ${mockState.downloads.length}`,
  );
  log(`  OK — ${FILES.length} files / ${totalBytes} bytes verified, ${mockState.downloads.length} download records`);

  await receiver.close();
  await host.close();
  await sleep(300);
}

async function testResumeAfterHostDisconnect() {
  log("TEST 2 — host disconnect mid-transfer, reconnect, automatic resume");
  await mockControl({ shareActive: false, requirePassword: false, resetDownloads: true });

  const receiver = await createPage(
    `${APP_ORIGIN}/tests/integration/receiver.html?files=large`,
  );
  await waitFor(
    async () => {
      const state = await receiverState(receiver);
      return state && state.signalStatus === "ready" && state.hostOnline === false;
    },
    15_000,
    "receiver ready with host offline",
  );

  const host = await createPage(`${APP_ORIGIN}/tests/integration/host.html`);
  await waitFor(
    async () => {
      const state = await hostState(host);
      return state && state.status === "ready" && state.localReady;
    },
    20_000,
    "host loaded while share is paused",
  );
  await sleep(250);
  const pausedHost = await hostState(host);
  assert(pausedHost.presenceOnline !== true, "paused share must not be hosted online");

  // Slow the host renderer slightly so the disconnect reliably lands mid-file.
  await host.cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await mockControl({ shareActive: true });
  await host.evaluate("window.__hostRefresh()");

  await waitFor(
    async () => {
      const state = await receiverState(receiver);
      return (
        state &&
        state.snapshot?.phase === "transferring" &&
        state.snapshot.transferredBytes > 1_500_000 &&
        !state.done
      );
    },
    30_000,
    "transfer to reach 1.5 MB before disconnect",
  );

  const beforeDrop = await receiverState(receiver);
  log(`  closing host at ${beforeDrop.snapshot.transferredBytes} bytes (attempt ${beforeDrop.snapshot.attempt})`);
  assert(!beforeDrop.done, "transfer completed before we could disconnect the host");

  await host.close();

  await waitFor(
    async () => {
      const state = await receiverState(receiver);
      return (
        state &&
        state.hostOnline === false &&
        (state.snapshot?.phase === "waiting-host" || state.snapshot?.phase === "reconnecting") &&
        !state.done
      );
    },
    20_000,
    "receiver to observe host offline after disconnect",
  ).catch(async () => {
    const state = await receiverState(receiver);
    throw new Error(
      `receiver did not observe outage: ${JSON.stringify({
        phase: state?.snapshot?.phase,
        hostOnline: state?.hostOnline,
        done: state?.done,
        error: state?.snapshot?.error,
        transferred: state?.snapshot?.transferredBytes,
      })}`,
    );
  });
  const offlineState = await receiverState(receiver);
  assert(
    (offlineState.snapshot?.transferredBytes ?? 0) < 48_000_000,
    "partial bytes should be < file size at outage",
  );

  const host2 = await createPage(`${APP_ORIGIN}/tests/integration/host.html`);
  await waitFor(
    async () => {
      const state = await hostState(host2);
      return state && state.ready;
    },
    20_000,
    "reconnected host engine ready",
  );

  await waitFor(
    async () => {
      const state = await receiverState(receiver);
      return state && state.done;
    },
    120_000,
    "resumed transfer completion",
  );

  const finalState = await receiverState(receiver);
  const host2State = await hostState(host2);
  assert(
    finalState.snapshot.phase === "completed",
    `resumed phase ${finalState.snapshot.phase} (${finalState.snapshot.error ?? ""})`,
  );
  assert(
    finalState.snapshot.attempt > beforeDrop.snapshot.attempt,
    `expected a new attempt after resume (${beforeDrop.snapshot.attempt} -> ${finalState.snapshot.attempt})`,
  );
  assert(Object.keys(finalState.gaps).length === 0, `contiguity gaps ${JSON.stringify(finalState.gaps)}`);
  assert(
    finalState.hashes["large.bin"] === host2State.hashes["large.bin"],
    "resumed large.bin hash mismatch",
  );
  assert(
    mockState.downloads.length === 1,
    `expected exactly 1 completed download record, got ${mockState.downloads.length}`,
  );
  log(
    `  OK — resumed from ${beforeDrop.snapshot.transferredBytes} bytes, finished as attempt ${finalState.snapshot.attempt}, hash verified`,
  );

  await receiver.close();
  await host2.close();
  await sleep(300);
}

async function testAuthAndPasswordGates() {
  log("TEST 3 — invalid host token, auth recovery, password gate");
  await mockControl({
    batchMode: false,
    shareActive: true,
    requirePassword: true,
    authValid: false,
    resetDownloads: true,
  });

  const receiver = await createPage(
    `${APP_ORIGIN}/tests/integration/receiver.html?files=small&password=droply-test-password`,
  );
  await waitFor(
    async () => {
      const state = await receiverState(receiver);
      return state && state.signalStatus === "ready" && state.hostOnline === false;
    },
    15_000,
    "password receiver waiting for offline host",
  );

  const host = await createPage(
    `${APP_ORIGIN}/tests/integration/host.html?token=gate-token`,
  );
  // Invalid-token sockets are closed and retried with backoff, so the status
  // cycles between auth-error/connecting/reconnecting. Give it a few seconds
  // and assert it never became a verified host.
  await sleep(3_000);
  const rejectedHost = await hostState(host);
  assert(rejectedHost, "host harness state missing");
  assert(rejectedHost.status !== "ready", `invalid token must not reach ready (status ${rejectedHost.status})`);
  assert(rejectedHost.presenceOnline !== true, "invalid token must never appear online");
  const stillOffline = await receiverState(receiver);
  assert(stillOffline.hostOnline === false, "receiver must still see host offline");
  log("  OK — invalid token cannot register as host");

  await mockControl({ authValid: true });
  await host.evaluate("window.__hostReconnect()");
  await waitFor(
    async () => {
      const state = await hostState(host);
      return state && state.ready;
    },
    25_000,
    "host to recover after fixing auth",
  );
  await waitFor(
    async () => {
      const state = await receiverState(receiver);
      return state && state.done;
    },
    30_000,
    "password-protected small file transfer",
  );
  const unlocked = await receiverState(receiver);
  assert(unlocked.snapshot.phase === "completed", `unlock phase ${unlocked.snapshot.phase}`);
  assert(unlocked.completed?.files === 1, "one file after unlock");
  assert(mockState.downloads.length === 1, `download count after unlock ${mockState.downloads.length}`);
  log("  OK — host recovered after auth fix; correct password transferred");

  const wrong = await createPage(
    `${APP_ORIGIN}/tests/integration/receiver.html?files=small&password=wrong-password`,
  );
  await waitFor(
    async () => {
      const state = await receiverState(wrong);
      return state && state.unavailableCode === "WRONG_PASSWORD";
    },
    30_000,
    "wrong-password rejection",
  );
  const wrongState = await receiverState(wrong);
  assert(wrongState.snapshot.phase === "error", `wrong-password phase ${wrongState.snapshot.phase}`);
  assert(
    mockState.downloads.length === 1,
    "wrong password must not record a download",
  );
  log("  OK — wrong password rejected with WRONG_PASSWORD and no download record");

  await receiver.close();
  await host.close();
  await wrong.close();
  await mockControl({ requirePassword: false });
  await sleep(300);
}

async function testLargeSelectionBatching() {
  log("TEST 4 — 520-file selection transferred in sequential batches");
  await mockControl({
    batchMode: true,
    shareActive: true,
    requirePassword: false,
    resetDownloads: true,
  });

  const receiver = await createPage(
    `${APP_ORIGIN}/tests/integration/receiver.html?batch=1`,
  );
  const host = await createPage(
    `${APP_ORIGIN}/tests/integration/host.html?batch=1`,
  );
  await waitFor(
    async () => {
      const state = await hostState(host);
      return state && state.ready;
    },
    30_000,
    "batch host ready",
  );

  await waitFor(
    async () => {
      const state = await receiverState(receiver);
      return state && state.done;
    },
    150_000,
    "520-file batched transfer completion",
  );

  const [receiverResult, hostResult] = await Promise.all([
    receiverState(receiver),
    hostState(host),
  ]);
  const totalBytes = BATCH_FILES.reduce((sum, file) => sum + file.size_bytes, 0);

  assert(
    receiverResult.snapshot.phase === "completed",
    `batch phase ${receiverResult.snapshot.phase} (${receiverResult.snapshot.error ?? ""})`,
  );
  assert(receiverResult.completed?.files === 520, `completed files ${receiverResult.completed?.files}`);
  assert(
    receiverResult.completed?.bytes === totalBytes,
    `completed bytes ${receiverResult.completed?.bytes} !== ${totalBytes}`,
  );
  assert(receiverResult.filesCompleted === 520, `filesCompleted ${receiverResult.filesCompleted}`);
  assert(
    receiverResult.snapshot.attempt >= 2,
    `expected at least 2 WebRTC attempts, got ${receiverResult.snapshot.attempt}`,
  );
  assert(
    Object.keys(receiverResult.gaps).length === 0,
    `contiguity gaps: ${JSON.stringify(Object.keys(receiverResult.gaps).slice(0, 5))}`,
  );
  assert(hostResult.error === null, `host notice error: ${hostResult.error}`);

  await waitFor(
    async () => {
      const state = await hostState(host);
      return state && Object.keys(state.hashes).length === BATCH_FILES.length;
    },
    20_000,
    "batch host hash calculation",
  );
  const hostFinal = await hostState(host);
  compareHashes(hostFinal.hashes, receiverResult.hashes, BATCH_FILES, "TEST 4");
  assert(
    Object.keys(receiverResult.hashes).length === 520,
    `received hash count ${Object.keys(receiverResult.hashes).length}`,
  );
  assert(
    mockState.downloads.length === 520,
    `expected 520 download records, got ${mockState.downloads.length}`,
  );
  log(
    `  OK — 520 files verified across ${receiverResult.snapshot.attempt} batched WebRTC sessions`,
  );

  await receiver.close();
  await host.close();
  await mockControl({ batchMode: false });
  await sleep(300);
}

async function testPublicPageUi() {
  log("TEST 5 — real /d/:slug public page download");
  await mockControl({
    batchMode: false,
    shareActive: true,
    requirePassword: false,
    authValid: true,
    resetDownloads: true,
  });

  const host = await createPage(`${APP_ORIGIN}/tests/integration/host.html`);
  await waitFor(
    async () => {
      const state = await hostState(host);
      return state && state.ready && state.presenceOnline === true;
    },
    25_000,
    "host online for public page test",
  );

  const page = await createPageWithScript(
    `${APP_ORIGIN}/d/integration-test`,
    FAKE_FS_SCRIPT,
  );
  await waitFor(
    async () => {
      return page.evaluate(`(() => {
        const text = document.body.innerText || "";
        return text.includes("Integration test share") && text.includes("Host online");
      })()`);
    },
    30_000,
    "public share page to render with host online",
  );

  const button = await waitFor(
    async () => {
      return page.evaluate(`(() => {
        const btn = Array.from(document.querySelectorAll("button")).find((item) =>
          (item.textContent || "").includes("Download 4 files"),
        );
        if (!btn) return null;
        return { disabled: Boolean(btn.disabled) };
      })()`);
    },
    20_000,
    "public Download button",
  );
  assert(button.disabled === false, "public Download button should be enabled");
  await page.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll("button")).find((item) =>
      (item.textContent || "").includes("Download 4 files"),
    );
    btn.click();
    return true;
  })()`);

  await waitFor(
    async () => {
      return page.evaluate(
        `(document.body.innerText || "").includes("Download complete")`,
      );
    },
    120_000,
    "public page completion panel",
  );

  const digest = await page.evaluate("window.__fakeFsDigest()");
  const actualHashes = {};
  const actualSizes = {};
  for (const [key, value] of Object.entries(digest ?? {})) {
    actualHashes[key] = value.hash;
    actualSizes[key] = value.size;
  }

  await waitFor(
    async () => {
      const state = await hostState(host);
      return state && Object.keys(state.hashes).length === FILES.length;
    },
    15_000,
    "public test host hashes",
  );
  const hostFinal = await hostState(host);
  compareHashes(hostFinal.hashes, actualHashes, FILES, "TEST 5");
  for (const file of FILES) {
    const key = (file.relative_path ?? file.name).replace(/^\/+/, "");
    assert(
      actualSizes[key] === file.size_bytes,
      `public UI size mismatch for ${key}: ${actualSizes[key]} !== ${file.size_bytes}`,
    );
  }
  assert(
    mockState.downloads.length === FILES.length,
    `public UI download records ${mockState.downloads.length}`,
  );
  assert(page.exceptions.length === 0, `public page exceptions: ${page.exceptions.join(" | ")}`);
  log("  OK — real public page rendered, clicked, downloaded and verified 4 files");

  await page.close();
  await host.close();
  await sleep(300);
}

function makeAuthedScript() {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const accessToken = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({
    sub: USER_ID,
    aud: "authenticated",
    role: "authenticated",
    exp: now + 3600,
    email: "tester@example.com",
  })}.sig`;
  const user = {
    id: USER_ID,
    aud: "authenticated",
    role: "authenticated",
    email: "tester@example.com",
    app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: {
      username: "integration-tester",
      full_name: "Integration Tester",
      display_name: "Integration Tester",
    },
    created_at: "2026-01-01T00:00:00.000Z",
  };
  const session = {
    access_token: accessToken,
    refresh_token: "mock-refresh-token",
    expires_at: now + 3600,
    expires_in: 3600,
    token_type: "bearer",
    user,
  };
  return `(() => {
    try {
      // Supabase storage key for http://127.0.0.1:<port> is sb-127-auth-token.
      localStorage.setItem("sb-127-auth-token", ${JSON.stringify(JSON.stringify(session))});
    } catch (error) {
      console.error("failed to seed session", error);
    }
  })();`;
}

async function testAuthenticatedPages() {
  log("TEST 6 — authenticated pages render with the live HostEngine");
  await mockControl({
    batchMode: false,
    shareActive: true,
    requirePassword: false,
    authValid: true,
  });

  const page = await createPageWithScript(`${APP_ORIGIN}/app`, makeAuthedScript());
  const routes = [
    ["/app", ["Integration Tester", "New share", "Integration test share"]],
    ["/app/shares", ["Every link, one place", "Integration test share"]],
    [`/app/shares/${SHARE_ID}`, ["Link & details", "small.bin"]],
    ["/app/settings", ["Hosting, storage & security", "Hosting connection"]],
    ["/app/profile", ["Your account", "Public page preview"]],
    ["/app/shares/new", ["Create a direct link"]],
  ];

  for (const [route, expectedTexts] of routes) {
    if (route !== "/app") {
      await page.cdp.send("Page.navigate", { url: `${APP_ORIGIN}${route}` });
    }
    await waitFor(
      async () =>
        page.evaluate(`(() => {
          try {
            if (location.pathname !== ${JSON.stringify(route)}) return false;
            const text = document.body.innerText || "";
            if (text.includes("DROPly needs configuration")) return false;
            return ${JSON.stringify(expectedTexts)}.every((item) => text.includes(item));
          } catch {
            return false;
          }
        })()`),
      25_000,
      `authenticated route ${route}`,
    );
    await sleep(350);
    assert(
      page.exceptions.length === 0,
      `page exceptions on ${route}: ${page.exceptions.join(" | ")}`,
    );
    log(`  OK — ${route}`);
  }

  const consoleErrors = page.consoleLogs.filter((line) => line.startsWith("[error]"));
  assert(
    consoleErrors.length === 0,
    `console errors on authenticated pages: ${consoleErrors.slice(0, 5).join(" | ")}`,
  );
  log("  OK — authenticated pages rendered without exceptions or console errors");

  // Do not leak the seeded session into later login-flow tests.
  await page.evaluate("localStorage.clear(); sessionStorage.clear();");
  await page.close();
  await sleep(300);
}

async function testEmailSignIn() {
  log("TEST 7 — email/password sign-in through the real login form");
  await mockControl({
    batchMode: false,
    shareActive: true,
    requirePassword: false,
    authValid: true,
    requireEmailConfirmation: true,
  });

  const page = await createPageWithScript(
    `${APP_ORIGIN}/login?next=/app/settings`,
    `(() => { try { localStorage.clear(); sessionStorage.clear(); } catch {} })();`,
  );

  const fillAndSubmit = (values) =>
    page.evaluate(`(() => {
      const setValue = (selector, value) => {
        const input = document.querySelector(selector);
        if (!input) throw new Error("missing input " + selector);
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          "value",
        ).set;
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      };
      ${values}
      const form = document.querySelector("form");
      if (!form) throw new Error("missing form");
      form.requestSubmit();
      return true;
    })()`);

  await waitFor(
    async () =>
      page.evaluate(`(() => {
        const text = document.body.innerText || "";
        return text.includes("Sign in to DROPly") && Boolean(document.querySelector("#email"));
      })()`),
    20_000,
    "email sign-in form",
  );

  // Wrong password surfaces a friendly error and does not navigate away.
  await fillAndSubmit(`
    setValue("#email", "tester@example.com");
    setValue("#password", "definitely-wrong");
  `);
  await waitFor(
    async () =>
      page.evaluate(`(() => (document.body.innerText || "").includes("Email or password is incorrect."))()`),
    20_000,
    "wrong-password error",
  );
  log("  OK — wrong password shows a clear error");

  await fillAndSubmit(`
    setValue("#email", "tester@example.com");
    setValue("#password", "droply-test-password");
  `);
  await waitFor(
    async () =>
      page.evaluate(`(() => {
        if (location.pathname !== "/app/settings") return false;
        return (document.body.innerText || "").includes("Hosting, storage & security");
      })()`),
    30_000,
    "redirect to /app/settings after sign-in",
  );
  assert(page.exceptions.length === 0, `login exceptions: ${page.exceptions.join(" | ")}`);
  log("  OK — valid credentials created a session and followed the next path");

  await page.close();
  await sleep(300);
}

async function testEmailSignUp() {
  log("TEST 8 — account creation asks for email confirmation");
  const page = await createPageWithScript(
    `${APP_ORIGIN}/login?next=/app`,
    `(() => { try { localStorage.clear(); sessionStorage.clear(); } catch {} })();`,
  );

  await waitFor(
    async () =>
      page.evaluate(`(() => (document.body.innerText || "").includes("Sign in to DROPly"))()`),
    20_000,
    "login page",
  );

  await page.evaluate(`(() => {
    const tab = Array.from(document.querySelectorAll("button")).find(
      (item) => (item.textContent || "").trim() === "Create account",
    );
    if (!tab) throw new Error("create account tab missing");
    tab.click();
    return true;
  })()`);

  await waitFor(
    async () =>
      page.evaluate(`(() => {
        const text = document.body.innerText || "";
        return text.includes("Create your account") && Boolean(document.querySelector("#display-name"));
      })()`),
    20_000,
    "signup form",
  );

  await mockControl({ requireEmailConfirmation: true, resetSignups: true });
  await page.evaluate(`(() => {
    const setValue = (selector, value) => {
      const input = document.querySelector(selector);
      if (!input) throw new Error("missing input " + selector);
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set;
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    setValue("#display-name", "New Sender");
    setValue("#email", "new-sender@example.com");
    setValue("#password", "a-strong-password");
    setValue("#confirm-password", "a-strong-password");
    document.querySelector("form").requestSubmit();
    return true;
  })()`);

  await waitFor(
    async () =>
      page.evaluate(`(() => {
        const text = document.body.innerText || "";
        return text.includes("Check your inbox") && text.includes("new-sender@example.com");
      })()`),
    20_000,
    "email confirmation notice",
  );

  const state = await (await fetch(`${MOCK_ORIGIN}/__control`)).json();
  const signup = state.signups.find((item) => item.email === "new-sender@example.com");
  assert(Boolean(signup), "signup request did not reach the auth endpoint");
  assert(
    signup.metadata.display_name === "New Sender",
    `signup metadata ${JSON.stringify(signup.metadata)}`,
  );
  assert(
    signup.metadata.username === "new-sender",
    `signup username ${signup.metadata.username}`,
  );
  assert(
    page.exceptions.length === 0,
    `signup exceptions: ${page.exceptions.join(" | ")}`,
  );
  log("  OK — signup stored the display name and showed the confirmation state");

  // With confirmation disabled (the recommended local setup), signup must log
  // the user straight in instead of showing the inbox screen.
  await page.evaluate(`(() => {
    const back = Array.from(document.querySelectorAll("button")).find(
      (item) => (item.textContent || "").includes("Back to sign in"),
    );
    if (!back) throw new Error("back button missing");
    back.click();
    return true;
  })()`);
  await waitFor(
    async () =>
      page.evaluate(`(() => Boolean(Array.from(document.querySelectorAll("button")).find(
        (item) => (item.textContent || "").trim() === "Create account",
      )))()`),
    10_000,
    "return to sign-in form",
  );
  await page.evaluate(`(() => {
    const tab = Array.from(document.querySelectorAll("button")).find(
      (item) => (item.textContent || "").trim() === "Create account",
    );
    if (!tab) throw new Error("create account tab missing");
    tab.click();
    return true;
  })()`);
  await waitFor(
    async () =>
      page.evaluate(`(() => Boolean(document.querySelector("#display-name")))()`),
    10_000,
    "signup form after returning",
  );
  await mockControl({ requireEmailConfirmation: false });
  await page.evaluate(`(() => {
    const setValue = (selector, value) => {
      const input = document.querySelector(selector);
      if (!input) throw new Error("missing input " + selector);
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set;
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    setValue("#display-name", "Instant Sender");
    setValue("#email", "instant@example.com");
    setValue("#password", "a-strong-password");
    setValue("#confirm-password", "a-strong-password");
    document.querySelector("form").requestSubmit();
    return true;
  })()`);
  await waitFor(
    async () =>
      page.evaluate(`(() => {
        if (location.pathname !== "/app") return false;
        return (document.body.innerText || "").includes("OVERVIEW");
      })()`),
    30_000,
    "immediate session after signup without email confirmation",
  );
  log("  OK — signup without confirmation signs the user in immediately");

  await page.close();
  await sleep(300);
}

async function testAuthFallbackRecovery() {
  log("TEST 9 — an auth result landing on the Site URL root is forwarded to the callback");
  const page = await createPageWithScript(
    `${APP_ORIGIN}/?code=fake-code`,
    `(() => { try { localStorage.clear(); sessionStorage.clear(); } catch {} })();`,
  );

  await waitFor(
    async () =>
      page.evaluate(`(() => {
        if (location.pathname !== "/auth/callback") return false;
        return (document.body.innerText || "").includes("Link could not be verified");
      })()`),
    20_000,
    "auth fallback redirect to /auth/callback",
  );

  const result = await page.evaluate(`(() => ({
    pathname: location.pathname,
    search: location.search,
  }))()`);
  assert(result.pathname === "/auth/callback", `pathname ${result.pathname}`);
  assert(result.search.includes("code=fake-code"), `search ${result.search}`);
  log("  OK — code preserved and forwarded to the callback error screen");

  await page.close();
  await sleep(300);
}

/* ───────────────────────────── main ───────────────────────────── */

async function cleanup() {
  for (const page of pages) {
    try {
      await page.close();
    } catch {
      /* ignore */
    }
  }
  if (browser) {
    try {
      await browser.send("Browser.close");
    } catch {
      /* ignore */
    }
    browser.close();
  }
  stopProcess(chromeProcess);
  stopProcess(viteProcess);
  stopProcess(signalProcess);
  for (const { child } of children) stopProcess(child);
  if (mockServer) {
    await new Promise((resolve) => mockServer.close(resolve));
  }
  if (chromeProcess) {
    try {
      chromeProcess.kill();
    } catch {
      /* ignore */
    }
  }
  // Best-effort profile cleanup (Chrome may hold files briefly).
  if (globalThis.__profileDir) {
    try {
      fs.rmSync(globalThis.__profileDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
  if (envBackup !== null) {
    try {
      fs.writeFileSync(envLocalPath, envBackup);
    } catch {
      /* ignore */
    }
  } else {
    try {
      fs.rmSync(envLocalPath, { force: true });
    } catch {
      /* ignore */
    }
  }
}

async function main() {
  if (!fs.existsSync(CHROME)) {
    throw new Error(`Chrome not found at ${CHROME}. Set CHROME_PATH.`);
  }

  // Temporary frontend env pointing at the mock backend.
  envBackup = fs.existsSync(envLocalPath)
    ? fs.readFileSync(envLocalPath, "utf8")
    : null;
  fs.writeFileSync(
    envLocalPath,
    [
      `VITE_SUPABASE_URL=${MOCK_ORIGIN}`,
      "VITE_SUPABASE_ANON_KEY=test-anon-key-012345678901234567890",
      `VITE_SIGNALING_URL=${SIGNAL_ORIGIN}`,
      "",
    ].join("\n"),
  );

  mockServer = await startMockSupabase(MOCK_PORT);
  log("mock Supabase ready");

  signalProcess = startProcess(
    "signal",
    process.execPath,
    ["--import", "tsx", "server/src/index.ts"],
    {
      env: {
        PORT: String(SIGNAL_PORT),
        NODE_ENV: "test",
        SUPABASE_URL: MOCK_ORIGIN,
        SUPABASE_ANON_KEY: "test-anon-key-012345678901234567890",
        ALLOWED_ORIGINS: APP_ORIGIN,
        PRESENCE_CACHE_MS: "0",
      },
    },
  ).child;
  await fetchOk(`http://127.0.0.1:${SIGNAL_PORT}/health`);
  log("signaling server ready");

  viteProcess = startProcess(
    "vite",
    process.execPath,
    ["node_modules/vite/bin/vite.js", "--port", String(APP_PORT), "--strictPort", "--host", "127.0.0.1"],
  ).child;
  await fetchOk(`${APP_ORIGIN}/`);
  log("vite dev server ready");

  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "droply-chrome-"));
  globalThis.__profileDir = profileDir;
  chromeProcess = startProcess("chrome", CHROME, [
    "--headless=new",
    `--remote-debugging-port=${CDP_PORT}`,
    "--remote-allow-origins=*",
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--disable-features=WebRtcHideLocalIpsWithMdns",
    "--autoplay-policy=no-user-gesture-required",
    "about:blank",
  ]).child;

  const versionInfo = await waitFor(
    async () => {
      try {
        const response = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
        if (!response.ok) return null;
        return response.json();
      } catch {
        return null;
      }
    },
    15_000,
    "Chrome DevTools endpoint",
  );
  browser = new CdpConnection(versionInfo.webSocketDebuggerUrl);
  await browser.connect();
  log("Chrome ready");

  await testNormalTransfer();
  await testResumeAfterHostDisconnect();
  await testAuthAndPasswordGates();
  await testLargeSelectionBatching();
  await testPublicPageUi();
  await testAuthenticatedPages();
  await testEmailSignIn();
  await testEmailSignUp();
  await testAuthFallbackRecovery();

  log("ALL TESTS PASSED");
}

let failed = false;
main()
  .catch((error) => {
    failed = true;
    console.error("\n[test] FAILED:", error?.stack ?? error);
    for (const page of pages) {
      if (page.exceptions.length > 0) {
        console.error("Page exceptions:", page.exceptions.slice(-5));
      }
      const logs = page.consoleLogs.filter((line) => !line.startsWith("[log]"));
      if (logs.length > 0) {
        console.error("Page console (last 15):", logs.slice(-15));
      }
    }
    for (const { name, logs } of children) {
      if (logs.length > 0) {
        console.error(`--- ${name} logs ---`);
        console.error(logs.slice(-25).join("").slice(-4000));
      }
    }
  })
  .finally(async () => {
    await cleanup();
    process.exit(failed ? 1 : 0);
  });
