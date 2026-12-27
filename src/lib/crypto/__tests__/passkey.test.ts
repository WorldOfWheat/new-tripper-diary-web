import sodium from 'libsodium-wrappers-sumo';
import { describe, expect, it } from 'vitest';
import {
  derivePasskeyKek,
  extractPasskeyPrfOutput,
  getPasskeyPrfSalt,
  unwrapMasterKeyWithPasskey,
  wrapMasterKeyWithPasskey,
} from '../passkey';
import { passkeyMasterKeyAad } from '../aad';
import { setupMasterKey } from '../masterKey';
import { ready, toBase64 } from '../utils';

async function makePrfOutput(fill = 7): Promise<Uint8Array> {
  await ready();
  return new Uint8Array(32).fill(fill);
}

describe('Crypto: passkey PRF master key unlock', () => {
  it('derives a stable 32-byte PRF salt', async () => {
    await ready();
    const saltA = await getPasskeyPrfSalt();
    const saltB = await getPasskeyPrfSalt();
    expect(saltA.length).toBe(32);
    expect(Array.from(saltA)).toEqual(Array.from(saltB));
  });

  it('derives a deterministic 32-byte KEK bound to user and credential', async () => {
    await ready();
    const prfOutput = await makePrfOutput();

    const kek = await derivePasskeyKek(prfOutput, 'user-1', 'cred-1');
    expect(kek.length).toBe(32);

    const same = await derivePasskeyKek(prfOutput, 'user-1', 'cred-1');
    expect(Array.from(same)).toEqual(Array.from(kek));

    const otherCredential = await derivePasskeyKek(prfOutput, 'user-1', 'cred-2');
    const otherUser = await derivePasskeyKek(prfOutput, 'user-2', 'cred-1');
    const otherPrf = await derivePasskeyKek(await makePrfOutput(8), 'user-1', 'cred-1');
    expect(Array.from(otherCredential)).not.toEqual(Array.from(kek));
    expect(Array.from(otherUser)).not.toEqual(Array.from(kek));
    expect(Array.from(otherPrf)).not.toEqual(Array.from(kek));
  });

  it('rejects PRF outputs with an unexpected length', async () => {
    await ready();
    await expect(
      derivePasskeyKek(new Uint8Array(16), 'user-1', 'cred-1'),
    ).rejects.toThrow(/Invalid PRF output length/);
  });

  it('wraps and unwraps the master key with a passkey KEK', async () => {
    await ready();
    const { masterKey } = await setupMasterKey('my-password');
    const prfOutput = await makePrfOutput();
    const kek = await derivePasskeyKek(prfOutput, 'user-1', 'cred-1');

    const envelope = await wrapMasterKeyWithPasskey(
      masterKey,
      kek,
      'user-1',
      'cred-1',
    );
    expect(envelope.alg).toBe('XChaCha20-Poly1305');
    expect(envelope.version).toBe(2);
    expect(envelope.aad_b64).toBe(
      toBase64(passkeyMasterKeyAad('user-1', 'cred-1', 2)),
    );

    const unwrapped = await unwrapMasterKeyWithPasskey(
      envelope,
      kek,
      'user-1',
      'cred-1',
    );
    expect(Array.from(unwrapped)).toEqual(Array.from(masterKey));
  });

  it('rejects unwrapping with a different KEK, user, or credential', async () => {
    await ready();
    const { masterKey } = await setupMasterKey('my-password');
    const prfOutput = await makePrfOutput();
    const kek = await derivePasskeyKek(prfOutput, 'user-1', 'cred-1');
    const envelope = await wrapMasterKeyWithPasskey(
      masterKey,
      kek,
      'user-1',
      'cred-1',
    );

    const wrongKek = await derivePasskeyKek(await makePrfOutput(9), 'user-1', 'cred-1');
    await expect(
      unwrapMasterKeyWithPasskey(envelope, wrongKek, 'user-1', 'cred-1'),
    ).rejects.toThrow(/Failed to unwrap/);

    await expect(
      unwrapMasterKeyWithPasskey(envelope, kek, 'user-2', 'cred-1'),
    ).rejects.toThrow(/Failed to unwrap/);

    await expect(
      unwrapMasterKeyWithPasskey(envelope, kek, 'user-1', 'cred-2'),
    ).rejects.toThrow(/Failed to unwrap/);
  });

  it('rejects tampered or legacy-format envelopes', async () => {
    await ready();
    const { masterKey } = await setupMasterKey('my-password');
    const prfOutput = await makePrfOutput();
    const kek = await derivePasskeyKek(prfOutput, 'user-1', 'cred-1');
    const envelope = await wrapMasterKeyWithPasskey(
      masterKey,
      kek,
      'user-1',
      'cred-1',
    );

    await expect(
      unwrapMasterKeyWithPasskey(
        { ...envelope, version: 1 },
        kek,
        'user-1',
        'cred-1',
      ),
    ).rejects.toThrow(/AAD-bound/);

    await expect(
      unwrapMasterKeyWithPasskey(
        { ...envelope, version: 3 },
        kek,
        'user-1',
        'cred-1',
      ),
    ).rejects.toThrow(/Failed to unwrap/);

    await expect(
      unwrapMasterKeyWithPasskey(
        { ...envelope, alg: 'Other' },
        kek,
        'user-1',
        'cred-1',
      ),
    ).rejects.toThrow(/Unsupported algorithm/);
  });

  it('extracts PRF outputs from WebAuthn client extension results', async () => {
    await ready();
    const prfBytes = new Uint8Array(32).fill(42);

    const fromArrayBuffer = extractPasskeyPrfOutput({
      getClientExtensionResults: () => ({
        prf: {
          enabled: true,
          results: { first: prfBytes.buffer.slice(0) },
        },
      }),
    });
    expect(fromArrayBuffer.supported).toBe(true);
    expect(Array.from(fromArrayBuffer.output ?? [])).toEqual(Array.from(prfBytes));

    const fromView = extractPasskeyPrfOutput({
      getClientExtensionResults: () => ({
        prf: {
          results: { first: new Uint8Array(prfBytes) },
        },
      }),
    });
    expect(fromView.supported).toBe(true);
    expect(Array.from(fromView.output ?? [])).toEqual(Array.from(prfBytes));

    const enabledOnly = extractPasskeyPrfOutput({
      getClientExtensionResults: () => ({ prf: { enabled: true } }),
    });
    expect(enabledOnly).toEqual({ supported: true, output: null });

    const unsupported = extractPasskeyPrfOutput({
      getClientExtensionResults: () => ({}),
    });
    expect(unsupported).toEqual({ supported: false, output: null });

    const missingMethod = extractPasskeyPrfOutput({});
    expect(missingMethod).toEqual({ supported: false, output: null });

    // Extraction must copy the buffer, not alias the credential-owned ArrayBuffer.
    const original = new Uint8Array(fromArrayBuffer.output ?? []);
    if (fromArrayBuffer.output) fromArrayBuffer.output[0] = 0;
    expect(original[0]).toBe(42);
    expect(sodium.memcmp(original, prfBytes)).toBe(true);
  });
});
