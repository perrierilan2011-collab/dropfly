/** Shared fixed identifiers and metadata for the browser integration test. */

export const USER_ID = "22222222-2222-4222-8222-222222222222";
export const SHARE_ID = "11111111-1111-4111-8111-111111111111";
export const BATCH_SHARE_ID = "33333333-3333-4333-8333-333333333333";

export interface FixtureFile {
  id: string;
  name: string;
  relativePath: string | null;
  size: number;
  mime: string;
}

export const FILES: FixtureFile[] = [
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
    name: "small.bin",
    relativePath: null,
    size: 1_500_000,
    mime: "application/octet-stream",
  },
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
    name: "medium.bin",
    relativePath: "docs/medium.bin",
    size: 8_000_000,
    mime: "application/octet-stream",
  },
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
    name: "empty.txt",
    relativePath: "docs/empty.txt",
    size: 0,
    mime: "text/plain",
  },
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4",
    name: "large.bin",
    relativePath: "large.bin",
    size: 48_000_000,
    mime: "application/octet-stream",
  },
];

export const OWNER_NAME = "Integration Tester";

/** 520 tiny files exercise the 500-files-per-WebRTC-session batch boundary. */
export const BATCH_FILES: FixtureFile[] = Array.from({ length: 520 }, (_, index) => ({
  id: `bbbbbbbb-bbbb-4bbb-8bbb-${index.toString(16).padStart(12, "0")}`,
  name: `file-${String(index).padStart(4, "0")}.bin`,
  relativePath: `batch/file-${String(index).padStart(4, "0")}.bin`,
  size: 100 + (index % 7),
  mime: "application/octet-stream",
}));

export function fileKey(file: FixtureFile): string {
  const path = file.relativePath ?? file.name;
  return path.replace(/^\/+/, "");
}

export function makeBytes(size: number, seed: number): Uint8Array {
  const data = new Uint8Array(size);
  let value = (seed * 2654435761) >>> 0;
  for (let index = 0; index < size; index += 1) {
    value = (value * 1664525 + 1013904223) >>> 0;
    data[index] = value >>> 24;
  }
  return data;
}

export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const buffer =
    data instanceof Uint8Array
      ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
      : data;
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
