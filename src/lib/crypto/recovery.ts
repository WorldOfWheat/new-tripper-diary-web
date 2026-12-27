import sodium from 'libsodium-wrappers-sumo';
import type { CipherEnvelope } from './types';
import { fromBase64, ready, toBase64 } from './utils';
import {
  AAD_ENVELOPE_VERSION,
  envelopeAadForDecrypt,
  recoveryKekContext,
  recoveryMasterKeyAad,
} from './aad';

/**
 * Recovery-passphrase Master Key recovery.
 *
 * The recovery passphrase is NOT used to derive the Master Key (that would
 * replace it). Instead it derives a KEK with Argon2id that wraps the existing
 * Master Key in an AAD-bound AEAD envelope. The passphrase, KDF output and
 * Master Key never leave the browser; the server only stores the envelope and
 * the public KDF parameters.
 */

export const RECOVERY_ENVELOPE_ALG = 'XChaCha20-Poly1305';
const MASTER_KEY_BYTES = 32;

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars, no 0/O/1/I
const RECOVERY_GROUPS = 7;
const RECOVERY_GROUP_LENGTH = 4; // 28 chars = 140 bits

export interface RecoveryKdfParams {
  salt_b64: string;
  opslimit: number;
  memlimit: number;
}

export interface RecoverySetup {
  envelope: CipherEnvelope;
  kdfParams: RecoveryKdfParams;
}

/** Generates a high-entropy recovery passphrase like `ABCD-EFGH-...` (140 bits). */
export function generateRecoveryPassphrase(): string {
  const total = RECOVERY_GROUPS * RECOVERY_GROUP_LENGTH;
  const bytes = new Uint8Array(total);
  globalThis.crypto.getRandomValues(bytes);
  const groups: string[] = [];
  for (let g = 0; g < RECOVERY_GROUPS; g++) {
    let group = '';
    for (let i = 0; i < RECOVERY_GROUP_LENGTH; i++) {
      // 256 is divisible by 32, so the modulo is unbiased.
      group += RECOVERY_ALPHABET[bytes[g * RECOVERY_GROUP_LENGTH + i] % 32];
    }
    groups.push(group);
  }
  return groups.join('-');
}

/** Canonicalizes user input: strips spaces/hyphens and uppercases. */
export function normalizeRecoveryPassphrase(passphrase: string): string {
  return passphrase.replace(/[\s-]+/g, '').toUpperCase();
}

/** Derives the 32-byte recovery KEK from the passphrase using Argon2id. */
export const deriveRecoveryKek = async (
  passphrase: string,
  kdfParams: RecoveryKdfParams,
  ownerUserId: string,
): Promise<Uint8Array> => {
  await ready();
  const normalized = normalizeRecoveryPassphrase(passphrase);
  if (!normalized) {
    throw new Error('Recovery passphrase is required.');
  }
  const salt = fromBase64(kdfParams.salt_b64);
  const opslimit = kdfParams.opslimit || sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE;
  const memlimit = kdfParams.memlimit || sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE;

  const raw = sodium.crypto_pwhash(
    32,
    normalized,
    salt,
    opslimit,
    memlimit,
    sodium.crypto_pwhash_ALG_ARGON2ID13,
  );

  // Domain-separate the KEK by owner user id (mirrors passkey KEK derivation).
  const context = recoveryKekContext(ownerUserId);
  const message = new Uint8Array(raw.length + context.length);
  message.set(raw, 0);
  message.set(context, raw.length);
  return sodium.crypto_generichash(32, message, null);
};

/** Wraps the Master Key with a recovery-passphrase-derived KEK. */
export const wrapMasterKeyWithRecovery = async (
  masterKey: Uint8Array,
  kek: Uint8Array,
  ownerUserId: string,
): Promise<CipherEnvelope> => {
  await ready();
  if (masterKey.length !== MASTER_KEY_BYTES) {
    throw new Error('Invalid master key length.');
  }

  const aad = recoveryMasterKeyAad(ownerUserId, AAD_ENVELOPE_VERSION);
  const nonce = sodium.randombytes_buf(
    sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES,
  );
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    masterKey,
    aad,
    null,
    nonce,
    kek,
  );

  return {
    ciphertext_b64: toBase64(ciphertext),
    alg: RECOVERY_ENVELOPE_ALG,
    nonce_b64: toBase64(nonce),
    aad_b64: toBase64(aad),
    version: AAD_ENVELOPE_VERSION,
  };
};

/** Unwraps the Master Key with a recovery-passphrase-derived KEK. */
export const unwrapMasterKeyWithRecovery = async (
  envelope: CipherEnvelope,
  kek: Uint8Array,
  ownerUserId: string,
): Promise<Uint8Array> => {
  await ready();

  if (envelope.alg !== RECOVERY_ENVELOPE_ALG) {
    throw new Error(`Unsupported algorithm: ${envelope.alg}`);
  }
  if (envelope.version < AAD_ENVELOPE_VERSION) {
    throw new Error('Recovery key envelope must be AAD-bound.');
  }

  const expectedAad = recoveryMasterKeyAad(ownerUserId, envelope.version);
  const ciphertext = fromBase64(envelope.ciphertext_b64);
  const nonce = fromBase64(envelope.nonce_b64);
  const aad = envelopeAadForDecrypt(envelope, expectedAad);

  let masterKey: Uint8Array;
  try {
    masterKey = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      ciphertext,
      aad,
      nonce,
      kek,
    );
  } catch {
    throw new Error('Failed to unwrap master key with recovery passphrase.');
  }

  if (masterKey.length !== MASTER_KEY_BYTES) {
    throw new Error('Invalid wrapped master key.');
  }
  return masterKey;
};

/**
 * Full enrollment helper: generates a fresh KDF salt and returns the envelope
 * plus KDF parameters to upload. `overrides` is intended for tests.
 */
export const createRecoveryEnvelope = async (
  masterKey: Uint8Array,
  passphrase: string,
  ownerUserId: string,
  overrides: Partial<RecoveryKdfParams> = {},
): Promise<RecoverySetup> => {
  await ready();
  const kdfParams: RecoveryKdfParams = {
    salt_b64:
      overrides.salt_b64 ??
      toBase64(sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES)),
    opslimit:
      overrides.opslimit ?? sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE,
    memlimit:
      overrides.memlimit ?? sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE,
  };
  const kek = await deriveRecoveryKek(passphrase, kdfParams, ownerUserId);
  const envelope = await wrapMasterKeyWithRecovery(masterKey, kek, ownerUserId);
  return { envelope, kdfParams };
};
