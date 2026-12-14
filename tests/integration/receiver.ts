import { env } from "@/lib/env";
import type { PublicShare } from "@/lib/database.types";
import { ReceiverTransfer, type TransferSnapshot } from "@/lib/receiver-transfer";
import { SignalingClient, type SignalingStatus } from "@/lib/signaling";
import {
  BATCH_FILES,
  BATCH_SHARE_ID,
  FILES,
  SHARE_ID,
  fileKey,
  sha256Hex,
} from "./fixtures";

type ChunkMap = Map<number, Uint8Array>;
const committed = new Map<string, ChunkMap>();

function getStore(key: string): ChunkMap {
  let store = committed.get(key);
  if (!store) {
    store = new Map();
    committed.set(key, store);
  }
  return store;
}

function makeFileHandle(key: string, name: string): FileSystemFileHandle {
  return {
    kind: "file",
    name,
    async createWritable(options?: { keepExistingData?: boolean }) {
      const staged: ChunkMap = new Map();
      if (options?.keepExistingData) {
        for (const [position, bytes] of getStore(key)) {
          staged.set(position, new Uint8Array(bytes));
        }
      }
      let closed = false;
      return {
        async write(chunk: {
          type?: string;
          data?: Uint8Array | ArrayBuffer | ArrayBufferView;
          position?: number;
        }) {
          if (closed) throw new Error("writable already closed");
          if (chunk?.type !== "write") return;
          let bytes: Uint8Array;
          if (chunk.data instanceof Uint8Array) {
            bytes = new Uint8Array(chunk.data);
          } else if (chunk.data instanceof ArrayBuffer) {
            bytes = new Uint8Array(chunk.data.slice(0));
          } else if (chunk.data && ArrayBuffer.isView(chunk.data)) {
            bytes = new Uint8Array(
              chunk.data.buffer.slice(
                chunk.data.byteOffset,
                chunk.data.byteOffset + chunk.data.byteLength,
              ),
            );
          } else {
            throw new Error("unsupported write payload");
          }
          const position = typeof chunk.position === "number" ? chunk.position : 0;
          staged.set(position, bytes);
        },
        async truncate(size: number) {
          for (const position of Array.from(staged.keys())) {
            if (position >= size) staged.delete(position);
          }
        },
        async close() {
          if (closed) return;
          closed = true;
          committed.set(key, staged);
        },
        async abort() {
          closed = true;
        },
      };
    },
  } as unknown as FileSystemFileHandle;
}

function makeDirHandle(prefix = ""): FileSystemDirectoryHandle {
  return {
    kind: "directory",
    name: "downloads",
    async getDirectoryHandle(name: string) {
      return makeDirHandle(`${prefix}/${name}`);
    },
    async getFileHandle(name: string) {
      const key = `${prefix}/${name}`.replace(/^\/+/, "");
      return makeFileHandle(key, name);
    },
  } as unknown as FileSystemDirectoryHandle;
}

type ReceiverTestState = {
  snapshot: TransferSnapshot | null;
  signalStatus: SignalingStatus;
  hostOnline: boolean | null;
  completed: { files: number; bytes: number } | null;
  filesCompleted: number;
  error: string | null;
  unavailableCode: string | null;
  hashes: Record<string, string>;
  sizes: Record<string, number>;
  gaps: Record<string, string[]>;
  done: boolean;
};

const state: ReceiverTestState = {
  snapshot: null,
  signalStatus: "idle",
  hostOnline: null,
  completed: null,
  filesCompleted: 0,
  error: null,
  unavailableCode: null,
  hashes: {},
  sizes: {},
  gaps: {},
  done: false,
};

(window as unknown as { __receiver: ReceiverTestState }).__receiver = state;

async function computeResults(): Promise<void> {
  for (const [key, store] of committed) {
    const chunks = Array.from(store.entries()).sort((a, b) => a[0] - b[0]);
    let expected = 0;
    const gaps: string[] = [];
    let total = 0;
    for (const [position, bytes] of chunks) {
      if (position !== expected) {
        gaps.push(`expected ${expected}, got ${position}`);
      }
      expected = position + bytes.byteLength;
      total += bytes.byteLength;
    }
    const merged = new Uint8Array(total);
    let cursor = 0;
    for (const [, bytes] of chunks) {
      merged.set(bytes, cursor);
      cursor += bytes.byteLength;
    }
    if (chunks.length === 0) {
      // zero-byte file
    }
    state.hashes[key] = await sha256Hex(merged);
    state.sizes[key] = total;
    if (gaps.length > 0) state.gaps[key] = gaps;
  }
}

async function main(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const selection = params.get("files") ?? "all";
  const password = params.get("password");
  const batchMode = params.get("batch") === "1";
  const activeShareId = batchMode ? BATCH_SHARE_ID : SHARE_ID;
  const activeFixtures = batchMode ? BATCH_FILES : FILES;
  const chosen =
    selection === "large"
      ? activeFixtures.filter((file) => file.name === "large.bin")
      : selection === "small"
        ? activeFixtures.filter((file) => file.name === "small.bin")
        : activeFixtures;

  const files = chosen.map((file, index) => ({
    id: file.id,
    name: file.name,
    relative_path: file.relativePath,
    size_bytes: file.size,
    mime_type: file.mime,
    position: index,
  }));

  const share: PublicShare = {
    id: activeShareId,
    name: "Integration test share",
    slug: "integration-test",
    created_at: "2026-01-01T00:00:00.000Z",
    expires_at: null,
    is_active: true,
    expired: false,
    download_count: 0,
    file_count: files.length,
    total_size: files.reduce((sum, file) => sum + file.size_bytes, 0),
    requires_password: false,
    locked: false,
    owner: { display_name: "Integration Tester", avatar_url: null },
    files,
  };

  const signal = new SignalingClient({ url: env.signalingUrl });
  signal.onStatus((status) => {
    state.signalStatus = status;
    if (status !== "ready") state.hostOnline = null;
  });
  signal.onMessage((message) => {
    if (message.type === "presence" && message.shareId === activeShareId) {
      state.hostOnline = message.online;
    }
  });
  signal.watch(activeShareId);
  signal.connect();

  const job = new ReceiverTransfer({
    share,
    fileIds: files.map((file) => file.id),
    password,
    signaling: signal,
    destination: {
      kind: "directory",
      handle: makeDirHandle(),
      preservePaths: true,
    },
    onUpdate: (snapshot) => {
      state.snapshot = snapshot;
    },
    onFileComplete: () => {
      state.filesCompleted += 1;
    },
    onUnavailable: (code) => {
      state.unavailableCode = code;
    },
    onComplete: (summary) => {
      state.completed = summary;
      void computeResults()
        .catch((error: unknown) => {
          state.error = error instanceof Error ? error.message : String(error);
        })
        .finally(() => {
          state.done = true;
        });
    },
  });

  job.start();
}

void main().catch((error: unknown) => {
  state.error = error instanceof Error ? error.message : String(error);
  state.done = true;
});
