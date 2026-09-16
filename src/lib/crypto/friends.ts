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
  } catch (error) {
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
 * Performs sender-side key agreement for a friend request.
 * Uses single Diffie-Hellman (X25519) between our ephemeral key and the recipient's identity key.
 * Returns handshake message components.
 *
 * @param agreementPrivateKey - Our X25519 key agreement private key
 * @param signingPrivateKey - Our Ed25519 signing private key
 * @param recipientAgreementPublicKeyB64 - Recipient's X25519 key agreement public key (base64)
 */
export async function performSenderKeyAgreement(
  agreementPrivateKey: Uint8Array,
  signingPrivateKey: Uint8Array,
  recipientAgreementPublicKeyB64: string,
): Promise<{
  ephemeralPublicKeyB64: string;
  payloadCipher: CipherEnvelope;
  signatureB64: string;
  sharedSecret: Uint8Array;
}> {
  await ready();

  // Generate ephemeral key pair
  const ephemeral = await generateEphemeralKeyPair();
  const recipientAgreementKey = fromBase64(recipientAgreementPublicKeyB64);

  // Compute single DH shared secret: DH(ephemeral_sk, identity_pk)
  const sharedSecret = await generateSharedSecret(ephemeral.privateKey, recipientAgreementKey);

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
  };
}

/**
 * Performs receiver-side key agreement for a friend request.
 * Uses single Diffie-Hellman (X25519) between our identity key and the sender's ephemeral key.
 * Returns the shared secret.
 *
 * @param identityPrivateKey - Our X25519 key agreement private key
 * @param senderEphemeralPublicKeyB64 - Sender's ephemeral public key (X25519, base64)
 * @param senderSignatureB64 - Sender's Ed25519 signature over their ephemeral key (base64)
 * @param senderIdentityPublicKeyB64 - Sender's Ed25519 signing public key (base64)
 */
export async function performReceiverKeyAgreement(
  identityPrivateKey: Uint8Array,
  senderEphemeralPublicKeyB64: string,
  senderSignatureB64: string,
  senderIdentityPublicKeyB64: string,
): Promise<Uint8Array> {
  await ready();

  const senderEphemeralKey = fromBase64(senderEphemeralPublicKeyB64);
  const senderSignature = fromBase64(senderSignatureB64);
  const senderIdentityKey = fromBase64(senderIdentityPublicKeyB64);

  // Verify the sender's signature on their ephemeral key
  const valid = sodium.crypto_sign_verify_detached(
    senderSignature,
    senderEphemeralKey,
    senderIdentityKey
  );

  if (!valid) {
    throw new Error("Invalid handshake signature");
  }

  // Compute single DH shared secret: DH(identity_sk, ephemeral_pk)
  return await generateSharedSecret(identityPrivateKey, senderEphemeralKey);
}

// Backwards-compatible aliases
export const shareEntryKey = encryptWithSharedSecret;
export const receiveSharedEntryKey = decryptWithSharedSecret;