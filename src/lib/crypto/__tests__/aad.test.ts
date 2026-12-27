import sodium from 'libsodium-wrappers-sumo';
import { describe, expect, it } from 'vitest';
import {
  buildAad,
  envelopeAadForDecrypt,
  isAadEnvelope,
  shareEntryKeyAad,
} from '../aad';
import { decryptPrivateKey } from '../identity';
import {
  decryptWithSharedSecret,
  encryptWithSharedSecret,
} from '../friends';
import { fromBase64, fromString, ready, toBase64 } from '../utils';

describe('Crypto: AAD', () => {
  it('canonically separates purpose and field boundaries', () => {
    const a = buildAad('purpose', ['ab', 'c']);
    const b = buildAad('purpose', ['a', 'bc']);
    const c = buildAad('other', ['ab', 'c']);
    expect(Array.from(a)).not.toEqual(Array.from(b));
    expect(Array.from(a)).not.toEqual(Array.from(c));
  });

  it('distinguishes legacy v1 envelopes from v2 envelopes', () => {
    const expected = new Uint8Array([1, 2, 3]);
    const legacy = {
      ciphertext_b64: 'x',
      alg: 'XChaCha20-Poly1305',
      nonce_b64: 'y',
      version: 1,
    };
    const v2 = { ...legacy, version: 2, aad_b64: 'AQID' };

    expect(isAadEnvelope(legacy)).toBe(false);
    expect(envelopeAadForDecrypt(legacy, expected)).toBeNull();
    expect(isAadEnvelope(v2)).toBe(true);
    expect(envelopeAadForDecrypt(v2, expected)).toBe(expected);
    expect(isAadEnvelope({ ...legacy, aad_b64: '' })).toBe(false);
  });

  it('rejects shared-secret ciphertext under another share context', async () => {
    await ready();
    const secret = sodium.randombytes_buf(32);
    const aad = shareEntryKeyAad('alice', 'bob', 'entry-1');
    const wrongAad = shareEntryKeyAad('alice', 'bob', 'entry-2');

    const envelope = await encryptWithSharedSecret(
      secret,
      fromString('entry-key-bytes'),
      aad,
    );
    const decrypted = await decryptWithSharedSecret(secret, envelope, aad);
    expect(Array.from(decrypted)).toEqual(
      Array.from(fromString('entry-key-bytes')),
    );
    await expect(
      decryptWithSharedSecret(secret, envelope, wrongAad),
    ).rejects.toThrow(/Failed to decrypt/);
  });

  it('keeps legacy v1 envelopes decryptable without AAD', async () => {
    await ready();
    const key = sodium.randombytes_buf(32);
    const nonce = sodium.randombytes_buf(
      sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES,
    );
    const plaintext = fromString('legacy-private-key');
    const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
      plaintext,
      null,
      null,
      nonce,
      key,
    );
    const legacyEnvelope = {
      ciphertext_b64: toBase64(ciphertext),
      alg: 'XChaCha20-Poly1305',
      nonce_b64: toBase64(nonce),
      version: 1,
    };

    const decrypted = await decryptPrivateKey(
      key,
      legacyEnvelope,
      buildAad('ignored-for-v1', ['owner']),
    );
    expect(new TextDecoder().decode(decrypted)).toBe('legacy-private-key');
    expect(fromBase64(legacyEnvelope.nonce_b64)).toEqual(nonce);
  });
});
