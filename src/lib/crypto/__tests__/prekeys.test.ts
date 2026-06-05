import { describe, expect, it } from 'vitest';
import { generatePrekeys, signPrekeyPublic, verifyPrekeySignature } from '../prekeys';
import { generateIdentityKeys } from '../identity';
import { ready } from '../utils';

describe('Crypto: prekeys', () => {
  it('should generate a batch of prekeys', async () => {
    await ready();
    const startId = 100;
    const count = 5;
    
    const prekeys = await generatePrekeys(startId, count);
    
    expect(prekeys.length).toBe(5);
    expect(prekeys[0].id).toBe(100);
    expect(prekeys[4].id).toBe(104);
    
    // Each prekey should be a valid X25519 keypair
    for (const prekey of prekeys) {
      expect(prekey.publicKey.length).toBe(32);
      expect(prekey.privateKey.length).toBe(32);
    }
  });

  it('should correctly sign and verify a prekey public key', async () => {
    await ready();
    
    const identity = await generateIdentityKeys();
    const prekeys = await generatePrekeys(1, 1);
    const prekey = prekeys[0];
    
    // Sign the prekey's public key
    const signature_b64 = await signPrekeyPublic(identity.signingKey.privateKey, prekey.publicKey);
    expect(signature_b64).toBeTruthy();
    
    // Verify the signature
    const isValid = await verifyPrekeySignature(identity.signingKey.publicKey, prekey.publicKey, signature_b64);
    expect(isValid).toBe(true);
  });

  it('should fail to verify a tampered prekey signature', async () => {
    await ready();
    
    const identity = await generateIdentityKeys();
    const prekeys1 = await generatePrekeys(1, 1);
    const prekeys2 = await generatePrekeys(2, 1);
    
    // Sign prekey 1
    const signature_b64 = await signPrekeyPublic(identity.signingKey.privateKey, prekeys1[0].publicKey);
    
    // Verify signature against prekey 2 should fail
    const isValid = await verifyPrekeySignature(identity.signingKey.publicKey, prekeys2[0].publicKey, signature_b64);
    expect(isValid).toBe(false);
  });
});
