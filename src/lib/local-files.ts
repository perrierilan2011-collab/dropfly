import { cleanRelativePath, randomId, safeFileName } from "./utils";
import type { CreateShareFileInput } from "./database.types";

/* ───────────────────────────── types ───────────────────────────── */

export type LocalFileSource = "handle" | "blob";

export interface LocalFile {
  id: string;
  name: string;
  relativePath: string | null;
  size: number;
  type: string;
  source: LocalFileSource;
  /** Present for files selected through a regular <input> or drag/drop fallback. */
  blob?: Blob;
  /** Present for files selected through the File System Access API. */
  handle?: FileSystemFileHandle;
  needsPermission?: boolean;
}

interface StoredFile {
  id: string;
  name: string;
  relativePath: string | null;
  size: number;
  type: string;
  handle?: FileSystemFileHandle;
  blob?: Blob;
}

interface StoredBundle {
  shareId: string;
  files: StoredFile[];
  persistedAt: number;
}

export interface LocalVerifyResult {
  ok: boolean;
  needsPermission?: boolean;
  changed?: boolean;
  reason?: string;
}

type PermissionDescriptor = { mode?: "read" | "readwrite" };
interface PermissibleFileHandle extends FileSystemFileHandle {
  queryPermission?: (descriptor?: PermissionDescriptor) => Promise<PermissionState>;
  requestPermission?: (descriptor?: PermissionDescriptor) => Promise<PermissionState>;
}
interface DirectoryValuesHandle extends FileSystemDirectoryHandle {
  values(): AsyncIterableIterator<FileSystemHandle>;
}
interface PickerWindow extends Window {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    excludeAcceptAllOption?: boolean;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<FileSystemFileHandle[]>;
  showDirectoryPicker?: (options?: {
    mode?: "read" | "readwrite";
    id?: string;
  }) => Promise<FileSystemDirectoryHandle>;
}
interface HandleCapableDataTransferItem {
  kind: string;
  getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
  webkitGetAsEntry?: () => LegacyEntry | null;
  getAsFile: () => File | null;
}

interface LegacyEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (
    success: (file: File) => void,
    error?: (error: DOMException) => void,
  ) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: LegacyEntry[]) => void,
      error?: (error: DOMException) => void,
    ) => void;
  };
}

const DB_NAME = "droply-local";
const DB_VERSION = 1;
const BUNDLE_STORE = "bundles";
const MAX_FILES_PER_SHARE = 10_000;

let dbPromise: Promise<IDBDatabase> | null = null;

/* ───────────────────────────── IndexedDB ───────────────────────────── */

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("This browser does not support local file storage."));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(BUNDLE_STORE)) {
        db.createObjectStore(BUNDLE_STORE, { keyPath: "shareId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open local storage."));
    request.onblocked = () =>
      reject(new Error("Local storage is blocked by another tab."));
  });

  return dbPromise;
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Local storage transaction failed."));
    tx.onabort = () => reject(tx.error ?? new Error("Local storage transaction aborted."));
  });
}

/**
 * Persist the file references for a share locally (handles or blobs).
 * This is what allows a share link to come back online automatically after a
 * browser restart, without ever uploading file bytes to a server.
 * Throws if the browser quota is exceeded.
 */
export async function saveBundle(shareId: string, files: LocalFile[]): Promise<void> {
  const db = await openDatabase();
  const stored: StoredFile[] = files.map((file) => ({
    id: file.id,
    name: file.name,
    relativePath: file.relativePath,
    size: file.size,
    type: file.type,
    ...(file.handle ? { handle: file.handle } : {}),
    ...(file.blob ? { blob: file.blob } : {}),
  }));

  const bundle: StoredBundle = {
    shareId,
    files: stored,
    persistedAt: Date.now(),
  };

  const tx = db.transaction(BUNDLE_STORE, "readwrite");
  tx.objectStore(BUNDLE_STORE).put(bundle);
  await transactionDone(tx);
}

export async function loadBundle(shareId: string): Promise<LocalFile[] | null> {
  try {
    const db = await openDatabase();
    const tx = db.transaction(BUNDLE_STORE, "readonly");
    const request = tx.objectStore(BUNDLE_STORE).get(shareId);
    const result = await new Promise<StoredBundle | undefined>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as StoredBundle | undefined);
      request.onerror = () =>
        reject(request.error ?? new Error("Could not read local files."));
    });
    await transactionDone(tx);

    if (!result || !Array.isArray(result.files)) return null;

    return result.files.map((file) => ({
      id: file.id,
      name: file.name,
      relativePath: file.relativePath ?? null,
      size: Number(file.size),
      type: file.type || "application/octet-stream",
      source: file.handle ? "handle" : "blob",
      ...(file.handle ? { handle: file.handle } : {}),
      ...(file.blob ? { blob: file.blob } : {}),
    }));
  } catch {
    return null;
  }
}

export async function deleteBundle(shareId: string): Promise<void> {
  try {
    const db = await openDatabase();
    const tx = db.transaction(BUNDLE_STORE, "readwrite");
    tx.objectStore(BUNDLE_STORE).delete(shareId);
    await transactionDone(tx);
  } catch {
    /* local cleanup is best-effort */
  }
}

export async function deleteBundles(shareIds: string[]): Promise<void> {
  if (shareIds.length === 0) return;
  try {
    const db = await openDatabase();
    const tx = db.transaction(BUNDLE_STORE, "readwrite");
    const store = tx.objectStore(BUNDLE_STORE);
    for (const shareId of shareIds) store.delete(shareId);
    await transactionDone(tx);
  } catch {
    /* best-effort */
  }
}

export async function clearAllBundles(): Promise<void> {
  try {
    const db = await openDatabase();
    const tx = db.transaction(BUNDLE_STORE, "readwrite");
    tx.objectStore(BUNDLE_STORE).clear();
    await transactionDone(tx);
  } catch {
    /* best-effort */
  }
}

export async function getStorageEstimate(): Promise<{
  usage: number;
  quota: number;
} | null> {
  if (!navigator.storage?.estimate) return null;
  try {
    const estimate = await navigator.storage.estimate();
    return {
      usage: Number(estimate.usage ?? 0),
      quota: Number(estimate.quota ?? 0),
    };
  } catch {
    return null;
  }
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (!navigator.storage?.persist) return false;
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

/* ───────────────────────────── file construction ───────────────────────────── */

function normalizedRelativePath(path: string | null | undefined): string | null {
  const cleaned = cleanRelativePath(path);
  if (cleaned && cleaned.length > 2048) return cleaned.slice(0, 2048);
  return cleaned;
}

export function localFileFromFile(
  file: File,
  options: { id?: string; relativePath?: string | null } = {},
): LocalFile {
  const relativePath =
    normalizedRelativePath(options.relativePath) ??
    normalizedRelativePath(file.webkitRelativePath) ??
    null;

  return {
    id: options.id ?? randomId(),
    name: safeFileName(file.name),
    relativePath,
    size: file.size,
    type: file.type || "application/octet-stream",
    source: "blob",
    blob: file,
  };
}

export function filesToLocalFiles(files: FileList | File[]): LocalFile[] {
  const list = Array.from(files);
  if (list.length > MAX_FILES_PER_SHARE) {
    throw new Error(`A share can contain at most ${MAX_FILES_PER_SHARE.toLocaleString()} files.`);
  }
  return list.map((file) => localFileFromFile(file));
}

export async function localFileFromHandle(
  handle: FileSystemFileHandle,
  options: { id?: string; relativePath?: string | null } = {},
): Promise<LocalFile> {
  const file = await handle.getFile();
  return {
    id: options.id ?? randomId(),
    name: safeFileName(file.name || handle.name),
    relativePath: normalizedRelativePath(options.relativePath),
    size: file.size,
    type: file.type || "application/octet-stream",
    source: "handle",
    handle,
  };
}

export function supportsFileSystemAccess(): boolean {
  return typeof window !== "undefined" && "showOpenFilePicker" in window;
}

export function supportsDirectoryPicker(): boolean {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

/* ───────────────────────────── pickers ───────────────────────────── */

export async function pickFilesWithHandles(): Promise<LocalFile[]> {
  const picker = (window as PickerWindow).showOpenFilePicker;
  if (!picker) return [];

  try {
    const handles = await picker({ multiple: true });
    const files: LocalFile[] = [];
    for (const handle of handles) {
      files.push(await localFileFromHandle(handle));
    }
    return files;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return [];
    throw error;
  }
}

async function collectDirectoryHandle(
  directory: FileSystemDirectoryHandle,
  prefix: string,
): Promise<LocalFile[]> {
  const files: LocalFile[] = [];
  const values = (directory as DirectoryValuesHandle).values;
  if (typeof values !== "function") {
    throw new Error("This browser cannot read folders. Select files instead.");
  }

  for await (const handle of (directory as DirectoryValuesHandle).values()) {
    if (handle.kind === "file") {
      const relativePath = `${prefix}/${handle.name}`;
      files.push(
        await localFileFromHandle(handle as FileSystemFileHandle, {
          relativePath,
        }),
      );
      if (files.length > MAX_FILES_PER_SHARE) {
        throw new Error(
          `A share can contain at most ${MAX_FILES_PER_SHARE.toLocaleString()} files.`,
        );
      }
    } else if (handle.kind === "directory") {
      const nested = await collectDirectoryHandle(
        handle as FileSystemDirectoryHandle,
        `${prefix}/${handle.name}`,
      );
      files.push(...nested);
    }
  }

  return files;
}

export async function pickDirectoryWithHandles(): Promise<LocalFile[]> {
  const picker = (window as PickerWindow).showDirectoryPicker;
  if (!picker) return [];

  try {
    const directory = await picker({ mode: "read" });
    return await collectDirectoryHandle(directory, directory.name);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return [];
    throw error;
  }
}

/* ───────────────────────────── drag & drop ───────────────────────────── */

function readLegacyFile(entry: LegacyEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    if (!entry.file) {
      reject(new Error("Could not read dropped file."));
      return;
    }
    entry.file(resolve, reject);
  });
}

async function collectLegacyEntry(entry: LegacyEntry): Promise<LocalFile[]> {
  if (entry.isFile) {
    const file = await readLegacyFile(entry);
    return [localFileFromFile(file, { relativePath: entry.fullPath.replace(/^\/+/, "") })];
  }

  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const files: LocalFile[] = [];
    // readEntries returns batches; keep reading until an empty batch.
    for (;;) {
      const entries = await new Promise<LegacyEntry[]>((resolve, reject) => {
        reader.readEntries(resolve, reject);
      });
      if (entries.length === 0) break;
      for (const child of entries) {
        files.push(...(await collectLegacyEntry(child)));
      }
      if (files.length > MAX_FILES_PER_SHARE) {
        throw new Error(
          `A share can contain at most ${MAX_FILES_PER_SHARE.toLocaleString()} files.`,
        );
      }
    }
    return files;
  }

  return [];
}

export async function localFilesFromDataTransfer(
  dataTransfer: DataTransfer,
): Promise<LocalFile[]> {
  const items = Array.from(dataTransfer.items).filter((item) => item.kind === "file");
  if (items.length === 0) {
    return filesToLocalFiles(Array.from(dataTransfer.files));
  }

  const files: LocalFile[] = [];

  for (const item of items) {
    const handleItem = item as unknown as HandleCapableDataTransferItem;
    let handled = false;

    if (typeof handleItem.getAsFileSystemHandle === "function") {
      try {
        const handle = await handleItem.getAsFileSystemHandle();
        if (handle?.kind === "file") {
          files.push(await localFileFromHandle(handle as FileSystemFileHandle));
          handled = true;
        } else if (handle?.kind === "directory") {
          files.push(
            ...(await collectDirectoryHandle(
              handle as FileSystemDirectoryHandle,
              handle.name,
            )),
          );
          handled = true;
        }
      } catch {
        /* fall back to legacy entry / File */
      }
    }

    if (!handled) {
      const entry =
        typeof handleItem.webkitGetAsEntry === "function"
          ? handleItem.webkitGetAsEntry()
          : null;
      if (entry) {
        try {
          const legacyFiles = await collectLegacyEntry(entry);
          if (legacyFiles.length > 0) {
            files.push(...legacyFiles);
            handled = true;
          }
        } catch {
          /* fall back to File */
        }
      }
    }

    if (!handled) {
      const file = item.getAsFile();
      if (file) files.push(localFileFromFile(file));
    }
  }

  // De-duplicate accidental duplicates while preserving order.
  const seen = new Set<string>();
  const unique = files.filter((file) => {
    const key = `${file.relativePath ?? ""}|${file.name}|${file.size}|${file.type}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  if (unique.length > MAX_FILES_PER_SHARE) {
    throw new Error(
      `A share can contain at most ${MAX_FILES_PER_SHARE.toLocaleString()} files.`,
    );
  }

  return unique;
}

/* ───────────────────────────── verification & permissions ───────────────────────────── */

function permissible(handle: FileSystemFileHandle): PermissibleFileHandle {
  return handle as PermissibleFileHandle;
}

async function queryHandlePermission(
  handle: FileSystemFileHandle,
): Promise<PermissionState> {
  const fn = permissible(handle).queryPermission;
  if (!fn) return "granted";
  try {
    return await fn.call(handle, { mode: "read" });
  } catch {
    return "denied";
  }
}

/**
 * Check that the local file is still readable and still matches the metadata
 * that recipients were told about. Never touches the network.
 */
export async function verifyLocalFile(file: LocalFile): Promise<LocalVerifyResult> {
  if (file.blob) {
    if (file.blob.size !== file.size) {
      return { ok: false, changed: true, reason: "The local file changed size." };
    }
    return { ok: true };
  }

  if (!file.handle) {
    return { ok: false, reason: "The local file is missing." };
  }

  const permission = await queryHandlePermission(file.handle);
  if (permission === "denied") {
    return {
      ok: false,
      reason: "Access to the local file was denied. Re-authorize it to go online.",
    };
  }
  if (permission !== "granted") {
    return {
      ok: false,
      needsPermission: true,
      reason: "The browser needs permission to read the local file again.",
    };
  }

  try {
    const diskFile = await file.handle.getFile();
    if (diskFile.size !== file.size) {
      return {
        ok: false,
        changed: true,
        reason: "The file on disk changed since the share was created.",
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      reason: "The browser could not read the local file.",
    };
  }
}

/** Must be called from a user gesture (button click). */
export async function requestFileAccess(file: LocalFile): Promise<LocalVerifyResult> {
  if (!file.handle) return verifyLocalFile(file);
  const fn = permissible(file.handle).requestPermission;
  if (fn) {
    try {
      const permission = await fn.call(file.handle, { mode: "read" });
      if (permission !== "granted") {
        return {
          ok: false,
          reason: "Permission was not granted. The share stays offline.",
        };
      }
    } catch {
      return {
        ok: false,
        reason: "Could not request file permission from the browser.",
      };
    }
  }
  return verifyLocalFile(file);
}

/** Read a local file's bytes. Never sends them anywhere but the DataChannel. */
export async function getLocalFileBlob(file: LocalFile): Promise<Blob> {
  if (file.blob) {
    if (file.blob.size !== file.size) {
      throw new Error(`The local file "${file.name}" changed.`);
    }
    return file.blob;
  }

  if (!file.handle) {
    throw new Error(`The local file "${file.name}" is no longer available.`);
  }

  const permission = await queryHandlePermission(file.handle);
  if (permission !== "granted") {
    throw new Error(`Permission to read "${file.name}" was not granted.`);
  }

  const diskFile = await file.handle.getFile();
  if (diskFile.size !== file.size) {
    throw new Error(`The local file "${file.name}" changed since the share was created.`);
  }
  return diskFile;
}

export async function filesAreAvailable(files: LocalFile[]): Promise<{
  available: boolean;
  needsPermission: boolean;
  issues: string[];
  missingIds: string[];
}> {
  const issues: string[] = [];
  const missingIds: string[] = [];
  let needsPermission = false;

  for (const file of files) {
    const result = await verifyLocalFile(file);
    if (!result.ok) {
      issues.push(`${file.name}: ${result.reason ?? "unavailable"}`);
      missingIds.push(file.id);
      if (result.needsPermission) needsPermission = true;
    }
  }

  return {
    available: issues.length === 0,
    needsPermission,
    issues,
    missingIds,
  };
}

/* ───────────────────────────── conversion ───────────────────────────── */

export function toCreateShareFileInput(file: LocalFile): CreateShareFileInput {
  return {
    id: file.id,
    name: file.name,
    relative_path: file.relativePath,
    size_bytes: file.size,
    mime_type: file.type || "application/octet-stream",
  };
}

export function withFileId(file: LocalFile, id: string): LocalFile {
  return { ...file, id };
}

export function localFileKey(file: LocalFile): string {
  return `${file.relativePath ?? ""}|${file.name}|${file.size}`;
}

export function mergeLocalFiles(
  existing: LocalFile[],
  incoming: LocalFile[],
): { files: LocalFile[]; added: number; skipped: number } {
  const seen = new Set(existing.map(localFileKey));
  const files = [...existing];
  let added = 0;
  let skipped = 0;
  for (const file of incoming) {
    const key = localFileKey(file);
    if (seen.has(key)) {
      skipped += 1;
      continue;
    }
    seen.add(key);
    files.push(file);
    added += 1;
  }
  return { files, added, skipped };
}
