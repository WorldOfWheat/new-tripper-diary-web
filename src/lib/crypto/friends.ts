import sodium from 'libsodium-wrappers-sumo';
import { CipherEnvelope, KeyPair } from './types';
import { fromBase64, ready, toBase64 } from './utils';
import { secureStorage } from '@/lib/storage';
import { api } from '@/lib/api';

const SHARED_SECRETS_KEY = "tripper_friend_secrets";

interface StoredSecret {
  userId: string;
  sharedSecretB64: string;
  createdAt: number;
}

/**
 * Context for the versioned `handshake-v2` key agreement.
 *
 * The initiator is the sender of the initial handshake message; the recipient is
 * the target of the friend request. Both sides must build the same context so
 * the KDF and transcript signature bind the identities and the prekey ids.
 */
export interface HandshakeContext {
  protocol: "tripper-x3dh-v2";
  initiatorSigningPublicKeyB64: string;
  recipientSigningPublicKeyB64: string;
  recipientSignedPrekeyId?: number | null;
  recipientOneTimePrekeyId?: number | null;
  /** Required on the receiver side so it can verify the transcript signature. */
  payloadCipher?: CipherEnvelope;
}

// ── handshake-v2 encoding helpers ──────────────────────────────────────
//
// Every variable-length field is length-prefixed so the concatenation is
// unambiguous. This is deliberately explicit instead of using JSON, which does
// not guarantee a canonical byte representation across clients.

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
    u32(context.recipientSignedPrekeyId ?? 0),
    u32(context.recipientOneTimePrekeyId ?? 0),
  ]);
}

/**
 * Transcript bound by the handshake-v2 signature:
 * protocol || initiator signing key || recipient signing key ||
 * signed-prekey id || one-time-prekey id || ephemeral key || payload cipher.
 */
function buildHandshakeTranscript(
  context: HandshakeContext,
  ephemeralPublicKey: Uint8Array,
  payloadCipher: CipherEnvelope,
): Uint8Array {
  return concatBytes([
    handshakeContextBytes(context),
    lengthPrefixed(ephemeralPublicKey),
    lengthPrefixed(serializeEnvelope(payloadCipher)),
  ]);
}

/**
 * handshake-v2 KDF.
 *
 * F is 32 bytes of 0xFF (the X25519 domain separator from the X3DH spec), and
 * the context is associated data that binds both identities and the prekey ids.
 */
function deriveSharedSecretV2(
  dhOutputs: Uint8Array[],
  context: HandshakeContext,
): Uint8Array {
  const material = concatBytes([
    new Uint8Array(32).fill(0xff),
    ...dhOutputs.map(lengthPrefixed),
    handshakeContextBytes(context),
  ]);
  return sodium.crypto_generichash(32, material, null);
}

/** Sign a handshake-v2 transcript with the sender's Ed25519 identity key. */
export async function signHandshakeTranscript(
  signingPrivateKey: Uint8Array,
  context: HandshakeContext,
  ephemeralPublicKey: Uint8Array,
  payloadCipher: CipherEnvelope,
): Promise<string> {
  await ready();
  const transcript = buildHandshakeTranscript(
    context,
    ephemeralPublicKey,
    payloadCipher,
  );
  const signature = sodium.crypto_sign_detached(transcript, signingPrivateKey);
  return toBase64(signature);
}

/**
 * Gets or initializes the shared secrets map from IndexedDB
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
  masterKey?: Uint8Array,
): Promise<void> {
  const map = await getSecretsMap();
  map[userId] = {
    userId,
    sharedSecretB64: toBase64(sharedSecret),
    createdAt: Date.now(),
  };
  await secureStorage.setItem(SHARED_SECRETS_KEY, JSON.stringify(map));

  // Upload wrapped copy to server for persistence
  if (masterKey) {
    try {
      const { encryptPrivateKey } = await import('@/lib/crypto/identity');
      const wrapped = await encryptPrivateKey(masterKey, sharedSecret);
      await api.putFriendSecret(userId, wrapped);
    } catch {
      // Best-effort: secret is still saved locally
    }
  }
}

/**
 * Retrieves a shared secret for a friend from IndexedDB.
 * Falls back to fetching from server if not found locally.
 */
export async function loadSharedSecret(
  userId: string,
  masterKey?: Uint8Array,
): Promise<Uint8Array | null> {
  // Try local IndexedDB first
  const map = await getSecretsMap();
  const stored = map[userId];
  if (stored) {
    try {
      return fromBase64(stored.sharedSecretB64);
    } catch {
      // corrupted local entry, fall through to server
    }
  }

  // Fallback: try server if master key is available
  if (masterKey) {
    try {
      const { decryptPrivateKey } = await import('@/lib/crypto/identity');
      const serverSecrets = await api.getFriendSecrets();
      const found = serverSecrets.secrets.find(s => s.friend_user_id === userId);
      if (found) {
        const secret = await decryptPrivateKey(masterKey, {
          ciphertext_b64: found.wrapped_secret.ciphertext_b64,
          alg: found.wrapped_secret.alg,
          nonce_b64: found.wrapped_secret.nonce_b64,
          aad_b64: undefined,
          version: found.wrapped_secret.version,
        });
        // Cache locally for next time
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

/**
 * Generates an Ephemeral Key Pair (X25519) for the Sender during a Handshake.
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
 * Computes the Shared Secret using Diffie-Hellman Key Exchange (X25519).
 */
export const generateSharedSecret = async (myPrivateKey: Uint8Array, theirPublicKey: Uint8Array): Promise<Uint8Array> => {
  await ready();
  const rawSharedSecret = sodium.crypto_scalarmult(myPrivateKey, theirPublicKey);
  const hashedSharedSecret = sodium.crypto_generichash(
    sodium.crypto_aead_xchacha20poly1305_ietf_KEYBYTES,
    rawSharedSecret,
    null
  );

  return hashedSharedSecret;
};

/**
 * Encrypts a message using the Shared Secret.
 */
export const encryptWithSharedSecret = async (sharedSecret: Uint8Array, payload: Uint8Array): Promise<CipherEnvelope> => {
  await ready();
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    payload, null, null, nonce, sharedSecret
  );
  return {
    ciphertext_b64: toBase64(ciphertext),
    alg: 'XChaCha20-Poly1305',
    nonce_b64: toBase64(nonce),
    version: 1,
  };
};

/**
 * Decrypts a message using the Shared Secret.
 */
export const decryptWithSharedSecret = async (sharedSecret: Uint8Array, envelope: CipherEnvelope): Promise<Uint8Array> => {
  await ready();
  if (envelope.alg !== 'XChaCha20-Poly1305') {
    throw new Error(`Unsupported algorithm: ${envelope.alg}`);
  }
  const ciphertext = fromBase64(envelope.ciphertext_b64);
  const nonce = fromBase64(envelope.nonce_b64);
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null, ciphertext, null, nonce, sharedSecret
    );
  } catch {
    throw new Error('Failed to decrypt data with Shared Secret.');
  }
};

/**
 * Encrypts an entry key for sharing with a friend using the shared secret.
 * Returns a CipherEnvelope that can be stored in the Share table.
 */
export async function encryptEntryKeyForFriend(
  friendUserId: string,
  entryKey: Uint8Array,
  masterKey?: Uint8Array,
): Promise<CipherEnvelope | null> {
  const secret = await loadSharedSecret(friendUserId, masterKey);
  if (!secret) return null;
  return await encryptWithSharedSecret(secret, entryKey);
}

/**
 * Decrypts an entry key received from a friend using the shared secret.
 */
export async function decryptEntryKeyFromFriend(
  friendUserId: string,
  envelope: CipherEnvelope,
  masterKey?: Uint8Array,
): Promise<Uint8Array | null> {
  const secret = await loadSharedSecret(friendUserId, masterKey);
  if (!secret) return null;
  return await decryptWithSharedSecret(secret, envelope);
}

/**
 * Combines multiple DH outputs into a single shared secret.
 *
 * Each DH result is concatenated in a fixed order and then hashed, so both sides
 * derive the same key as long as they agree on the ordering.
 */
async function combineDhOutputs(outputs: Uint8Array[]): Promise<Uint8Array> {
  await ready();
  const total = outputs.reduce((sum, o) => sum + o.length, 0);
  const concatenated = new Uint8Array(total);
  let offset = 0;
  for (const o of outputs) {
    concatenated.set(o, offset);
    offset += o.length;
  }
  return sodium.crypto_generichash(
    sodium.crypto_aead_xchacha20poly1305_ietf_KEYBYTES,
    concatenated,
    null,
  );
}

/**
 * Performs sender-side key agreement for a friend request.
 *
 * When the recipient's one-time prekey is supplied, this performs the full
 * X3DH triple/quadruple DH so the shared secret is bound to BOTH parties'
 * long-term identity keys AND the recipient's one-time prekey:
 *
 *   DH1 = DH(IK_A, SPK_B)   our identity agreement key  × their signed prekey
 *   DH2 = DH(EK_A, IK_B)    our ephemeral key           × their identity agreement key
 *   DH3 = DH(EK_A, SPK_B)   our ephemeral key           × their signed prekey
 *   DH4 = DH(EK_A, OPK_B)   our ephemeral key           × their one-time prekey
 *
 * Without a prekey it degrades to the legacy single DH (DH2 only), which keeps
 * backward compatibility with recipients that have no prekeys available.
 *
 * @param agreementPrivateKey - Our X25519 identity key agreement private key
 * @param signingPrivateKey - Our Ed25519 identity signing private key
 * @param recipientAgreementPublicKeyB64 - Recipient's X25519 identity agreement public key (base64)
 * @param recipientPrekeyPublicKeyB64 - Recipient's claimed one-time prekey public key (base64), optional
 */
export async function performSenderKeyAgreement(
  agreementPrivateKey: Uint8Array,
  signingPrivateKey: Uint8Array,
  recipientAgreementPublicKeyB64: string,
  recipientSignedPrekeyPublicKeyB64?: string,
  recipientOneTimePrekeyPublicKeyB64?: string,
  context?: HandshakeContext,
): Promise<{
  ephemeralPublicKeyB64: string;
  payloadCipher: CipherEnvelope;
  signatureB64: string;
  sharedSecret: Uint8Array;
  usedPrekey: boolean;
  protocolVersion: 1 | 2;
}> {
  await ready();

  // Generate ephemeral key pair
  const ephemeral = await generateEphemeralKeyPair();
  const recipientAgreementKey = fromBase64(recipientAgreementPublicKeyB64);

  let sharedSecret: Uint8Array;
  let usedPrekey = Boolean(recipientSignedPrekeyPublicKeyB64);
  let protocolVersion: 1 | 2 = 1;

  if (context) {
    // ── handshake-v2: two distinct prekey slots + associated-data KDF ──
    if (!recipientSignedPrekeyPublicKeyB64) {
      throw new Error("handshake-v2 requires a recipient signed prekey");
    }
    if (context.protocol !== "tripper-x3dh-v2") {
      throw new Error("Unsupported handshake-v2 protocol context");
    }
    if (
      (context.recipientOneTimePrekeyId != null) !==
      Boolean(recipientOneTimePrekeyPublicKeyB64)
    ) {
      throw new Error(
        "handshake-v2 one-time prekey id and public key must be provided together",
      );
    }

    protocolVersion = 2;
    usedPrekey = true;

    const recipientSignedPrekey = fromBase64(recipientSignedPrekeyPublicKeyB64);
    const recipientOneTimePrekey = recipientOneTimePrekeyPublicKeyB64
      ? fromBase64(recipientOneTimePrekeyPublicKeyB64)
      : null;

    // DH1 = IK_A × SPK_B
    const dh1 = await generateSharedSecret(agreementPrivateKey, recipientSignedPrekey);
    // DH2 = EK_A × IK_B
    const dh2 = await generateSharedSecret(ephemeral.privateKey, recipientAgreementKey);
    // DH3 = EK_A × SPK_B
    const dh3 = await generateSharedSecret(ephemeral.privateKey, recipientSignedPrekey);
    // DH4 = EK_A × OPK_B (optional; omitted when no one-time prekey exists)
    const dhOutputs = [dh1, dh2, dh3];
    if (recipientOneTimePrekey) {
      dhOutputs.push(
        await generateSharedSecret(ephemeral.privateKey, recipientOneTimePrekey),
      );
    }

    sharedSecret = deriveSharedSecretV2(dhOutputs, context);

    // Encrypt the greeting with the derived secret before signing, because the
    // signature must cover the exact ciphertext that is sent on the wire.
    const greeting = JSON.stringify({
      type: "handshake-v2",
      timestamp: Date.now(),
    });
    const payloadCipher = await encryptWithSharedSecret(
      sharedSecret,
      sodium.from_string(greeting),
    );

    const transcript = buildHandshakeTranscript(
      context,
      ephemeral.publicKey,
      payloadCipher,
    );
    const signature = sodium.crypto_sign_detached(transcript, signingPrivateKey);

    return {
      ephemeralPublicKeyB64: toBase64(ephemeral.publicKey),
      payloadCipher,
      signatureB64: toBase64(signature),
      sharedSecret,
      usedPrekey,
      protocolVersion,
    };
  }

  // ── handshake-v1 (legacy) ────────────────────────────────────────────
  if (recipientSignedPrekeyPublicKeyB64) {
    const recipientPrekey = fromBase64(recipientSignedPrekeyPublicKeyB64);

    // DH1: our long-term identity agreement key × their prekey
    const dh1 = await generateSharedSecret(agreementPrivateKey, recipientPrekey);
    // DH2: our ephemeral key × their long-term identity agreement key
    const dh2 = await generateSharedSecret(ephemeral.privateKey, recipientAgreementKey);
    // DH3: our ephemeral key × their prekey
    const dh3 = await generateSharedSecret(ephemeral.privateKey, recipientPrekey);
    // DH4: same prekey in the legacy format (signed prekey == one-time prekey)
    const dh4 = await generateSharedSecret(ephemeral.privateKey, recipientPrekey);

    sharedSecret = await combineDhOutputs([dh1, dh2, dh3, dh4]);
  } else {
    // Legacy single DH: DH(ephemeral_sk, identity_pk)
    sharedSecret = await generateSharedSecret(ephemeral.privateKey, recipientAgreementKey);
  }

  // Encrypt the "greeting" using shared secret to prove possession
  const greeting = JSON.stringify({
    type: "handshake-v1",
    timestamp: Date.now(),
  });
  const payloadCipher = await encryptWithSharedSecret(sharedSecret, sodium.from_string(greeting));

  // Sign the ephemeral public key with our identity (Ed25519) signing key
  const ephemeralPubB64 = toBase64(ephemeral.publicKey);
  const signature = sodium.crypto_sign_detached(ephemeral.publicKey, signingPrivateKey);
  const signatureB64 = toBase64(signature);

  return {
    ephemeralPublicKeyB64: ephemeralPubB64,
    payloadCipher,
    signatureB64,
    sharedSecret,
    usedPrekey,
    protocolVersion,
  };
}

/**
 * Performs receiver-side key agreement for a friend request.
 *
 * When our one-time prekey private key is supplied, this mirrors the sender's
 * X3DH quadruple DH exactly:
 *
 *   DH1 = DH(SPK_B, IK_A)   our prekey                 × sender's identity agreement key
 *   DH2 = DH(IK_B, EK_A)    our identity agreement key × sender's ephemeral key
 *   DH3 = DH(SPK_B, EK_A)   our prekey                 × sender's ephemeral key
 *   DH4 = DH(OPK_B, EK_A)   our one-time prekey        × sender's ephemeral key
 *
 * Without a prekey it degrades to the legacy single DH (DH2 only).
 *
 * @param identityPrivateKey - Our X25519 identity key agreement private key
 * @param senderEphemeralPublicKeyB64 - Sender's ephemeral public key (X25519, base64)
 * @param senderSignatureB64 - Sender's Ed25519 signature over their ephemeral key (base64)
 * @param senderIdentityPublicKeyB64 - Sender's Ed25519 signing public key (base64)
 * @param senderAgreementPublicKeyB64 - Sender's X25519 identity agreement public key (base64), optional
 * @param prekeyPrivateKey - Our one-time prekey private key, optional
 */
export async function performReceiverKeyAgreement(
  identityPrivateKey: Uint8Array,
  senderEphemeralPublicKeyB64: string,
  senderSignatureB64: string,
  senderIdentityPublicKeyB64: string,
  senderAgreementPublicKeyB64?: string,
  signedPrekeyPrivateKey?: Uint8Array,
  oneTimePrekeyPrivateKey?: Uint8Array,
  context?: HandshakeContext,
): Promise<Uint8Array> {
  await ready();

  const senderEphemeralKey = fromBase64(senderEphemeralPublicKeyB64);
  const senderSignature = fromBase64(senderSignatureB64);
  const senderIdentityKey = fromBase64(senderIdentityPublicKeyB64);

  if (context) {
    // ── handshake-v2 ──────────────────────────────────────────────────
    if (context.protocol !== "tripper-x3dh-v2") {
      throw new Error("Unsupported handshake-v2 protocol context");
    }
    if (!context.payloadCipher) {
      throw new Error("handshake-v2 verification requires the payload cipher");
    }
    if (!signedPrekeyPrivateKey) {
      throw new Error("handshake-v2 requires the signed prekey private key");
    }
    if (
      (context.recipientOneTimePrekeyId != null) !==
      Boolean(oneTimePrekeyPrivateKey)
    ) {
      throw new Error(
        "handshake-v2 one-time prekey id and private key must be provided together",
      );
    }
    if (!senderAgreementPublicKeyB64) {
      throw new Error("handshake-v2 requires the sender agreement key");
    }

    // Verify the transcript signature BEFORE doing any DH work.
    const transcript = buildHandshakeTranscript(
      context,
      senderEphemeralKey,
      context.payloadCipher,
    );
    const valid = sodium.crypto_sign_verify_detached(
      senderSignature,
      transcript,
      senderIdentityKey,
    );
    if (!valid) {
      throw new Error("Invalid handshake signature");
    }

    const senderAgreementKey = fromBase64(senderAgreementPublicKeyB64);

    // DH1 = SPK_B × IK_A
    const dh1 = await generateSharedSecret(signedPrekeyPrivateKey, senderAgreementKey);
    // DH2 = IK_B × EK_A
    const dh2 = await generateSharedSecret(identityPrivateKey, senderEphemeralKey);
    // DH3 = SPK_B × EK_A
    const dh3 = await generateSharedSecret(signedPrekeyPrivateKey, senderEphemeralKey);
    // DH4 = OPK_B × EK_A (optional)
    const dhOutputs = [dh1, dh2, dh3];
    if (oneTimePrekeyPrivateKey) {
      dhOutputs.push(
        await generateSharedSecret(oneTimePrekeyPrivateKey, senderEphemeralKey),
      );
    }

    return deriveSharedSecretV2(dhOutputs, context);
  }

  // ── handshake-v1 (legacy) ────────────────────────────────────────────
  // Verify the sender's signature on their ephemeral key
  const valid = sodium.crypto_sign_verify_detached(
    senderSignature,
    senderEphemeralKey,
    senderIdentityKey
  );

  if (!valid) {
    throw new Error("Invalid handshake signature");
  }

  if (signedPrekeyPrivateKey && senderAgreementPublicKeyB64) {
    const senderAgreementKey = fromBase64(senderAgreementPublicKeyB64);

    // DH1: our prekey × sender's identity agreement key
    const dh1 = await generateSharedSecret(signedPrekeyPrivateKey, senderAgreementKey);
    // DH2: our identity agreement key × sender's ephemeral key
    const dh2 = await generateSharedSecret(identityPrivateKey, senderEphemeralKey);
    // DH3: our prekey × sender's ephemeral key
    const dh3 = await generateSharedSecret(signedPrekeyPrivateKey, senderEphemeralKey);
    // DH4: legacy format reuses the same prekey
    const dh4 = await generateSharedSecret(signedPrekeyPrivateKey, senderEphemeralKey);

    return await combineDhOutputs([dh1, dh2, dh3, dh4]);
  }

  // Legacy single DH: DH(identity_sk, ephemeral_pk)
  return await generateSharedSecret(identityPrivateKey, senderEphemeralKey);
}

// Backwards-compatible aliases
export const shareEntryKey = encryptWithSharedSecret;
export const receiveSharedEntryKey = decryptWithSharedSecret;