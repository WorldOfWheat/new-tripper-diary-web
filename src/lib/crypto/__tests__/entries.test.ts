import { describe, expect, it } from 'vitest';
import { 
  generateEntryKey, 
  wrapEntryKey, 
  unwrapEntryKey, 
  encryptEntryPayload, 
  decryptEntryPayload 
} from '../entries';
import { setupMasterKey } from '../masterKey';
import { entryKeyAad, entryPayloadAad } from '../aad';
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
    const aad = entryKeyAad('owner-1', 'text-1', ['image-1', 'image-2']);
    
    // Wrap
    const envelope = await wrapEntryKey(masterKey, entryKey, aad);
    expect(envelope.ciphertext_b64).toBeTruthy();
    expect(envelope.version).toBe(2);
    
    // Unwrap
    const unwrappedKey = await unwrapEntryKey(masterKey, envelope, aad);
    expect(unwrappedKey).toEqual(entryKey);
  });

  it('should reject an entry key wrapped for a different entry context', async () => {
    await ready();
    const { masterKey } = await setupMasterKey('my-password');
    const entryKey = await generateEntryKey();
    const aad = entryKeyAad('owner-1', 'text-1', []);
    const otherAad = entryKeyAad('owner-1', 'text-2', []);

    const envelope = await wrapEntryKey(masterKey, entryKey, aad);
    await expect(unwrapEntryKey(masterKey, envelope, otherAad)).rejects.toThrow(/Failed to unwrap/);
  });

  it('should encrypt and decrypt a payload using the entry key', async () => {
    await ready();
    const entryKey = await generateEntryKey();
    const aad = entryPayloadAad('owner-1', 'text-1', 'text_json');
    
    const plaintextContent = 'Hello, this is my secret diary entry! 🚀';
    const payloadBytes = fromString(plaintextContent);
    
    // Encrypt
    const envelope = await encryptEntryPayload(entryKey, payloadBytes, aad);
    expect(envelope.ciphertext_b64).toBeTruthy();
    expect(envelope.version).toBe(2);
    
    // Decrypt
    const decryptedBytes = await decryptEntryPayload(entryKey, envelope, aad);
    const decryptedContent = toString(decryptedBytes);
    
    expect(decryptedContent).toBe(plaintextContent);
  });

  it('should fail to decrypt payload with a wrong entry key', async () => {
    await ready();
    const correctEntryKey = await generateEntryKey();
    const wrongEntryKey = await generateEntryKey();
    const aad = entryPayloadAad('owner-1', 'text-1', 'text_json');
    
    const payloadBytes = fromString('Secret data');
    const envelope = await encryptEntryPayload(correctEntryKey, payloadBytes, aad);
    
    await expect(decryptEntryPayload(wrongEntryKey, envelope, aad)).rejects.toThrow(/Failed to decrypt/);
  });

  it('should reject payload decrypted with a different object context', async () => {
    await ready();
    const entryKey = await generateEntryKey();
    const aad = entryPayloadAad('owner-1', 'text-1', 'text_json');
    const wrongAad = entryPayloadAad('owner-1', 'image-1', 'image');

    const envelope = await encryptEntryPayload(entryKey, fromString('Secret data'), aad);
    await expect(decryptEntryPayload(entryKey, envelope, wrongAad)).rejects.toThrow(/Failed to decrypt/);
  });
});
