/**
 * Local full-text index for the diary.
 *
 * The server stores entry bodies as ciphertext in S3, so full-text search must
 * happen in the browser. On unlock we incrementally fetch, decrypt, and cache
 * entry text in IndexedDB; queries never leave the device.
 */

import { api, type ApiEntryDetail, type ApiEntrySummary } from "./api";
import type { CipherEnvelope } from "./crypto/types";
import { decryptEntryPayload, unwrapEntryKey } from "./crypto/entries";
import { entryKeyAad, entryManifestAad, entryPayloadAad } from "./crypto/aad";
import { secureStorage } from "./storage";
import { sameTags } from "./tags";
import { searchEntries, type SearchHit } from "./searchText";

const DB_NAME = "tripper_diary_search";
const DB_VERSION = 1;
const ENTRY_STORE = "entries";
const META_STORE = "meta";
const META_KEY = "index_meta";
const FALLBACK_KEY_STORAGE = "tripper_fallback_master_key";
const PAGE_SIZE = 100;
const CONCURRENCY = 3;

export interface IndexedEntry {
  entryId: string;
  updatedAt: string;
  occurredOn: string;
  title: string;
  tags: string[];
  wordCount: number;
  starred: boolean;
  content: string;
}

export interface SearchIndexProgress {
  current: number;
  total: number;
}

export interface SyncSearchIndexOptions {
  masterKey: Uint8Array;
  userId: string;
  onProgress?: (progress: SearchIndexProgress) => void;
  signal?: AbortSignal;
}

export interface SyncSearchIndexResult {
  total: number;
  indexed: number;
  removed: number;
}

interface IndexMeta {
  ownerId: string;
  lastSyncAt: string;
  total: number;
}

function canUseIndexedDB(): boolean {
  return typeof indexedDB !== "undefined";
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function openSearchDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ENTRY_STORE)) {
        db.createObjectStore(ENTRY_STORE, { keyPath: "entryId" });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getAllEntries(db: IDBDatabase): Promise<IndexedEntry[]> {
  const tx = db.transaction(ENTRY_STORE, "readonly");
  const entries = await requestToPromise<IndexedEntry[]>(
    tx.objectStore(ENTRY_STORE).getAll(),
  );
  await transactionDone(tx);
  return entries;
}

async function putEntry(db: IDBDatabase, entry: IndexedEntry): Promise<void> {
  const tx = db.transaction(ENTRY_STORE, "readwrite");
  tx.objectStore(ENTRY_STORE).put(entry);
  await transactionDone(tx);
}

async function deleteEntries(
  db: IDBDatabase,
  entryIds: string[],
): Promise<void> {
  if (entryIds.length === 0) return;
  const tx = db.transaction(ENTRY_STORE, "readwrite");
  const store = tx.objectStore(ENTRY_STORE);
  for (const entryId of entryIds) store.delete(entryId);
  await transactionDone(tx);
}

async function getMeta(db: IDBDatabase): Promise<IndexMeta | null> {
  const tx = db.transaction(META_STORE, "readonly");
  const meta = await requestToPromise<IndexMeta | undefined>(
    tx.objectStore(META_STORE).get(META_KEY),
  );
  await transactionDone(tx);
  return meta ?? null;
}

async function setMeta(db: IDBDatabase, meta: IndexMeta): Promise<void> {
  const tx = db.transaction(META_STORE, "readwrite");
  tx.objectStore(META_STORE).put(meta, META_KEY);
  await transactionDone(tx);
}

async function clearStores(db: IDBDatabase): Promise<void> {
  const tx = db.transaction([ENTRY_STORE, META_STORE], "readwrite");
  tx.objectStore(ENTRY_STORE).clear();
  tx.objectStore(META_STORE).clear();
  await transactionDone(tx);
}

async function loadFallbackKey(): Promise<Uint8Array | null> {
  try {
    const stored = await secureStorage.getItem(FALLBACK_KEY_STORAGE);
    if (!stored || stored.length !== 64) return null;
    const bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      const value = parseInt(stored.slice(i * 2, i * 2 + 2), 16);
      if (Number.isNaN(value)) return null;
      bytes[i] = value;
    }
    return bytes;
  } catch {
    return null;
  }
}

async function resolveEntryKey(
  detail: ApiEntryDetail,
  masterKey: Uint8Array,
  entryAad: Uint8Array,
): Promise<Uint8Array | null> {
  if (!detail.entry_key_wrapped_by_master) return null;
  const envelope = detail.entry_key_wrapped_by_master as CipherEnvelope;

  try {
    return await unwrapEntryKey(masterKey, envelope, entryAad);
  } catch {
    // Entries created before a master key existed use the fallback key.
  }

  const fallbackKey = await loadFallbackKey();
  if (fallbackKey) {
    try {
      return await unwrapEntryKey(fallbackKey, envelope, entryAad);
    } catch {
      // Fall through to unreadable.
    }
  }

  return null;
}

function isCipherEnvelope(value: unknown): value is CipherEnvelope {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<CipherEnvelope>;
  return (
    typeof candidate.ciphertext_b64 === "string" &&
    typeof candidate.nonce_b64 === "string" &&
    typeof candidate.alg === "string"
  );
}

async function fetchObjectJson(objectId: string): Promise<unknown | null> {
  const presigned = await api.presignDownload([objectId]);
  const download =
    presigned.downloads.find((item) => item.object_id === objectId) ??
    presigned.downloads[0];
  if (!download) return null;

  const response = await fetch(download.download_url);
  if (!response.ok) return null;
  return response.json();
}

/**
 * Decrypt one entry body. Returns "" when the body is unreadable (for example
 * a friend's entry whose key is unavailable); such entries can still match by
 * title and tags.
 */
export async function decryptEntryContent(
  detail: ApiEntryDetail,
  masterKey: Uint8Array,
  ownerUserId?: string,
): Promise<string> {
  const fallbackObjectId = detail.payload_objects?.text_object_id;

  if (detail.entry_key_wrapped_by_master && detail.payload_manifest_cipher) {
    const ownerId = detail.owner?.user_id || detail.user_id || ownerUserId;
    if (!ownerId) return "";
    const objects = detail.payload_objects;
    const entryAad = entryKeyAad(
      ownerId,
      objects.text_object_id,
      objects.image_object_ids,
    );
    const manifestAad = entryManifestAad(
      ownerId,
      objects.text_object_id,
      objects.image_object_ids,
    );
    const entryKey = await resolveEntryKey(detail, masterKey, entryAad);
    if (!entryKey) return "";

    let manifestObjectId = fallbackObjectId;
    try {
      const manifestBytes = await decryptEntryPayload(
        entryKey,
        detail.payload_manifest_cipher as CipherEnvelope,
        manifestAad,
      );
      const manifest = JSON.parse(
        new TextDecoder().decode(manifestBytes),
      ) as { text_object_id?: string };
      if (manifest.text_object_id) manifestObjectId = manifest.text_object_id;
    } catch {
      // A corrupt manifest falls back to the plaintext object id.
    }

    if (!manifestObjectId) return "";
    const textJson = await fetchObjectJson(manifestObjectId);
    if (!textJson) return "";

    if (
      typeof textJson === "object" &&
      textJson !== null &&
      "content" in textJson &&
      typeof (textJson as { content?: unknown }).content === "string"
    ) {
      return (textJson as { content: string }).content.trim();
    }

    if (isCipherEnvelope(textJson)) {
      const plaintext = await decryptEntryPayload(
        entryKey,
        textJson,
        entryPayloadAad(ownerId, manifestObjectId, "text_json"),
      );
      return new TextDecoder().decode(plaintext).trim();
    }

    return "";
  }

  // Public / unencrypted entry: the object holds `{ content: "..." }`.
  if (!fallbackObjectId) return "";
  const textJson = await fetchObjectJson(fallbackObjectId);
  if (
    textJson &&
    typeof textJson === "object" &&
    "content" in textJson &&
    typeof (textJson as { content?: unknown }).content === "string"
  ) {
    return (textJson as { content: string }).content.trim();
  }

  return "";
}

async function fetchAllSummaries(): Promise<ApiEntrySummary[]> {
  const summaries: ApiEntrySummary[] = [];
  let cursor: string | null = null;

  for (let page = 0; page < 1000; page++) {
    const response = await api.getEntries({
      limit: PAGE_SIZE,
      sort: "occurred_on_desc",
      cursor,
    });
    summaries.push(...(response.entries ?? []));

    if (!response.next_cursor) break;
    cursor = response.next_cursor;
  }

  return summaries;
}

async function runSync(
  options: SyncSearchIndexOptions,
): Promise<SyncSearchIndexResult> {
  const { masterKey, userId, onProgress, signal } = options;
  if (!canUseIndexedDB()) {
    return { total: 0, indexed: 0, removed: 0 };
  }

  const epoch = indexEpoch;
  const db = await openSearchDB();
  try {
    const meta = await getMeta(db);
    if (meta && meta.ownerId !== userId) {
      await clearStores(db);
    }

    const summaries = await fetchAllSummaries();
    if (signal?.aborted) {
      return { total: summaries.length, indexed: 0, removed: 0 };
    }

    const existing = await getAllEntries(db);
    const existingById = new Map(existing.map((entry) => [entry.entryId, entry]));
    const summaryIds = new Set(summaries.map((entry) => entry.entry_id));

    const removedIds = existing
      .map((entry) => entry.entryId)
      .filter((entryId) => !summaryIds.has(entryId));
    await deleteEntries(db, removedIds);

    const toRefresh = summaries.filter((summary) => {
      const cached = existingById.get(summary.entry_id);
      if (!cached) return true;
      if (cached.updatedAt !== summary.updated_at) return true;
      if (cached.title !== summary.title) return true;
      return !sameTags(cached.tags, summary.tags ?? []);
    });

    const total = toRefresh.length;
    let completed = 0;
    onProgress?.({ current: 0, total });

    let cursorIndex = 0;
    const worker = async () => {
      while (!signal?.aborted) {
        const index = cursorIndex++;
        if (index >= toRefresh.length) return;
        if (epoch !== indexEpoch) return;
        const summary = toRefresh[index];

        try {
          const detail = await api.getEntry(summary.entry_id);
          const content = await decryptEntryContent(detail, masterKey, userId);
          if (epoch !== indexEpoch) return;
          await putEntry(db, {
            entryId: summary.entry_id,
            updatedAt: detail.updated_at ?? summary.updated_at,
            occurredOn: detail.occurred_on ?? summary.occurred_on,
            title: detail.title ?? summary.title,
            tags: detail.tags ?? summary.tags ?? [],
            wordCount: detail.word_count ?? summary.word_count ?? 0,
            starred: detail.starred ?? summary.starred ?? false,
            content,
          });
        } catch (error) {
          console.warn(
            `Search index: failed to index entry ${summary.entry_id}`,
            error,
          );
        }

        completed += 1;
        onProgress?.({ current: completed, total });
      }
    };

    const workerCount = Math.min(CONCURRENCY, toRefresh.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    if (!signal?.aborted && epoch === indexEpoch) {
      await setMeta(db, {
        ownerId: userId,
        lastSyncAt: new Date().toISOString(),
        total: summaries.length,
      });
    }

    return {
      total: summaries.length,
      indexed: completed,
      removed: removedIds.length,
    };
  } finally {
    db.close();
  }
}

let activeSync: Promise<SyncSearchIndexResult> | null = null;
// Incremented by clearSearchIndex(); in-flight syncs stop writing afterwards.
let indexEpoch = 0;

/**
 * Incrementally refresh the local index. Concurrent callers share one run
 * (React StrictMode mounts effects twice in development).
 */
export function syncSearchIndex(
  options: SyncSearchIndexOptions,
): Promise<SyncSearchIndexResult> {
  if (!activeSync) {
    activeSync = runSync(options).finally(() => {
      activeSync = null;
    });
  }
  return activeSync;
}

/** Run a full-text query against the local index. */
export async function searchDiary(
  query: string,
  limit = 100,
): Promise<SearchHit[]> {
  if (!canUseIndexedDB()) return [];
  const db = await openSearchDB();
  try {
    const entries = await getAllEntries(db);
    return searchEntries(entries, query, limit);
  } finally {
    db.close();
  }
}

/** Remove all locally decrypted content (logout, 401, user switch). */
export async function clearSearchIndex(): Promise<void> {
  indexEpoch += 1;
  activeSync = null;
  if (!canUseIndexedDB()) return;
  try {
    const db = await openSearchDB();
    await clearStores(db);
    db.close();
  } catch {
    // Best-effort cleanup; never block logout.
  }
}
