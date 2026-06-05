import sodium from 'libsodium-wrappers-sumo';
import { CipherEnvelope, KeyPair } from './types';
import { fromBase64, ready, toBase64 } from './utils';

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
 * 
 * @param myPrivateKey My X25519 Private Key
 * @param theirPublicKey Their X25519 Public Key
 * @returns The resulting Shared Secret (32 bytes), derived via BLAKE2b (as recommended to ensure uniform distribution)
 */
export const generateSharedSecret = async (myPrivateKey: Uint8Array, theirPublicKey: Uint8Array): Promise<Uint8Array> => {
  await ready();
  
  // Raw DH shared secret (X25519)
  const rawSharedSecret = sodium.crypto_scalarmult(myPrivateKey, theirPublicKey);
  
  // Hash the raw shared secret using generic hash (BLAKE2b) for better security properties
  // using 32 bytes output suitable for XChaCha20-Poly1305 key
  const hashedSharedSecret = sodium.crypto_generichash(
    sodium.crypto_aead_xchacha20poly1305_ietf_KEYBYTES,
    rawSharedSecret,
    null
  );
  
  return hashedSharedSecret;
};

/**
 * Encrypts a message (e.g. Handshake greeting or Entry Key) using the Shared Secret.
 */
export const encryptWithSharedSecret = async (sharedSecret: Uint8Array, payload: Uint8Array): Promise<CipherEnvelope> => {
  await ready();
  
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    payload,
    null,
    null,
    nonce,
    sharedSecret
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
      null,
      ciphertext,
      null,
      nonce,
      sharedSecret
    );
  } catch (error) {
    throw new Error('Failed to decrypt data with Shared Secret.');
  }
};

/**
 * Domain specific alias for sharing an entry key.
 */
export const shareEntryKey = encryptWithSharedSecret;

/**
 * Domain specific alias for receiving an entry key.
 */
export const receiveSharedEntryKey = decryptWithSharedSecret;
