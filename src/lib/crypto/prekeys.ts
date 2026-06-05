import sodium from 'libsodium-wrappers-sumo';
import { Prekey } from './types';
import { ready, toBase64 } from './utils';

/**
 * Generates a batch of one-time Prekeys for asynchronous key agreement.
 * 
 * @param startId The starting ID for the prekeys
 * @param count The number of prekeys to generate
 */
export const generatePrekeys = async (startId: number, count: number): Promise<Prekey[]> => {
  await ready();
  
  const prekeys: Prekey[] = [];
  for (let i = 0; i < count; i++) {
    const keyPair = sodium.crypto_box_keypair();
    prekeys.push({
      id: startId + i,
      publicKey: keyPair.publicKey,
      privateKey: keyPair.privateKey,
    });
  }
  
  return prekeys;
};

/**
 * Signs a Prekey's public key using the user's Identity Signing Private Key (Ed25519).
 * 
 * @param signingPrivateKey The user's Identity Ed25519 private key
 * @param prekeyPublicKey The X25519 public key of the Prekey to be signed
 * @returns Base64 encoded signature
 */
export const signPrekeyPublic = async (signingPrivateKey: Uint8Array, prekeyPublicKey: Uint8Array): Promise<string> => {
  await ready();
  const signature = sodium.crypto_sign_detached(prekeyPublicKey, signingPrivateKey);
  return toBase64(signature);
};

/**
 * Verifies a Prekey's signature using the user's Identity Signing Public Key.
 * Useful for tests and potentially when verifying a claimed prekey.
 */
export const verifyPrekeySignature = async (
  signingPublicKey: Uint8Array,
  prekeyPublicKey: Uint8Array,
  signature_b64: string
): Promise<boolean> => {
  await ready();
  const signatureBytes = sodium.from_base64(signature_b64, sodium.base64_variants.ORIGINAL);
  return sodium.crypto_sign_verify_detached(signatureBytes, prekeyPublicKey, signingPublicKey);
};
