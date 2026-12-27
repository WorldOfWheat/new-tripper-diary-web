import { describe, expect, it } from 'vitest';
import {
  generateIdentityKeys,
  encryptPrivateKey,
  decryptPrivateKey,
  wrapIdentityPrivateKeys,
  unwrapIdentityPrivateKeys,
  restoreIdentityFromBundle,
  deriveLegacyIdentityKeys,
  resolveIdentityFromWrapped,
} from '../identity';
import { setupMasterKey } from '../masterKey';
import { identityBundleAad } from '../aad';
import { ready, toBase64 } from '../utils';

describe('Crypto: identity', () => {
  const testAad = identityBundleAad('owner-1', 1, 'signing-pk', 'agreement-pk');
  const otherAad = identityBundleAad('owner-2', 1, 'signing-pk', 'agreement-pk');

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
    const envelope = await encryptPrivateKey(masterKey, identity.signingKey.privateKey, testAad);

    expect(envelope.alg).toBe('XChaCha20-Poly1305');
    expect(envelope.ciphertext_b64).toBeTruthy();
    expect(envelope.nonce_b64).toBeTruthy();
    expect(envelope.version).toBe(2);

    // Decrypt it back
    const decryptedPrivateKey = await decryptPrivateKey(masterKey, envelope, testAad);

    // Should match the original private key exactly
    expect(decryptedPrivateKey).toEqual(identity.signingKey.privateKey);
  });

  it('should throw an error if decrypted with the wrong master key', async () => {
    await ready();

    const { masterKey: correctKey } = await setupMasterKey('password');
    const { masterKey: wrongKey } = await setupMasterKey('wrong-password');
    const identity = await generateIdentityKeys();

    const envelope = await encryptPrivateKey(correctKey, identity.signingKey.privateKey, testAad);

    await expect(decryptPrivateKey(wrongKey, envelope, testAad)).rejects.toThrow(/Failed to decrypt/);
  });

  it('should throw an error if decrypted with a different AAD context', async () => {
    await ready();

    const { masterKey } = await setupMasterKey('password');
    const identity = await generateIdentityKeys();
    const envelope = await encryptPrivateKey(masterKey, identity.signingKey.privateKey, testAad);

    await expect(decryptPrivateKey(masterKey, envelope, otherAad)).rejects.toThrow(/Failed to decrypt/);
  });

  it('should wrap and unwrap the full identity private key bundle', async () => {
    await ready();

    const { masterKey } = await setupMasterKey('password');
    const identity = await generateIdentityKeys();

    const envelope = await wrapIdentityPrivateKeys(masterKey, identity, testAad);
    expect(envelope.alg).toBe('XChaCha20-Poly1305');
    expect(envelope.version).toBe(2);

    const bundle = await unwrapIdentityPrivateKeys(masterKey, envelope, testAad);
    expect(bundle.signing_private_key_b64).toBe(toBase64(identity.signingKey.privateKey));
    expect(bundle.agreement_private_key_b64).toBe(toBase64(identity.keyAgreementKey.privateKey));
  });

  it('should restore identical public keys from a wrapped bundle', async () => {
    await ready();

    const { masterKey } = await setupMasterKey('password');
    const identity = await generateIdentityKeys();

    const envelope = await wrapIdentityPrivateKeys(masterKey, identity, testAad);
    const bundle = await unwrapIdentityPrivateKeys(masterKey, envelope, testAad);
    const restored = await restoreIdentityFromBundle(bundle);

    expect(toBase64(restored.signingKey.publicKey)).toBe(toBase64(identity.signingKey.publicKey));
    expect(toBase64(restored.signingKey.privateKey)).toBe(toBase64(identity.signingKey.privateKey));
    expect(toBase64(restored.keyAgreementKey.publicKey)).toBe(toBase64(identity.keyAgreementKey.publicKey));
    expect(toBase64(restored.keyAgreementKey.privateKey)).toBe(toBase64(identity.keyAgreementKey.privateKey));
  });

  it('should keep identity public keys stable across a master key change (re-wrap)', async () => {
    await ready();

    const { masterKey: oldKey } = await setupMasterKey('old-password');
    const { masterKey: newKey } = await setupMasterKey('new-password');
    const identity = await generateIdentityKeys();

    // Initial wrap with the old master key
    const oldEnvelope = await wrapIdentityPrivateKeys(oldKey, identity, testAad);

    // Re-key: unwrap with old, re-wrap with new (same identity)
    const bundle = await unwrapIdentityPrivateKeys(oldKey, oldEnvelope, testAad);
    const restored = await restoreIdentityFromBundle(bundle);
    const newEnvelope = await wrapIdentityPrivateKeys(newKey, restored, testAad);

    // The new envelope must be decryptable with the new key only
    const bundleAfter = await unwrapIdentityPrivateKeys(newKey, newEnvelope, testAad);
    const restoredAfter = await restoreIdentityFromBundle(bundleAfter);

    // Public keys MUST be unchanged — this is the whole point of the fix
    expect(toBase64(restoredAfter.signingKey.publicKey)).toBe(toBase64(identity.signingKey.publicKey));
    expect(toBase64(restoredAfter.keyAgreementKey.publicKey)).toBe(toBase64(identity.keyAgreementKey.publicKey));

    // The old key must no longer decrypt the new envelope
    await expect(unwrapIdentityPrivateKeys(oldKey, newEnvelope, testAad)).rejects.toThrow(/Failed to decrypt/);
  });

  it('should not fall back to legacy derivation when a v2 bundle fails AAD', async () => {
    await ready();

    const { masterKey } = await setupMasterKey('password');
    const identity = await generateIdentityKeys();
    const envelope = await wrapIdentityPrivateKeys(masterKey, identity, testAad);

    await expect(
      resolveIdentityFromWrapped(masterKey, envelope, otherAad),
    ).rejects.toThrow(/Failed to decrypt/);
  });

  it('should derive deterministic legacy identity keys from the master key', async () => {
    await ready();

    const { masterKey } = await setupMasterKey('password');

    const first = await deriveLegacyIdentityKeys(masterKey);
    const second = await deriveLegacyIdentityKeys(masterKey);

    // Deterministic: same master key → same identity
    expect(toBase64(first.signingKey.publicKey)).toBe(toBase64(second.signingKey.publicKey));
    expect(toBase64(first.keyAgreementKey.publicKey)).toBe(toBase64(second.keyAgreementKey.publicKey));

    // The legacy agreement key is the Ed25519 signing key converted to X25519
    expect(first.keyAgreementKey.privateKey.length).toBe(32);
    expect(first.keyAgreementKey.publicKey.length).toBe(32);
  });
});
