/**
 * Local TOFU (Trust On First Use) pinning for friend identity keys.
 *
 * The first time this device sees a friend's long-lived Ed25519 signing key and
 * X25519 agreement key, it records them. Every later fetch must match both keys.
 * A mismatch is a hard failure until the user explicitly re-verifies the new key
 * out-of-band with the six-word safety code.
 *
 * Pins are intentionally local-only:
 * - They are stored in a dedicated IndexedDB database so `secureStorage.clear()`
 *   on a 401 does not erase the trust history.
 * - They are scoped by the signed-in owner user id, so multiple accounts on one
 *   browser do not share pins.
 * - There is no encrypted server backup. A server that can delete or roll back a
 *   pin could silently reset TOFU, which defeats the point. See docs/crypto.md.
 */

import sodium from "libsodium-wrappers-sumo";
import { ready } from "./utils";

export interface IdentityLike {
  user_id: string;
  signing_public_key_b64: string;
  key_agreement_public_key_b64: string;
  identity_version: number;
}

export interface PinnedIdentity {
  ownerUserId: string;
  friendUserId: string;
  signingPublicKeyB64: string;
  agreementPublicKeyB64: string;
  identityVersion: number;
  firstSeenAt: number;
  lastSeenAt: number;
  /** Set only after the user confirms the six-word safety code out-of-band. */
  verifiedAt: number | null;
}

export class IdentityKeyChangedError extends Error {
  readonly pinned: PinnedIdentity;
  readonly current: IdentityLike;

  constructor(pinned: PinnedIdentity, current: IdentityLike) {
    super("Friend identity key changed");
    this.name = "IdentityKeyChangedError";
    this.pinned = pinned;
    this.current = current;
  }
}

const DB_NAME = "tripper_diary_identity_pins";
const DB_VERSION = 1;
const STORE_NAME = "pins";
const MEMORY_PREFIX = "memory:";

// Node-based unit tests have no IndexedDB. The memory fallback keeps the module
// usable there and on browsers where IndexedDB open fails (private mode, etc.).
const memory = new Map<string, PinnedIdentity>();
const canUseIndexedDB = typeof indexedDB !== "undefined";

function memoryKey(ownerUserId: string, friendUserId: string): string {
  return `${MEMORY_PREFIX}${ownerUserId}:${friendUserId}`;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, {
          keyPath: ["ownerUserId", "friendUserId"],
        });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readPin(
  ownerUserId: string,
  friendUserId: string,
): Promise<PinnedIdentity | null> {
  if (!canUseIndexedDB) {
    return memory.get(memoryKey(ownerUserId, friendUserId)) ?? null;
  }
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const request = tx.objectStore(STORE_NAME).get([
        ownerUserId,
        friendUserId,
      ]);
      request.onsuccess = () => resolve((request.result as PinnedIdentity) ?? null);
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return memory.get(memoryKey(ownerUserId, friendUserId)) ?? null;
  }
}

async function writePin(pin: PinnedIdentity): Promise<void> {
  memory.set(memoryKey(pin.ownerUserId, pin.friendUserId), pin);
  if (!canUseIndexedDB) return;
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(pin);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // The memory copy above keeps the current session functional.
  }
}

async function deletePin(
  ownerUserId: string,
  friendUserId: string,
): Promise<void> {
  memory.delete(memoryKey(ownerUserId, friendUserId));
  if (!canUseIndexedDB) return;
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete([ownerUserId, friendUserId]);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // The memory copy was already removed.
  }
}

function identityMatchesPin(
  pin: PinnedIdentity,
  identity: IdentityLike,
): boolean {
  return (
    pin.signingPublicKeyB64 === identity.signing_public_key_b64 &&
    pin.agreementPublicKeyB64 === identity.key_agreement_public_key_b64
  );
}

function pinFromIdentity(
  ownerUserId: string,
  identity: IdentityLike,
  previous?: PinnedIdentity | null,
): PinnedIdentity {
  const now = Date.now();
  return {
    ownerUserId,
    friendUserId: identity.user_id,
    signingPublicKeyB64: identity.signing_public_key_b64,
    agreementPublicKeyB64: identity.key_agreement_public_key_b64,
    identityVersion: identity.identity_version,
    firstSeenAt: previous?.firstSeenAt ?? now,
    lastSeenAt: now,
    verifiedAt: previous?.verifiedAt ?? null,
  };
}

export async function getPinnedIdentity(
  ownerUserId: string,
  friendUserId: string,
): Promise<PinnedIdentity | null> {
  return readPin(ownerUserId, friendUserId);
}

/**
 * Check a fetched identity against the local pin.
 *
 * - First sighting: records the identity (TOFU) and returns it unverified.
 * - Match: refreshes `lastSeenAt` and returns the existing pin.
 * - Mismatch: throws `IdentityKeyChangedError`. The pin is NOT overwritten.
 */
export async function pinOrVerifyIdentity(
  ownerUserId: string,
  identity: IdentityLike,
): Promise<PinnedIdentity> {
  const existing = await readPin(ownerUserId, identity.user_id);
  if (!existing) {
    const created = pinFromIdentity(ownerUserId, identity);
    await writePin(created);
    return created;
  }
  if (!identityMatchesPin(existing, identity)) {
    throw new IdentityKeyChangedError(existing, identity);
  }
  const refreshed: PinnedIdentity = {
    ...existing,
    identityVersion: identity.identity_version,
    lastSeenAt: Date.now(),
  };
  await writePin(refreshed);
  return refreshed;
}

/**
 * Mark a pin as verified after the user confirms the six-word safety code.
 * No-op when the friend has never been pinned.
 */
export async function markIdentityVerified(
  ownerUserId: string,
  friendUserId: string,
): Promise<void> {
  const existing = await readPin(ownerUserId, friendUserId);
  if (!existing) return;
  await writePin({
    ...existing,
    verifiedAt: existing.verifiedAt ?? Date.now(),
    lastSeenAt: Date.now(),
  });
}

/**
 * Explicitly accept a changed identity after out-of-band verification.
 * This is the ONLY path that overwrites a mismatched pin.
 */
export async function trustChangedIdentity(
  ownerUserId: string,
  identity: IdentityLike,
): Promise<PinnedIdentity> {
  const existing = await readPin(ownerUserId, identity.user_id);
  const updated: PinnedIdentity = {
    ...pinFromIdentity(ownerUserId, identity, existing),
    verifiedAt: Date.now(),
  };
  await writePin(updated);
  return updated;
}

/** Forget a pin. Only for an explicit user action; never call automatically. */
export async function forgetPinnedIdentity(
  ownerUserId: string,
  friendUserId: string,
): Promise<void> {
  await deletePin(ownerUserId, friendUserId);
}

/** Human-comparable fingerprint (16 hex chars, grouped as XXXX-XXXX-XXXX-XXXX). */
export async function fingerprintKeys(
  signingPublicKeyB64: string,
  agreementPublicKeyB64: string,
): Promise<string> {
  await ready();
  const material = sodium.from_string(
    `tripper-identity-v1|${signingPublicKeyB64}|${agreementPublicKeyB64}`,
  );
  const hash = sodium.crypto_generichash(16, material, null);
  const hex = Array.from(hash)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

export async function fingerprintIdentity(identity: IdentityLike): Promise<string> {
  return fingerprintKeys(
    identity.signing_public_key_b64,
    identity.key_agreement_public_key_b64,
  );
}

export async function fingerprintPin(pin: PinnedIdentity): Promise<string> {
  return fingerprintKeys(pin.signingPublicKeyB64, pin.agreementPublicKeyB64);
}
