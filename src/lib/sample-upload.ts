import {
  emptyUploadedKits,
  matchSampleEntries,
  type UploadedKits,
} from "./samples";
import type { VoiceId } from "./audio/types";

/**
 * Browser-side sample-pack ingestion.
 *
 * Everything runs locally in the user's browser: archives are
 * extracted in memory (JSZip for .zip, node-unrar-js — an Emscripten
 * port of the official unrar — for .rar, including password support),
 * matched onto pads by `matchSampleEntries`, and persisted in
 * IndexedDB. No file ever leaves the machine.
 */

export interface UploadEntry {
  path: string;
  blob: Blob;
}

const MIME_BY_EXT: Record<string, string> = {
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".aif": "audio/aiff",
  ".aiff": "audio/aiff",
};

function mimeFor(path: string): string {
  const lower = path.toLowerCase();
  for (const [ext, mime] of Object.entries(MIME_BY_EXT)) {
    if (lower.endsWith(ext)) return mime;
  }
  return "application/octet-stream";
}

function isArchive(name: string): "rar" | "zip" | null {
  const lower = name.toLowerCase();
  if (lower.endsWith(".rar")) return "rar";
  if (lower.endsWith(".zip")) return "zip";
  return null;
}

async function entriesFromZip(file: File): Promise<UploadEntry[]> {
  const JSZip = (await import("jszip")).default;
  let zip: Awaited<ReturnType<typeof JSZip.loadAsync>>;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw new Error(
      "That ZIP could not be read. If it is password-protected, extract it with your usual tool first, then drop the extracted folder here.",
    );
  }
  const entries: UploadEntry[] = [];
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    try {
      const blob = await entry.async("blob");
      entries.push({ path: entry.name, blob });
    } catch {
      throw new Error(
        "That ZIP appears to be encrypted, which the in-browser ZIP reader can't open. Extract it first, then drop the extracted folder here.",
      );
    }
  }
  return entries;
}

interface UnrarFile {
  fileHeader: { name: string; flags: { directory: boolean } };
  extraction?: Uint8Array;
}

interface UnrarModule {
  createExtractorFromData(options: {
    data: ArrayBuffer;
    wasmBinary?: ArrayBuffer;
    password?: string;
  }): Promise<{
    extract(options?: { password?: string }): {
      files: Iterable<UnrarFile>;
    };
  }>;
}

async function entriesFromRar(
  file: File,
  password: string,
): Promise<UploadEntry[]> {
  // The WASM binary is served from /public (copied from the
  // node-unrar-js package — see public/unrar-license.txt). Import the
  // package's browser ESM entry explicitly: the directory entry also
  // re-exports the Node fs-based extractor, which breaks bundling.
  const wasmBinary = await (await fetch("/unrar.wasm")).arrayBuffer();
  const unrar = (await import(
    "node-unrar-js/esm/index.esm.js"
  )) as unknown as UnrarModule;
  const data = await file.arrayBuffer();
  const trimmed = password.trim();
  try {
    const extractor = await unrar.createExtractorFromData({
      data,
      wasmBinary,
      ...(trimmed ? { password: trimmed } : {}),
    });
    const extracted = extractor.extract(trimmed ? { password: trimmed } : {});
    const entries: UploadEntry[] = [];
    for (const f of extracted.files) {
      if (f.fileHeader.flags.directory || !f.extraction) continue;
      const bytes = f.extraction;
      const copy = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
      entries.push({
        path: f.fileHeader.name,
        blob: new Blob([copy], { type: mimeFor(f.fileHeader.name) }),
      });
    }
    return entries;
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "";
    if (/password/i.test(message)) {
      throw new Error(
        "Wrong archive password (or the pack needs one). Type it in the password box and try again.",
      );
    }
    throw new Error(
      "That RAR could not be extracted in the browser. Extract it with your usual tool first, then drop the extracted folder here.",
    );
  }
}

async function walkEntry(entry: FileSystemEntry, out: UploadEntry[]) {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      (entry as FileSystemFileEntry).file(resolve, reject);
    });
    out.push({ path: entry.fullPath.replace(/^\//, ""), blob: file });
    return;
  }
  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    let children: FileSystemEntry[] = [];
    do {
      children = await new Promise<FileSystemEntry[]>((resolve, reject) => {
        reader.readEntries(resolve, reject);
      });
      for (const child of children) await walkEntry(child, out);
    } while (children.length > 0);
  }
}

/** Flatten a drag-and-drop payload (files and/or folders) to entries. */
export async function entriesFromDataTransfer(
  transfer: DataTransfer,
): Promise<UploadEntry[]> {
  const items = Array.from(transfer.items).filter((i) => i.kind === "file");
  const hasEntryApi = items.some(
    (i) => typeof i.webkitGetAsEntry === "function",
  );
  if (hasEntryApi) {
    const entries: UploadEntry[] = [];
    for (const item of items) {
      const entry = item.webkitGetAsEntry();
      if (entry) await walkEntry(entry, entries);
    }
    if (entries.length > 0) return entries;
  }
  return Array.from(transfer.files).map((file) => ({
    path:
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name,
    blob: file,
  }));
}

/** Entries for files chosen via an <input> (archive, files, or folder). */
export function entriesFromFiles(files: File[]): UploadEntry[] {
  return files.map((file) => ({
    path:
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name,
    blob: file,
  }));
}

export interface ProcessUploadResult {
  kits: UploadedKits;
  unmatched: string[];
  totalEntries: number;
}

/**
 * Turn an upload (single .rar/.zip, folder, or loose audio files)
 * into matched Kit A / Kit B sample maps.
 */
export async function processUpload(
  files: File[],
  entries: UploadEntry[],
  password: string,
): Promise<ProcessUploadResult> {
  let allEntries = entries;
  if (files.length === 1) {
    const kind = isArchive(files[0].name);
    if (kind === "zip") allEntries = await entriesFromZip(files[0]);
    else if (kind === "rar") allEntries = await entriesFromRar(files[0], password);
  }
  const { kits, unmatched } = matchSampleEntries(allEntries);
  return { kits, unmatched, totalEntries: allEntries.length };
}

// ---------------------------------------------------------------------
// IndexedDB persistence (uploaded samples stay in this browser only)
// ---------------------------------------------------------------------

const DB_NAME = "zoomy-samples";
const STORE_NAME = "voices";

interface StoredVoice {
  key: string;
  kit: "a" | "b";
  voice: VoiceId;
  filename: string;
  blob: Blob;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveUploadedKits(kits: UploadedKits): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, "readwrite");
  const store = tx.objectStore(STORE_NAME);
  store.clear();
  for (const kit of ["a", "b"] as const) {
    for (const [voice, blob] of Object.entries(kits[kit])) {
      store.put({
        key: `${kit}:${voice}`,
        kit,
        voice: voice as VoiceId,
        filename: voice,
        blob,
      } satisfies StoredVoice);
    }
  }
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadUploadedKits(): Promise<UploadedKits> {
  const kits = emptyUploadedKits();
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_NAME, "readonly");
    const records = await requestToPromise(
      tx.objectStore(STORE_NAME).getAll() as IDBRequest<StoredVoice[]>,
    );
    db.close();
    for (const record of records) {
      if (record?.blob instanceof Blob) {
        kits[record.kit][record.voice] = record.blob;
      }
    }
  } catch {
    // IndexedDB unavailable (private mode etc.) — treat as no upload.
  }
  return kits;
}

export async function clearUploadedKits(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, "readwrite");
  tx.objectStore(STORE_NAME).clear();
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
