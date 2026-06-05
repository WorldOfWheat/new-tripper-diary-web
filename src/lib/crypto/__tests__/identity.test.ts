import { describe, expect, it } from 'vitest';
import { generateIdentityKeys, encryptPrivateKey, decryptPrivateKey } from '../identity';
import { setupMasterKey } from '../masterKey';
import { ready } from '../utils';

describe('Crypto: identity', () => {
  it('should generate valid identity keys', async () => {
    await ready();
    const identity = await generateIdentityKeys();
    
    // Ed25519 public keys are 32 bytes, private keys are 64 bytes
    expect(identity.signingKey.publicKey.length).toBe(32);
    expect(identity.signingKey.privateKey.length).toBe(64);
    
    // X25519 public keys and private keys are 32 bytes
    expect(identity.keyAgreementKey.publicKey.length).toBe(32);
    expect(identity.keyAgreementKey.privateKey.length).toBe(32);
  });

  it('should encrypt and decrypt a private key using the Master Key', async () => {
    await ready();
    
    const { masterKey } = await setupMasterKey('password');
    const identity = await generateIdentityKeys();
    
    // Encrypt the signing private key
    const envelope = await encryptPrivateKey(masterKey, identity.signingKey.privateKey);
    
    expect(envelope.alg).toBe('XChaCha20-Poly1305');
    expect(envelope.ciphertext_b64).toBeTruthy();
    expect(envelope.nonce_b64).toBeTruthy();
    
    // Decrypt it back
    const decryptedPrivateKey = await decryptPrivateKey(masterKey, envelope);
    
    // Should match the original private key exactly
    expect(decryptedPrivateKey).toEqual(identity.signingKey.privateKey);
  });

  it('should throw an error if decrypted with the wrong master key', async () => {
    await ready();
    
    const { masterKey: correctKey } = await setupMasterKey('password');
    const { masterKey: wrongKey } = await setupMasterKey('wrong-password');
    const identity = await generateIdentityKeys();
    
    const envelope = await encryptPrivateKey(correctKey, identity.signingKey.privateKey);
    
    await expect(decryptPrivateKey(wrongKey, envelope)).rejects.toThrow(/Failed to decrypt/);
  });
});
