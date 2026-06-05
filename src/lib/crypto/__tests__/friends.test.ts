import { describe, expect, it } from 'vitest';
import { 
  generateEphemeralKeyPair, 
  generateSharedSecret, 
  encryptWithSharedSecret, 
  decryptWithSharedSecret, 
  shareEntryKey,
  receiveSharedEntryKey
} from '../friends';
import { generatePrekeys } from '../prekeys';
import { generateEntryKey } from '../entries';
import { fromString, toString, ready } from '../utils';

describe('Crypto: friends (Diffie-Hellman)', () => {
  it('should successfully perform a Diffie-Hellman key exchange and derive the same shared secret', async () => {
    await ready();
    
    // User B pre-generates prekeys
    const prekeysB = await generatePrekeys(1, 1);
    const prekeyB = prekeysB[0];
    
    // User A generates an ephemeral key pair to handshake with B
    const ephemeralKeyA = await generateEphemeralKeyPair();
    
    // User A computes shared secret
    const sharedSecretA = await generateSharedSecret(ephemeralKeyA.privateKey, prekeyB.publicKey);
    
    // User B receives ephemeralKeyA.publicKey and computes shared secret using prekeyB's private key
    const sharedSecretB = await generateSharedSecret(prekeyB.privateKey, ephemeralKeyA.publicKey);
    
    // They must match exactly!
    expect(sharedSecretA).toEqual(sharedSecretB);
    expect(sharedSecretA.length).toBe(32);
  });

  it('should allow two users to encrypt and decrypt messages using the shared secret', async () => {
    await ready();
    
    // Setup Shared Secret
    const ephemeralKeyA = await generateEphemeralKeyPair();
    const ephemeralKeyB = await generateEphemeralKeyPair(); // Just using ephemeral key as an example X25519 key for B
    
    const sharedSecretA = await generateSharedSecret(ephemeralKeyA.privateKey, ephemeralKeyB.publicKey);
    const sharedSecretB = await generateSharedSecret(ephemeralKeyB.privateKey, ephemeralKeyA.publicKey);
    
    const message = 'Hello B, I would like to be your friend!';
    const messageBytes = fromString(message);
    
    // A encrypts
    const envelope = await encryptWithSharedSecret(sharedSecretA, messageBytes);
    
    // B decrypts
    const decryptedBytes = await decryptWithSharedSecret(sharedSecretB, envelope);
    expect(toString(decryptedBytes)).toBe(message);
  });

  it('should allow sharing an entry key securely', async () => {
    await ready();
    
    // Setup Shared Secret
    const ephemeralKeyA = await generateEphemeralKeyPair();
    const ephemeralKeyB = await generateEphemeralKeyPair();
    const sharedSecretA = await generateSharedSecret(ephemeralKeyA.privateKey, ephemeralKeyB.publicKey);
    const sharedSecretB = await generateSharedSecret(ephemeralKeyB.privateKey, ephemeralKeyA.publicKey);
    
    // User A has an entry key
    const entryKey = await generateEntryKey();
    
    // A shares with B
    const envelope = await shareEntryKey(sharedSecretA, entryKey);
    
    // B receives and unwraps
    const receivedEntryKey = await receiveSharedEntryKey(sharedSecretB, envelope);
    
    expect(receivedEntryKey).toEqual(entryKey);
  });
});
