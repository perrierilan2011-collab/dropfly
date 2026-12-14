import { HostEngine } from "@/lib/host-engine";
import { localFileFromFile, type LocalFile } from "@/lib/local-files";
import {
  BATCH_FILES,
  BATCH_SHARE_ID,
  FILES,
  SHARE_ID,
  USER_ID,
  fileKey,
  makeBytes,
  sha256Hex,
} from "./fixtures";

type HostTestState = {
  shareId: string;
  ready: boolean;
  error: string | null;
  snapshot: unknown;
  hashes: Record<string, string>;
  localIds: string[];
};

const params = new URLSearchParams(window.location.search);
const batchMode = params.get("batch") === "1";
const token = params.get("token") ?? "host-token";
const activeShareId = batchMode ? BATCH_SHARE_ID : SHARE_ID;
const activeFixtures = batchMode ? BATCH_FILES : FILES;

const state: HostTestState = {
  shareId: activeShareId,
  ready: false,
  error: null,
  snapshot: null,
  hashes: {},
  localIds: [],
};

(window as unknown as { __host: HostTestState }).__host = state;

async function main(): Promise<void> {
  const localFiles: LocalFile[] = [];
  for (let index = 0; index < activeFixtures.length; index += 1) {
    const fixture = activeFixtures[index]!;
    const bytes = makeBytes(fixture.size, index + 7);
    const file = new File([bytes], fixture.name, { type: fixture.mime });
    localFiles.push(
      localFileFromFile(file, {
        id: fixture.id,
        relativePath: fixture.relativePath,
      }),
    );
  }

  state.localIds = localFiles.map((file) => file.id);

  void Promise.all(
    localFiles.map(async (file, index) => {
      const fixture = activeFixtures[index]!;
      state.hashes[fileKey(fixture)] = await sha256Hex(
        new Uint8Array(await file.blob!.arrayBuffer()),
      );
    }),
  );

  const engine = new HostEngine({
    userId: USER_ID,
    getToken: async () => token,
    onChange: (snapshot) => {
      state.snapshot = snapshot;
      state.ready =
        snapshot.status === "ready" &&
        snapshot.local[activeShareId]?.ready === true &&
        snapshot.shares.some((share) => share.id === activeShareId);
    },
    onNotice: (notice) => {
      if (notice.tone === "error") state.error = notice.message;
    },
  });

  (window as unknown as { __hostRefresh: () => Promise<void> }).__hostRefresh =
    () => engine.refresh();
  (window as unknown as { __hostReconnect: () => void }).__hostReconnect =
    () => engine.reconnect();

  engine.start();
  await engine.attachLocalFiles(activeShareId, localFiles, false);
}

void main().catch((error: unknown) => {
  state.error = error instanceof Error ? error.message : String(error);
});
