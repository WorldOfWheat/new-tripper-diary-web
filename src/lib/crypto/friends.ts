import sodium from 'libsodium-wrappers-sumo';
import { CipherEnvelope, KeyPair } from './types';
import { fromBase64, ready, toBase64 } from './utils';
import { decryptPrivateKey, encryptPrivateKey } from './identity';
import { secureStorage } from '@/lib/storage';
import { api } from '@/lib/api';
import {
  AAD_ENVELOPE_VERSION,
  envelopeAadForDecrypt,
  friendSecretAad,
  handshakeGreetingAad,
  pendingHandshakeKeyAad,
  shareEntryKeyAad,
} from './aad';

const SHARED_SECRETS_KEY = "tripper_friend_secrets";
const PENDING_HANDSHAKES_KEY = "tripper_pending_handshakes_v3";

interface StoredSecret {
  userId: string;
  sharedSecretB64: string;
  createdAt: number;
}

/**
 * Context for the interactive `handshake-v3` key agreement.
 *
 * `handshake-v3` replaces the prekey-based X3DH flow with a two-pass exchange:
 * the initiator sends an ephemeral key first, and the responder replies with its
 * own ephemeral key. Both sides then derive the shared secret from three DH
 * outputs. No prekeys are published, claimed, or stored.
 */
export interface HandshakeContext {
  protocol: "tripper-dh-v3";
  initiatorSigningPublicKeyB64: string;
  recipientSigningPublicKeyB64: string;
}

/** An outgoing friend request whose reply has not arrived yet. */
export interface PendingHandshake {
  friendRequestId: string;
  recipientUserId: string;
  recipientDisplayName?: string;
  /**
   * The initiator's ephemeral X25519 private key wrapped by the Master Key.
   * The plaintext key never touches IndexedDB.
   */
  wrappedEphemeralPrivateKey?: CipherEnvelope;
  /** Legacy plaintext field from before cross-device recovery. */
  ephemeralPrivateKeyB64?: string;
  initiatorSigningPublicKeyB64: string;
  recipientSigningPublicKeyB64: string;
  createdAt: number;
}

// ── handshake-v3 encoding helpers ──────────────────────────────────────
//
// Every variable-length field is length-prefixed so the concatenation is
// unambiguous. This is deliberately explicit instead of JSON, which does not
// guarantee a canonical byte representation across clients.

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function u32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, false);
  return out;
}

function lengthPrefixed(bytes: Uint8Array): Uint8Array {
  return concatBytes([u32(bytes.length), bytes]);
}

function serializeEnvelope(envelope: CipherEnvelope): Uint8Array {
  return concatBytes([
    lengthPrefixed(utf8(envelope.alg)),
    u32(envelope.version),
    lengthPrefixed(fromBase64(envelope.nonce_b64)),
    lengthPrefixed(fromBase64(envelope.ciphertext_b64)),
    lengthPrefixed(
      envelope.aad_b64 ? fromBase64(envelope.aad_b64) : new Uint8Array(0),
    ),
  ]);
}

function handshakeContextBytes(context: HandshakeContext): Uint8Array {
  return concatBytes([
    lengthPrefixed(utf8(context.protocol)),
    lengthPrefixed(fromBase64(context.initiatorSigningPublicKeyB64)),
    lengthPrefixed(fromBase64(context.recipientSigningPublicKeyB64)),
  ]);
}

/** Initiator transcript: bind the context and the initiator's ephemeral key. */
function buildInitiatorTranscript(
  context: HandshakeContext,
  initiatorEphemeralPublicKey: Uint8Array,
): Uint8Array {
  return concatBytes([
    handshakeContextBytes(context),
    lengthPrefixed(utf8("initiator")),
    lengthPrefixed(initiatorEphemeralPublicKey),
  ]);
}

/** Responder transcript: bind the context, both ephemeral keys, and the ciphertext. */
function buildResponderTranscript(
  context: HandshakeContext,
  initiatorEphemeralPublicKey: Uint8Array,
  recipientEphemeralPublicKey: Uint8Array,
  payloadCipher: CipherEnvelope,
): Uint8Array {
  return concatBytes([
    handshakeContextBytes(context),
    lengthPrefixed(utf8("responder")),
    lengthPrefixed(initiatorEphemeralPublicKey),
    lengthPrefixed(recipientEphemeralPublicKey),
    lengthPrefixed(serializeEnvelope(payloadCipher)),
  ]);
}

/** handshake-v3 KDF over the three DH outputs and the transcript context. */
function deriveSharedSecretV3(
  dhOutputs: Uint8Array[],
  context: HandshakeContext,
): Uint8Array {
  const material = concatBytes([
    lengthPrefixed(utf8("tripper-dh-v3-kdf")),
    lengthPrefixed(handshakeContextBytes(context)),
    ...dhOutputs.map(lengthPrefixed),
  ]);
  return sodium.crypto_generichash(32, material, null);
}

/**
 * Gets or initializes the shared secrets map from IndexedDB.
 */
async function getSecretsMap(): Promise<Record<string, StoredSecret>> {
  try {
    const raw = await secureStorage.getItem(SHARED_SECRETS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/**
 * Stores a shared secret for a friend in IndexedDB AND uploads a master-key-wrapped copy
 * to the server for persistence across device/browser data clears.
 */
export async function storeSharedSecret(
  userId: string,
  sharedSecret: Uint8Array,
  ownerUserId: string,
  masterKey?: Uint8Array,
): Promise<boolean> {
  // Upload first. A handshake-derived secret must never exist only in this
  // browser, so a failed upload must not leave a local-only copy behind.
  if (!masterKey) return false;

  try {
    const wrapped = await encryptPrivateKey(
      masterKey,
      sharedSecret,
      friendSecretAad(ownerUserId, userId),
    );
    await api.putFriendSecret(userId, wrapped);
  } catch {
    return false;
  }

  try {
    const map = await getSecretsMap();
    map[userId] = {
      userId,
      sharedSecretB64: toBase64(sharedSecret),
      createdAt: Date.now(),
    };
    await secureStorage.setItem(SHARED_SECRETS_KEY, JSON.stringify(map));
  } catch {
    // The encrypted server copy already exists; the local cache is optional.
  }

  return true;
}

/**
 * Retrieves a shared secret for a friend from IndexedDB.
 * Falls back to fetching from the server if not found locally.
 */
export async function loadSharedSecret(
  userId: string,
  ownerUserId: string,
  masterKey?: Uint8Array,
): Promise<Uint8Array | null> {
  const map = await getSecretsMap();
  const stored = map[userId];
  if (stored) {
    try {
      return fromBase64(stored.sharedSecretB64);
    } catch {
      // corrupted local entry, fall through to server
    }
  }

  if (masterKey) {
    try {
      const serverSecrets = await api.getFriendSecrets();
      const found = serverSecrets.secrets.find(s => s.friend_user_id === userId);
      if (found) {
        const secret = await decryptPrivateKey(
          masterKey,
          {
            ciphertext_b64: found.wrapped_secret.ciphertext_b64,
            alg: found.wrapped_secret.alg,
            nonce_b64: found.wrapped_secret.nonce_b64,
            aad_b64: found.wrapped_secret.aad_b64,
            version: found.wrapped_secret.version,
          },
          friendSecretAad(ownerUserId, userId),
        );
        map[userId] = {
          userId,
          sharedSecretB64: toBase64(secret),
          createdAt: Date.now(),
        };
        await secureStorage.setItem(SHARED_SECRETS_KEY, JSON.stringify(map));
        return secret;
      }
    } catch {
      // Server unavailable or not found
    }
  }

  return null;
}

// ── Pending outgoing handshakes ────────────────────────────────────────
//
// The initiator cannot derive the shared secret until the responder's reply
// arrives. Until then, its ephemeral private key must be kept locally.

async function getPendingMap(): Promise<Record<string, PendingHandshake>> {
  try {
    const raw = await secureStorage.getItem(PENDING_HANDSHAKES_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/** Wrap an initiator ephemeral private key with the Master Key. */
export async function wrapPendingHandshakeKey(
  masterKey: Uint8Array,
  ephemeralPrivateKey: Uint8Array,
  ownerUserId: string,
  friendRequestId: string,
  recipientUserId: string,
): Promise<CipherEnvelope> {
  return encryptPrivateKey(
    masterKey,
    ephemeralPrivateKey,
    pendingHandshakeKeyAad(ownerUserId, friendRequestId, recipientUserId),
  );
}

/** Unwrap a stored or server-fetched pending-handshake private key. */
export async function unwrapPendingHandshakeKey(
  masterKey: Uint8Array,
  envelope: CipherEnvelope,
  ownerUserId: string,
  friendRequestId: string,
  recipientUserId: string,
): Promise<Uint8Array> {
  return decryptPrivateKey(
    masterKey,
    envelope,
    pendingHandshakeKeyAad(ownerUserId, friendRequestId, recipientUserId),
  );
}

/** Resolve a pending handshake's private key, supporting legacy plaintext rows. */
export async function resolvePendingHandshakeKey(
  masterKey: Uint8Array,
  pending: PendingHandshake,
  ownerUserId: string,
): Promise<Uint8Array | null> {
  if (pending.wrappedEphemeralPrivateKey) {
    return unwrapPendingHandshakeKey(
      masterKey,
      pending.wrappedEphemeralPrivateKey,
      ownerUserId,
      pending.friendRequestId,
      pending.recipientUserId,
    );
  }
  if (pending.ephemeralPrivateKeyB64) {
    return fromBase64(pending.ephemeralPrivateKeyB64);
  }
  return null;
}

/**
 * Upload any shared secret that currently exists only in this browser.
 * Returns counts so callers can decide whether it is safe to continue with a
 * re-key or to defer until the network is available.
 */
export async function syncSharedSecretsToServer(
  masterKey: Uint8Array,
  ownerUserId: string,
): Promise<{ uploaded: number; failed: number }> {
  const map = await getSecretsMap();
  const ids = Object.keys(map);
  if (ids.length === 0) return { uploaded: 0, failed: 0 };

  const server = await api.getFriendSecrets();
  const serverIds = new Set(server.secrets.map((s) => s.friend_user_id));
  let uploaded = 0;
  let failed = 0;

  for (const id of ids) {
    if (serverIds.has(id)) continue;
    try {
      const wrapped = await encryptPrivateKey(
        masterKey,
        fromBase64(map[id].sharedSecretB64),
        friendSecretAad(ownerUserId, id),
      );
      await api.putFriendSecret(id, wrapped);
      uploaded += 1;
    } catch {
      failed += 1;
    }
  }

  return { uploaded, failed };
}

/**
 * Upload local pending-handshake keys (including legacy plaintext rows) so a
 * handshake never exists only in this browser. Rows that succeed are converted
 * to the wrapped format; the failure count is returned for the caller.
 */
export async function uploadLocalPendingHandshakes(
  masterKey: Uint8Array,
  ownerUserId: string,
): Promise<{ uploaded: number; failed: number }> {
  const map = await getPendingMap();
  let uploaded = 0;
  let failed = 0;
  let changed = false;

  for (const pending of Object.values(map)) {
    try {
      let wrapped = pending.wrappedEphemeralPrivateKey;
      if (!wrapped && pending.ephemeralPrivateKeyB64) {
        wrapped = await wrapPendingHandshakeKey(
          masterKey,
          fromBase64(pending.ephemeralPrivateKeyB64),
          ownerUserId,
          pending.friendRequestId,
          pending.recipientUserId,
        );
      }
      if (!wrapped) continue;

      await api.putPendingEphemeralKey(pending.friendRequestId, wrapped);
      if (!pending.wrappedEphemeralPrivateKey) {
        pending.wrappedEphemeralPrivateKey = wrapped;
        delete pending.ephemeralPrivateKeyB64;
        changed = true;
      }
      uploaded += 1;
    } catch {
      failed += 1;
    }
  }

  if (changed) {
    await secureStorage.setItem(PENDING_HANDSHAKES_KEY, JSON.stringify(map));
  }

  return { uploaded, failed };
}

/**
 * Re-wrap locally cached pending-handshake keys after a Master Key change.
 * Rows whose wrapped key cannot be re-wrapped are dropped so the server copy
 * (which /me/re-key has already re-wrapped) can be restored on the next load.
 * Legacy plaintext rows are left untouched.
 */
export async function rewrapLocalPendingHandshakes(
  oldMasterKey: Uint8Array,
  newMasterKey: Uint8Array,
  ownerUserId: string,
): Promise<void> {
  const map = await getPendingMap();
  let changed = false;

  for (const [requestId, pending] of Object.entries(map)) {
    if (!pending.wrappedEphemeralPrivateKey) continue;
    try {
      const key = await unwrapPendingHandshakeKey(
        oldMasterKey,
        pending.wrappedEphemeralPrivateKey,
        ownerUserId,
        pending.friendRequestId,
        pending.recipientUserId,
      );
      pending.wrappedEphemeralPrivateKey = await wrapPendingHandshakeKey(
        newMasterKey,
        key,
        ownerUserId,
        pending.friendRequestId,
        pending.recipientUserId,
      );
      changed = true;
    } catch {
      delete map[requestId];
      changed = true;
    }
  }

  if (changed) {
    await secureStorage.setItem(PENDING_HANDSHAKES_KEY, JSON.stringify(map));
  }
}

export async function storePendingHandshake(pending: PendingHandshake): Promise<void> {
  const map = await getPendingMap();
  map[pending.friendRequestId] = pending;
  await secureStorage.setItem(PENDING_HANDSHAKES_KEY, JSON.stringify(map));
}

export async function listPendingHandshakes(): Promise<PendingHandshake[]> {
  const map = await getPendingMap();
  return Object.values(map).sort((a, b) => a.createdAt - b.createdAt);
}

export async function removePendingHandshake(friendRequestId: string): Promise<void> {
  const map = await getPendingMap();
  delete map[friendRequestId];
  await secureStorage.setItem(PENDING_HANDSHAKES_KEY, JSON.stringify(map));
}

/**
 * Generates an Ephemeral Key Pair (X25519) for a handshake step.
 */
export const generateEphemeralKeyPair = async (): Promise<KeyPair> => {
  await ready();
  const keyPair = sodium.crypto_box_keypair();
  return {
    publicKey: keyPair.publicKey,
    privateKey: keyPair.privateKey,
  };
};

/**
 * Computes a single X25519 DH output, hashed with BLAKE2b.
 */
export const generateSharedSecret = async (myPrivateKey: Uint8Array, theirPublicKey: Uint8Array): Promise<Uint8Array> => {
  await ready();
  const rawSharedSecret = sodium.crypto_scalarmult(myPrivateKey, theirPublicKey);
  return sodium.crypto_generichash(
    sodium.crypto_aead_xchacha20poly1305_ietf_KEYBYTES,
    rawSharedSecret,
    null
  );
};

/**
 * Encrypts a message using the Shared Secret.
 */
export const encryptWithSharedSecret = async (
  sharedSecret: Uint8Array,
  payload: Uint8Array,
  aad: Uint8Array,
): Promise<CipherEnvelope> => {
  await ready();
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    payload, aad, null, nonce, sharedSecret
  );
  return {
    ciphertext_b64: toBase64(ciphertext),
    alg: 'XChaCha20-Poly1305',
    nonce_b64: toBase64(nonce),
    aad_b64: toBase64(aad),
    version: AAD_ENVELOPE_VERSION,
  };
};

/**
 * Decrypts a message using the Shared Secret.
 */
export const decryptWithSharedSecret = async (
  sharedSecret: Uint8Array,
  envelope: CipherEnvelope,
  expectedAad: Uint8Array,
): Promise<Uint8Array> => {
  await ready();
  if (envelope.alg !== 'XChaCha20-Poly1305') {
    throw new Error(`Unsupported algorithm: ${envelope.alg}`);
  }
  const ciphertext = fromBase64(envelope.ciphertext_b64);
  const nonce = fromBase64(envelope.nonce_b64);
  const aad = envelopeAadForDecrypt(envelope, expectedAad);
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null, ciphertext, aad, nonce, sharedSecret
    );
  } catch {
    throw new Error('Failed to decrypt data with Shared Secret.');
  }
};

/**
 * Encrypts an entry key for sharing with a friend using the shared secret.
 */
export async function encryptEntryKeyForFriend(
  fromUserId: string,
  toUserId: string,
  entryId: string,
  entryKey: Uint8Array,
  masterKey?: Uint8Array,
): Promise<CipherEnvelope | null> {
  const secret = await loadSharedSecret(toUserId, fromUserId, masterKey);
  if (!secret) return null;
  return await encryptWithSharedSecret(
    secret,
    entryKey,
    shareEntryKeyAad(fromUserId, toUserId, entryId),
  );
}

/**
 * Decrypts an entry key received from a friend using the shared secret.
 */
export async function decryptEntryKeyFromFriend(
  fromUserId: string,
  toUserId: string,
  entryId: string,
  envelope: CipherEnvelope,
  masterKey?: Uint8Array,
): Promise<Uint8Array | null> {
  const secret = await loadSharedSecret(fromUserId, toUserId, masterKey);
  if (!secret) return null;
  return await decryptWithSharedSecret(
    secret,
    envelope,
    shareEntryKeyAad(fromUserId, toUserId, entryId),
  );
}

// ── handshake-v3 steps ─────────────────────────────────────────────────

export interface StartInitiatorHandshakeParams {
  initiatorSigningPublicKeyB64: string;
  initiatorSigningPrivateKey: Uint8Array;
  recipientSigningPublicKeyB64: string;
}

export interface StartInitiatorHandshakeResult {
  ephemeralPublicKeyB64: string;
  ephemeralPrivateKeyB64: string;
  signatureB64: string;
}

/**
 * Initiator step 1: generate an ephemeral key and sign the initial transcript.
 * The shared secret cannot be derived yet; it needs the responder's reply.
 */
export async function startInitiatorHandshake(
  params: StartInitiatorHandshakeParams,
): Promise<StartInitiatorHandshakeResult> {
  await ready();
  const context: HandshakeContext = {
    protocol: "tripper-dh-v3",
    initiatorSigningPublicKeyB64: params.initiatorSigningPublicKeyB64,
    recipientSigningPublicKeyB64: params.recipientSigningPublicKeyB64,
  };

  const ephemeral = await generateEphemeralKeyPair();
  const transcript = buildInitiatorTranscript(context, ephemeral.publicKey);
  const signature = sodium.crypto_sign_detached(transcript, params.initiatorSigningPrivateKey);

  return {
    ephemeralPublicKeyB64: toBase64(ephemeral.publicKey),
    ephemeralPrivateKeyB64: toBase64(ephemeral.privateKey),
    signatureB64: toBase64(signature),
  };
}

export interface AcceptResponderHandshakeParams {
  /** Sender (initiator) identity keys. */
  initiatorSigningPublicKeyB64: string;
  initiatorAgreementPublicKeyB64: string;
  initiatorEphemeralPublicKeyB64: string;
  initiatorSignatureB64: string;
  /** Our (responder) identity keys. */
  recipientSigningPublicKeyB64: string;
  recipientSigningPrivateKey: Uint8Array;
  recipientAgreementPrivateKey: Uint8Array;
}

export interface AcceptResponderHandshakeResult {
  ephemeralPublicKeyB64: string;
  payloadCipher: CipherEnvelope;
  signatureB64: string;
  sharedSecret: Uint8Array;
}

/**
 * Responder step: verify the initiator's signature, generate our ephemeral key,
 * derive the shared secret, and produce the signed reply.
 */
export async function acceptResponderHandshake(
  params: AcceptResponderHandshakeParams,
): Promise<AcceptResponderHandshakeResult> {
  await ready();
  const context: HandshakeContext = {
    protocol: "tripper-dh-v3",
    initiatorSigningPublicKeyB64: params.initiatorSigningPublicKeyB64,
    recipientSigningPublicKeyB64: params.recipientSigningPublicKeyB64,
  };

  const initiatorEphemeral = fromBase64(params.initiatorEphemeralPublicKeyB64);
  const initiatorSignature = fromBase64(params.initiatorSignatureB64);

  // Verify the initiator's signature BEFORE doing any DH work.
  const initiatorTranscript = buildInitiatorTranscript(context, initiatorEphemeral);
  const valid = sodium.crypto_sign_verify_detached(
    initiatorSignature,
    initiatorTranscript,
    fromBase64(params.initiatorSigningPublicKeyB64),
  );
  if (!valid) {
    throw new Error("Invalid handshake signature");
  }

  const initiatorAgreement = fromBase64(params.initiatorAgreementPublicKeyB64);
  const ephemeral = await generateEphemeralKeyPair();

  // DH1 = DH(IK_A, EK_B)  — binds the initiator identity to the responder ephemeral
  // DH2 = DH(EK_A, IK_B)  — binds the responder identity to the initiator ephemeral
  // DH3 = DH(EK_A, EK_B)  — binds both ephemerals
  const dh1 = await generateSharedSecret(ephemeral.privateKey, initiatorAgreement);
  const dh2 = await generateSharedSecret(params.recipientAgreementPrivateKey, initiatorEphemeral);
  const dh3 = await generateSharedSecret(ephemeral.privateKey, initiatorEphemeral);
  const sharedSecret = deriveSharedSecretV3([dh1, dh2, dh3], context);

  const greeting = JSON.stringify({
    type: "handshake-v3",
    timestamp: Date.now(),
  });
  const payloadCipher = await encryptWithSharedSecret(
    sharedSecret,
    sodium.from_string(greeting),
    handshakeGreetingAad(
      context,
      params.initiatorEphemeralPublicKeyB64,
      toBase64(ephemeral.publicKey),
    ),
  );

  const responderTranscript = buildResponderTranscript(
    context,
    initiatorEphemeral,
    ephemeral.publicKey,
    payloadCipher,
  );
  const signature = sodium.crypto_sign_detached(
    responderTranscript,
    params.recipientSigningPrivateKey,
  );

  return {
    ephemeralPublicKeyB64: toBase64(ephemeral.publicKey),
    payloadCipher,
    signatureB64: toBase64(signature),
    sharedSecret,
  };
}

export interface CompleteInitiatorHandshakeParams {
  initiatorSigningPublicKeyB64: string;
  recipientSigningPublicKeyB64: string;
  initiatorAgreementPrivateKey: Uint8Array;
  initiatorEphemeralPrivateKey: Uint8Array;
  recipientAgreementPublicKeyB64: string;
  recipientEphemeralPublicKeyB64: string;
  recipientPayloadCipher: CipherEnvelope;
  recipientSignatureB64: string;
}

/**
 * Initiator step 2: verify the responder's reply and derive the shared secret.
 */
export async function completeInitiatorHandshake(
  params: CompleteInitiatorHandshakeParams,
): Promise<Uint8Array> {
  await ready();
  const context: HandshakeContext = {
    protocol: "tripper-dh-v3",
    initiatorSigningPublicKeyB64: params.initiatorSigningPublicKeyB64,
    recipientSigningPublicKeyB64: params.recipientSigningPublicKeyB64,
  };

  const initiatorEphemeral = sodium.crypto_scalarmult_base(params.initiatorEphemeralPrivateKey);
  const recipientEphemeral = fromBase64(params.recipientEphemeralPublicKeyB64);

  const transcript = buildResponderTranscript(
    context,
    initiatorEphemeral,
    recipientEphemeral,
    params.recipientPayloadCipher,
  );
  const valid = sodium.crypto_sign_verify_detached(
    fromBase64(params.recipientSignatureB64),
    transcript,
    fromBase64(params.recipientSigningPublicKeyB64),
  );
  if (!valid) {
    throw new Error("Invalid handshake signature");
  }

  const recipientAgreement = fromBase64(params.recipientAgreementPublicKeyB64);

  const dh1 = await generateSharedSecret(params.initiatorAgreementPrivateKey, recipientEphemeral);
  const dh2 = await generateSharedSecret(params.initiatorEphemeralPrivateKey, recipientAgreement);
  const dh3 = await generateSharedSecret(params.initiatorEphemeralPrivateKey, recipientEphemeral);
  const sharedSecret = deriveSharedSecretV3([dh1, dh2, dh3], context);

  // Decrypt the greeting to prove both sides derived the same secret.
  await decryptWithSharedSecret(
    sharedSecret,
    params.recipientPayloadCipher,
    handshakeGreetingAad(
      context,
      toBase64(initiatorEphemeral),
      params.recipientEphemeralPublicKeyB64,
    ),
  );

  return sharedSecret;
}

// Backwards-compatible aliases for sharing entry keys.
export const shareEntryKey = encryptWithSharedSecret;
export const receiveSharedEntryKey = decryptWithSharedSecret;
