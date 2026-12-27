import sodium from 'libsodium-wrappers-sumo';
import { CipherEnvelope, KeyPair } from './types';
import { fromBase64, fromString, ready, toBase64, toString } from './utils';
import {
  AAD_ENVELOPE_VERSION,
  envelopeAadForDecrypt,
  isAadEnvelope,
} from './aad';

export interface CryptoIdentity {
  signingKey: KeyPair;       // Ed25519
  keyAgreementKey: KeyPair;  // X25519
}

/**
 * Serialized form of the private keys that get wrapped by the Master Key.
 * Both identity private keys are stored so the identity can be fully restored on any device.
 */
export interface IdentityPrivateKeyBundle {
  signing_private_key_b64: string;   // Ed25519 secret key (64 bytes)
  agreement_private_key_b64: string; // X25519 secret key (32 bytes)
}

/** Raised when the decrypted identity payload is not a valid bundle (e.g. the legacy raw-key format). */
export class InvalidIdentityBundleError extends Error {}

function parseIdentityBundle(plaintext: Uint8Array): IdentityPrivateKeyBundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(toString(plaintext));
  } catch {
    throw new InvalidIdentityBundleError('Invalid identity private key bundle.');
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !(parsed as Partial<IdentityPrivateKeyBundle>).signing_private_key_b64 ||
    !(parsed as Partial<IdentityPrivateKeyBundle>).agreement_private_key_b64
  ) {
    throw new InvalidIdentityBundleError('Invalid identity private key bundle.');
  }
  return parsed as IdentityPrivateKeyBundle;
}

/**
 * Wraps the full identity private key bundle (Ed25519 signing + X25519 agreement)
 * using the Master Key. The public keys are stored in plaintext on the server.
 */
export const wrapIdentityPrivateKeys = async (
  masterKey: Uint8Array,
  identity: CryptoIdentity,
  expectedAad: Uint8Array,
): Promise<CipherEnvelope> => {
  const bundle: IdentityPrivateKeyBundle = {
    signing_private_key_b64: toBase64(identity.signingKey.privateKey),
    agreement_private_key_b64: toBase64(identity.keyAgreementKey.privateKey),
  };
  return encryptPrivateKey(masterKey, fromString(JSON.stringify(bundle)), expectedAad);
};

/**
 * Unwraps the identity private key bundle using the Master Key.
 * Throws if the Master Key is wrong, AAD does not match, or the data is corrupted.
 */
export const unwrapIdentityPrivateKeys = async (
  masterKey: Uint8Array,
  envelope: CipherEnvelope,
  expectedAad: Uint8Array,
): Promise<IdentityPrivateKeyBundle> => {
  const plaintext = await decryptPrivateKey(masterKey, envelope, expectedAad);
  return parseIdentityBundle(plaintext);
};

/**
 * Reconstructs a full CryptoIdentity (including public keys) from a wrapped bundle.
 * Public keys are derived from the private keys, so they are guaranteed to match.
 */
export const restoreIdentityFromBundle = async (
  bundle: IdentityPrivateKeyBundle
): Promise<CryptoIdentity> => {
  await ready();
  const signingPrivateKey = fromBase64(bundle.signing_private_key_b64);
  const agreementPrivateKey = fromBase64(bundle.agreement_private_key_b64);

  // Derive the Ed25519 public key from the secret key (libsodium stores pk||sk in the 64-byte secret key)
  const signingPublicKey = signingPrivateKey.slice(32);
  // Derive the X25519 public key from the secret key
  const agreementPublicKey = sodium.crypto_scalarmult_base(agreementPrivateKey);

  return {
    signingKey: { publicKey: signingPublicKey, privateKey: signingPrivateKey },
    keyAgreementKey: { publicKey: agreementPublicKey, privateKey: agreementPrivateKey },
  };
};

/**
 * Derives the LEGACY identity keys deterministically from the Master Key.
 *
 * Older versions of the app used the Master Key directly as the Ed25519 seed and
 * converted the signing key into the X25519 key agreement key. This meant that
 * changing the Master Key silently rotated the identity keys, invalidating all
 * existing friend handshakes.
 *
 * This helper is kept ONLY for migrating existing users: we re-wrap the already
 * derived keys instead of generating new ones, so their public keys (and thus
 * their friend handshakes) stay valid.
 */
export const deriveLegacyIdentityKeys = async (masterKey: Uint8Array): Promise<CryptoIdentity> => {
  await ready();

  const signingKeyPair = sodium.crypto_sign_seed_keypair(masterKey);
  const agreementPrivateKey = sodium.crypto_sign_ed25519_sk_to_curve25519(signingKeyPair.privateKey);
  const agreementPublicKey = sodium.crypto_sign_ed25519_pk_to_curve25519(signingKeyPair.publicKey);

  return {
    signingKey: {
      publicKey: signingKeyPair.publicKey,
      privateKey: signingKeyPair.privateKey,
    },
    keyAgreementKey: {
      publicKey: agreementPublicKey,
      privateKey: agreementPrivateKey,
    },
  };
};

/**
 * Resolves the full CryptoIdentity (both private keys) from the value stored on the server.
 *
 * The server stores `private_keys_wrapped_by_master` as a CipherEnvelope. Two formats exist:
 *   - NEW: a JSON bundle containing BOTH the Ed25519 signing key and the X25519 agreement key.
 *   - LEGACY: the raw Ed25519 signing key, with the agreement key deterministically derived
 *     from the master key (the old behaviour).
 *
 * This helper transparently supports both so callers (friend handshakes, etc.)
 * always get the correct long-lived identity keys.
 */
export const resolveIdentityFromWrapped = async (
  masterKey: Uint8Array,
  envelope: CipherEnvelope,
  expectedAad: Uint8Array,
): Promise<CryptoIdentity> => {
  try {
    const bundle = await unwrapIdentityPrivateKeys(masterKey, envelope, expectedAad);
    return await restoreIdentityFromBundle(bundle);
  } catch (err) {
    // Only the legacy v1 raw-key payload falls back to derived keys. A failed
    // AEAD/AAD check or a tampered v2 envelope must not silently downgrade.
    if (err instanceof InvalidIdentityBundleError && !isAadEnvelope(envelope)) {
      return await deriveLegacyIdentityKeys(masterKey);
    }
    throw err;
  }
};

/**
 * Generates a new Crypto Identity containing both Signing Key Pair and Key Agreement Key Pair.
 */
export const generateIdentityKeys = async (): Promise<CryptoIdentity> => {
  await ready();

  // Ed25519 Signing Key Pair
  const signingKey = sodium.crypto_sign_keypair();

  // X25519 Key Agreement Key Pair
  const keyAgreementKey = sodium.crypto_box_keypair();

  return {
    signingKey: {
      publicKey: signingKey.publicKey,
      privateKey: signingKey.privateKey,
    },
    keyAgreementKey: {
      publicKey: keyAgreementKey.publicKey,
      privateKey: keyAgreementKey.privateKey,
    },
  };
};

/**
 * Encrypts a private key using the Master Key.
 * We use XChaCha20-Poly1305 which is an authenticated encryption cipher (AEAD).
 */
export const encryptPrivateKey = async (
  masterKey: Uint8Array,
  privateKey: Uint8Array,
  aad: Uint8Array,
): Promise<CipherEnvelope> => {
  await ready();

  // XChaCha20-Poly1305 requires a 24-byte nonce
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);

  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    privateKey,
    aad,
    null, // No secret nonce
    nonce,
    masterKey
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
 * Decrypts a private key using the Master Key.
 */
export const decryptPrivateKey = async (
  masterKey: Uint8Array,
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
    const decrypted = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null, // nsec
      ciphertext,
      aad,
      nonce,
      masterKey
    );
    return decrypted;
  } catch {
    throw new Error('Failed to decrypt private key. Incorrect Master Key or corrupted data.');
  }
};
