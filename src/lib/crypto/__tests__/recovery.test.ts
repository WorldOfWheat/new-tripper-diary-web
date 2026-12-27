import sodium from 'libsodium-wrappers-sumo';
import { describe, expect, it } from 'vitest';
import {
  createRecoveryEnvelope,
  deriveRecoveryKek,
  generateRecoveryPassphrase,
  normalizeRecoveryPassphrase,
  unwrapMasterKeyWithRecovery,
  wrapMasterKeyWithRecovery,
} from '../recovery';
import { recoveryMasterKeyAad } from '../aad';
import { setupMasterKey } from '../masterKey';
import { ready, toBase64 } from '../utils';

const FAST_KDF = {
  opslimit: sodium.crypto_pwhash_OPSLIMIT_MIN,
  memlimit: sodium.crypto_pwhash_MEMLIMIT_MIN,
};

const SALT_B64 = toBase64(new Uint8Array(16).fill(3));

describe('Crypto: recovery passphrase', () => {
  it('generates a 140-bit formatted recovery passphrase', async () => {
    const a = generateRecoveryPassphrase();
    const b = generateRecoveryPassphrase();

    expect(a).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){6}$/);
    expect(a).not.toBe(b);
    expect(a).not.toMatch(/[01IO]/);
  });

  it('normalizes case, whitespace and hyphens', () => {
    expect(normalizeRecoveryPassphrase(' abcd-efgh  jklm ')).toBe(
      'ABCDEFGHJKLM',
    );
    expect(normalizeRecoveryPassphrase('AB-CD')).toBe(normalizeRecoveryPassphrase('abcd'));
  });

  it('derives a deterministic KEK bound to the user', async () => {
    await ready();
    const params = { ...FAST_KDF, salt_b64: SALT_B64 };

    const kek = await deriveRecoveryKek('ABCD-EFGH', params, 'user-1');
    const same = await deriveRecoveryKek('abcd efgh', params, 'user-1');
    expect(kek.length).toBe(32);
    expect(Array.from(same)).toEqual(Array.from(kek));

    const otherPass = await deriveRecoveryKek('ABCD-EFGX', params, 'user-1');
    const otherUser = await deriveRecoveryKek('ABCD-EFGH', params, 'user-2');
    expect(Array.from(otherPass)).not.toEqual(Array.from(kek));
    expect(Array.from(otherUser)).not.toEqual(Array.from(kek));
  });

  it('rejects an empty recovery passphrase', async () => {
    await ready();
    await expect(
      deriveRecoveryKek('  - ', { ...FAST_KDF, salt_b64: SALT_B64 }, 'user-1'),
    ).rejects.toThrow(/required/);
  });

  it('wraps and unwraps the master key', async () => {
    await ready();
    const { masterKey } = await setupMasterKey('my-password');
    const params = { ...FAST_KDF, salt_b64: SALT_B64 };
    const kek = await deriveRecoveryKek('ABCD-EFGH', params, 'user-1');

    const envelope = await wrapMasterKeyWithRecovery(masterKey, kek, 'user-1');
    expect(envelope.alg).toBe('XChaCha20-Poly1305');
    expect(envelope.version).toBe(2);
    expect(envelope.aad_b64).toBe(
      toBase64(recoveryMasterKeyAad('user-1', 2)),
    );

    const unwrapped = await unwrapMasterKeyWithRecovery(
      envelope,
      kek,
      'user-1',
    );
    expect(Array.from(unwrapped)).toEqual(Array.from(masterKey));
  });

  it('rejects unwrapping with a wrong KEK or user', async () => {
    await ready();
    const { masterKey } = await setupMasterKey('my-password');
    const params = { ...FAST_KDF, salt_b64: SALT_B64 };
    const kek = await deriveRecoveryKek('ABCD-EFGH', params, 'user-1');
    const envelope = await wrapMasterKeyWithRecovery(masterKey, kek, 'user-1');

    const wrongKek = await deriveRecoveryKek('ABCD-EFGX', params, 'user-1');
    await expect(
      unwrapMasterKeyWithRecovery(envelope, wrongKek, 'user-1'),
    ).rejects.toThrow(/Failed to unwrap/);
    await expect(
      unwrapMasterKeyWithRecovery(envelope, kek, 'user-2'),
    ).rejects.toThrow(/Failed to unwrap/);
  });

  it('rejects legacy or tampered envelopes', async () => {
    await ready();
    const { masterKey } = await setupMasterKey('my-password');
    const params = { ...FAST_KDF, salt_b64: SALT_B64 };
    const kek = await deriveRecoveryKek('ABCD-EFGH', params, 'user-1');
    const envelope = await wrapMasterKeyWithRecovery(masterKey, kek, 'user-1');

    await expect(
      unwrapMasterKeyWithRecovery({ ...envelope, version: 1 }, kek, 'user-1'),
    ).rejects.toThrow(/AAD-bound/);

    const tampered = {
      ...envelope,
      ciphertext_b64: toBase64(
        new Uint8Array(Array.from(atob(envelope.ciphertext_b64), (c) => c.charCodeAt(0))).fill(0),
      ),
    };
    await expect(
      unwrapMasterKeyWithRecovery(tampered, kek, 'user-1'),
    ).rejects.toThrow(/Failed to unwrap/);
  });

  it('createRecoveryEnvelope round-trips with the same passphrase', async () => {
    await ready();
    const { masterKey } = await setupMasterKey('my-password');
    const { envelope, kdfParams } = await createRecoveryEnvelope(
      masterKey,
      'ABCD-EFGH-IJKL-MNPQ-RSTU-VWXY-Z234',
      'user-1',
      FAST_KDF,
    );

    const kek = await deriveRecoveryKek(
      'abcd efgh ijkl mnpq rstu vwxy z234',
      kdfParams,
      'user-1',
    );
    const unwrapped = await unwrapMasterKeyWithRecovery(envelope, kek, 'user-1');
    expect(Array.from(unwrapped)).toEqual(Array.from(masterKey));
  });
});
