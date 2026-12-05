import { describe, it, expect } from "vitest";
import { generateIdentityKeys } from "../identity";
import { fromBase64, toBase64 } from "../utils";
import {
  startInitiatorHandshake,
  acceptResponderHandshake,
  completeInitiatorHandshake,
} from "../friends";

async function setup() {
  const alice = await generateIdentityKeys();
  const bob = await generateIdentityKeys();
  return {
    alice,
    bob,
    aliceSigningPub: toBase64(alice.signingKey.publicKey),
    bobSigningPub: toBase64(bob.signingKey.publicKey),
  };
}

describe("handshake-v3", () => {
  it("derives the same shared secret on both sides", async () => {
    const { alice, bob, aliceSigningPub, bobSigningPub } = await setup();

    const started = await startInitiatorHandshake({
      initiatorSigningPublicKeyB64: aliceSigningPub,
      initiatorSigningPrivateKey: alice.signingKey.privateKey,
      recipientSigningPublicKeyB64: bobSigningPub,
    });

    const accepted = await acceptResponderHandshake({
      initiatorSigningPublicKeyB64: aliceSigningPub,
      initiatorAgreementPublicKeyB64: toBase64(alice.keyAgreementKey.publicKey),
      initiatorEphemeralPublicKeyB64: started.ephemeralPublicKeyB64,
      initiatorSignatureB64: started.signatureB64,
      recipientSigningPublicKeyB64: bobSigningPub,
      recipientSigningPrivateKey: bob.signingKey.privateKey,
      recipientAgreementPrivateKey: bob.keyAgreementKey.privateKey,
    });

    const initiatorSecret = await completeInitiatorHandshake({
      initiatorSigningPublicKeyB64: aliceSigningPub,
      recipientSigningPublicKeyB64: bobSigningPub,
      initiatorAgreementPrivateKey: alice.keyAgreementKey.privateKey,
      initiatorEphemeralPrivateKey: fromBase64(started.ephemeralPrivateKeyB64),
      recipientAgreementPublicKeyB64: toBase64(bob.keyAgreementKey.publicKey),
      recipientEphemeralPublicKeyB64: accepted.ephemeralPublicKeyB64,
      recipientPayloadCipher: accepted.payloadCipher,
      recipientSignatureB64: accepted.signatureB64,
    });

    expect(Array.from(initiatorSecret)).toEqual(Array.from(accepted.sharedSecret));
  });

  it("rejects a tampered initiator signature", async () => {
    const { alice, bob, aliceSigningPub, bobSigningPub } = await setup();

    const started = await startInitiatorHandshake({
      initiatorSigningPublicKeyB64: aliceSigningPub,
      initiatorSigningPrivateKey: alice.signingKey.privateKey,
      recipientSigningPublicKeyB64: bobSigningPub,
    });

    const tampered = fromBase64(started.signatureB64);
    tampered[0] ^= 0xff;

    await expect(
      acceptResponderHandshake({
        initiatorSigningPublicKeyB64: aliceSigningPub,
        initiatorAgreementPublicKeyB64: toBase64(alice.keyAgreementKey.publicKey),
        initiatorEphemeralPublicKeyB64: started.ephemeralPublicKeyB64,
        initiatorSignatureB64: toBase64(tampered),
        recipientSigningPublicKeyB64: bobSigningPub,
        recipientSigningPrivateKey: bob.signingKey.privateKey,
        recipientAgreementPrivateKey: bob.keyAgreementKey.privateKey,
      }),
    ).rejects.toThrow(/Invalid handshake signature/);
  });
});
