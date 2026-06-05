import { describe, expect, it } from 'vitest';
import { 
  generateEntryKey, 
  wrapEntryKey, 
  unwrapEntryKey, 
  encryptEntryPayload, 
  decryptEntryPayload 
} from '../entries';
import { setupMasterKey } from '../masterKey';
import { fromString, toString, ready } from '../utils';

describe('Crypto: entries', () => {
  it('should generate an entry key of correct length', async () => {
    await ready();
    const entryKey = await generateEntryKey();
    expect(entryKey.length).toBe(32); // XChaCha20-Poly1305 key length
  });

  it('should wrap and unwrap the entry key using the master key', async () => {
    await ready();
    const { masterKey } = await setupMasterKey('my-password');
    const entryKey = await generateEntryKey();
    
    // Wrap
    const envelope = await wrapEntryKey(masterKey, entryKey);
    expect(envelope.ciphertext_b64).toBeTruthy();
    
    // Unwrap
    const unwrappedKey = await unwrapEntryKey(masterKey, envelope);
    expect(unwrappedKey).toEqual(entryKey);
  });

  it('should encrypt and decrypt a payload using the entry key', async () => {
    await ready();
    const entryKey = await generateEntryKey();
    
    const plaintextContent = 'Hello, this is my secret diary entry! 🚀';
    const payloadBytes = fromString(plaintextContent);
    
    // Encrypt
    const envelope = await encryptEntryPayload(entryKey, payloadBytes);
    expect(envelope.ciphertext_b64).toBeTruthy();
    
    // Decrypt
    const decryptedBytes = await decryptEntryPayload(entryKey, envelope);
    const decryptedContent = toString(decryptedBytes);
    
    expect(decryptedContent).toBe(plaintextContent);
  });

  it('should fail to decrypt payload with a wrong entry key', async () => {
    await ready();
    const correctEntryKey = await generateEntryKey();
    const wrongEntryKey = await generateEntryKey();
    
    const payloadBytes = fromString('Secret data');
    const envelope = await encryptEntryPayload(correctEntryKey, payloadBytes);
    
    await expect(decryptEntryPayload(wrongEntryKey, envelope)).rejects.toThrow(/Failed to decrypt/);
  });
});
