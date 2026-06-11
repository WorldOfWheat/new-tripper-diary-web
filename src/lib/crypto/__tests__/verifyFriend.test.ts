import { describe, expect, it } from 'vitest';
import { computeVerificationWords } from '../verifyFriend';
import { generateIdentityKeys } from '../identity';
import { ready, toBase64 } from '../utils';

describe('Crypto: verifyFriend (verification words)', () => {
    it('should generate 6 deterministic words from two identities and a shared secret', async () => {
        await ready();

        // Generate two identities (Alice and Bob)
        const alice = await generateIdentityKeys();
        const bob = await generateIdentityKeys();

        // Alice needs a fixed shared secret for the test (e.g. 32 zero bytes)
        const sharedSecret = new Uint8Array(32).fill(42);

        const words = await computeVerificationWords(
            toBase64(alice.signingKey.publicKey),
            toBase64(bob.signingKey.publicKey),
            sharedSecret,
        );

        expect(words).toHaveLength(6);
        words.forEach((word) => {
            expect(typeof word).toBe('string');
            expect(word.length).toBeGreaterThan(0);
        });
    });

    it('should produce the same words regardless of argument order', async () => {
        await ready();

        const alice = await generateIdentityKeys();
        const bob = await generateIdentityKeys();
        const sharedSecret = new Uint8Array(32).fill(42);

        // Alice computes with (alice_pk, bob_pk)
        const words1 = await computeVerificationWords(
            toBase64(alice.signingKey.publicKey),
            toBase64(bob.signingKey.publicKey),
            sharedSecret,
        );

        // Bob computes with (bob_pk, alice_pk) — should be identical
        const words2 = await computeVerificationWords(
            toBase64(bob.signingKey.publicKey),
            toBase64(alice.signingKey.publicKey),
            sharedSecret,
        );

        expect(words1).toEqual(words2);
    });

    it('should produce different words for different shared secrets', async () => {
        await ready();

        const alice = await generateIdentityKeys();
        const bob = await generateIdentityKeys();

        const sharedSecret1 = new Uint8Array(32).fill(1);
        const sharedSecret2 = new Uint8Array(32).fill(2);

        const words1 = await computeVerificationWords(
            toBase64(alice.signingKey.publicKey),
            toBase64(bob.signingKey.publicKey),
            sharedSecret1,
        );

        const words2 = await computeVerificationWords(
            toBase64(alice.signingKey.publicKey),
            toBase64(bob.signingKey.publicKey),
            sharedSecret2,
        );

        expect(words1).not.toEqual(words2);
    });

    it('should produce different words for different identities', async () => {
        await ready();

        const alice = await generateIdentityKeys();
        const bob = await generateIdentityKeys();
        const eve = await generateIdentityKeys();
        const sharedSecret = new Uint8Array(32).fill(42);

        const wordsAliceBob = await computeVerificationWords(
            toBase64(alice.signingKey.publicKey),
            toBase64(bob.signingKey.publicKey),
            sharedSecret,
        );

        const wordsAliceEve = await computeVerificationWords(
            toBase64(alice.signingKey.publicKey),
            toBase64(eve.signingKey.publicKey),
            sharedSecret,
        );

        expect(wordsAliceBob).not.toEqual(wordsAliceEve);
    });
});