import sodium from 'libsodium-wrappers-sumo';
import { CipherEnvelope, KeyPair } from './types';
import { fromBase64, ready, toBase64 } from './utils';

export interface CryptoIdentity {
  signingKey: KeyPair;       // Ed25519
  keyAgreementKey: KeyPair;  // X25519
}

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
export const encryptPrivateKey = async (masterKey: Uint8Array, privateKey: Uint8Array): Promise<CipherEnvelope> => {
  await ready();
  
  // XChaCha20-Poly1305 requires a 24-byte nonce
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    privateKey,
    null, // No additional data (aad)
    null, // No secret nonce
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
 * Decrypts a private key using the Master Key.
 */
export const decryptPrivateKey = async (masterKey: Uint8Array, envelope: CipherEnvelope): Promise<Uint8Array> => {
  await ready();
  
  if (envelope.alg !== 'XChaCha20-Poly1305') {
    throw new Error(`Unsupported algorithm: ${envelope.alg}`);
  }
  
  const ciphertext = fromBase64(envelope.ciphertext_b64);
  const nonce = fromBase64(envelope.nonce_b64);
  
  try {
    const decrypted = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null, // nsec
      ciphertext,
      null, // aad
      nonce,
      masterKey
    );
    return decrypted;
  } catch (error) {
    throw new Error('Failed to decrypt private key. Incorrect Master Key or corrupted data.');
  }
};
