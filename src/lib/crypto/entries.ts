import sodium from 'libsodium-wrappers-sumo';
import { CipherEnvelope } from './types';
import { fromBase64, ready, toBase64 } from './utils';

/**
 * Generates a random symmetric key (32 bytes) for an entry.
 */
export const generateEntryKey = async (): Promise<Uint8Array> => {
  await ready();
  return sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_KEYBYTES);
};

/**
 * Wraps (encrypts) an Entry Key using the Master Key.
 */
export const wrapEntryKey = async (masterKey: Uint8Array, entryKey: Uint8Array): Promise<CipherEnvelope> => {
  await ready();
  
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    entryKey,
    null,
    null,
    nonce,
    masterKey
  );

  return {
    ciphertext_b64: toBase64(ciphertext),
    alg: 'XChaCha20-Poly1305',
    nonce_b64: toBase64(nonce),
    version: 1,
  };
};

/**
 * Unwraps (decrypts) an Entry Key using the Master Key.
 */
export const unwrapEntryKey = async (masterKey: Uint8Array, envelope: CipherEnvelope): Promise<Uint8Array> => {
  await ready();
  
  if (envelope.alg !== 'XChaCha20-Poly1305') {
    throw new Error(`Unsupported algorithm: ${envelope.alg}`);
  }
  
  const ciphertext = fromBase64(envelope.ciphertext_b64);
  const nonce = fromBase64(envelope.nonce_b64);
  
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      ciphertext,
      null,
      nonce,
      masterKey
    );
  } catch (error) {
    throw new Error('Failed to unwrap entry key.');
  }
};

/**
 * Encrypts an entry payload (e.g. text content or manifest) using the Entry Key.
 */
export const encryptEntryPayload = async (entryKey: Uint8Array, payload: Uint8Array): Promise<CipherEnvelope> => {
  await ready();
  
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    payload,
    null,
    null,
    nonce,
    entryKey
  );

  return {
    ciphertext_b64: toBase64(ciphertext),
    alg: 'XChaCha20-Poly1305',
    nonce_b64: toBase64(nonce),
    version: 1,
  };
};

/**
 * Decrypts an entry payload using the Entry Key.
 */
export const decryptEntryPayload = async (entryKey: Uint8Array, envelope: CipherEnvelope): Promise<Uint8Array> => {
  await ready();
  
  if (envelope.alg !== 'XChaCha20-Poly1305') {
    throw new Error(`Unsupported algorithm: ${envelope.alg}`);
  }
  
  const ciphertext = fromBase64(envelope.ciphertext_b64);
  const nonce = fromBase64(envelope.nonce_b64);
  
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      ciphertext,
      null,
      nonce,
      entryKey
    );
  } catch (error) {
    throw new Error('Failed to decrypt entry payload.');
  }
};
