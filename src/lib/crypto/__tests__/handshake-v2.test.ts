import { describe, expect, it } from "vitest";
import {
  performSenderKeyAgreement,
  performReceiverKeyAgreement,
  type HandshakeContext,
} from "../friends";
import { generateIdentityKeys } from "../identity";
import { generatePrekeys, signPrekeyPublic } from "../prekeys";
import { toBase64 } from "../utils";

/**
 * handshake-v2 uses two distinct prekey slots (a signed-prekey slot and an
 * optional one-time-prekey slot) and a context-bound KDF + transcript signature.
 */
async function setupV2Parties() {
  const alice = await generateIdentityKeys();
  const bob = await generateIdentityKeys();

  const prekeys = await generatePrekeys(1, 3);
  const signedPrekey = prekeys[0];
  const oneTimePrekey = prekeys[1];

  const signedPrekeySignature = await signPrekeyPublic(
    bob.signingKey.privateKey,
    signedPrekey.publicKey,
  );
  const oneTimePrekeySignature = await signPrekeyPublic(
    bob.signingKey.privateKey,
    oneTimePrekey.publicKey,
  );

  const senderContext: HandshakeContext = {
    protocol: "tripper-x3dh-v2",
    initiatorSigningPublicKeyB64: toBase64(alice.signingKey.publicKey),
    recipientSigningPublicKeyB64: toBase64(bob.signingKey.publicKey),
    recipientSignedPrekeyId: signedPrekey.id,
    recipientOneTimePrekeyId: oneTimePrekey.id,
  };

  const receiverContext: HandshakeContext = {
    protocol: "tripper-x3dh-v2",
    initiatorSigningPublicKeyB64: toBase64(alice.signingKey.publicKey),
    recipientSigningPublicKeyB64: toBase64(bob.signingKey.publicKey),
    recipientSignedPrekeyId: signedPrekey.id,
    recipientOneTimePrekeyId: oneTimePrekey.id,
  };

  return {
    alice,
    bob,
    signedPrekey,
    oneTimePrekey,
    signedPrekeySignature,
    oneTimePrekeySignature,
    senderContext,
    receiverContext,
  };
}

describe("Crypto: handshake-v2", () => {
  it("derives the same secret on both sides with two distinct prekeys", async () => {
    const {
      alice,
      bob,
      signedPrekey,
      oneTimePrekey,
      senderContext,
      receiverContext,
    } = await setupV2Parties();

    const sender = await performSenderKeyAgreement(
      alice.keyAgreementKey.privateKey,
      alice.signingKey.privateKey,
      toBase64(bob.keyAgreementKey.publicKey),
      toBase64(signedPrekey.publicKey),
      toBase64(oneTimePrekey.publicKey),
      senderContext,
    );
    expect(sender.protocolVersion).toBe(2);

    receiverContext.payloadCipher = sender.payloadCipher;
    const receiverSecret = await performReceiverKeyAgreement(
      bob.keyAgreementKey.privateKey,
      sender.ephemeralPublicKeyB64,
      sender.signatureB64,
      toBase64(alice.signingKey.publicKey),
      toBase64(alice.keyAgreementKey.publicKey),
      signedPrekey.privateKey,
      oneTimePrekey.privateKey,
      receiverContext,
    );

    expect(Array.from(receiverSecret)).toEqual(Array.from(sender.sharedSecret));
  });

  it("supports the 3-DH variant when no one-time prekey is available", async () => {
    const { alice, bob, signedPrekey, senderContext, receiverContext } =
      await setupV2Parties();
    senderContext.recipientOneTimePrekeyId = null;
    receiverContext.recipientOneTimePrekeyId = null;

    const sender = await performSenderKeyAgreement(
      alice.keyAgreementKey.privateKey,
      alice.signingKey.privateKey,
      toBase64(bob.keyAgreementKey.publicKey),
      toBase64(signedPrekey.publicKey),
      undefined,
      senderContext,
    );

    receiverContext.payloadCipher = sender.payloadCipher;
    const receiverSecret = await performReceiverKeyAgreement(
      bob.keyAgreementKey.privateKey,
      sender.ephemeralPublicKeyB64,
      sender.signatureB64,
      toBase64(alice.signingKey.publicKey),
      toBase64(alice.keyAgreementKey.publicKey),
      signedPrekey.privateKey,
      undefined,
      receiverContext,
    );

    expect(Array.from(receiverSecret)).toEqual(Array.from(sender.sharedSecret));
  });

  it("rejects a tampered payload ciphertext", async () => {
    const { alice, bob, signedPrekey, oneTimePrekey, senderContext, receiverContext } =
      await setupV2Parties();

    const sender = await performSenderKeyAgreement(
      alice.keyAgreementKey.privateKey,
      alice.signingKey.privateKey,
      toBase64(bob.keyAgreementKey.publicKey),
      toBase64(signedPrekey.publicKey),
      toBase64(oneTimePrekey.publicKey),
      senderContext,
    );

    const originalCiphertext = sender.payloadCipher.ciphertext_b64;
    const tamperedCiphertext =
      (originalCiphertext[0] === "A" ? "B" : "A") + originalCiphertext.slice(1);
    receiverContext.payloadCipher = {
      ...sender.payloadCipher,
      ciphertext_b64: tamperedCiphertext,
    };

    await expect(
      performReceiverKeyAgreement(
        bob.keyAgreementKey.privateKey,
        sender.ephemeralPublicKeyB64,
        sender.signatureB64,
        toBase64(alice.signingKey.publicKey),
        toBase64(alice.keyAgreementKey.publicKey),
        signedPrekey.privateKey,
        oneTimePrekey.privateKey,
        receiverContext,
      ),
    ).rejects.toThrow(/Invalid handshake signature/);
  });

  it("binds both identities: a different recipient signing key fails verification", async () => {
    const { alice, bob, signedPrekey, oneTimePrekey, senderContext, receiverContext } =
      await setupV2Parties();
    const eve = await generateIdentityKeys();

    const sender = await performSenderKeyAgreement(
      alice.keyAgreementKey.privateKey,
      alice.signingKey.privateKey,
      toBase64(bob.keyAgreementKey.publicKey),
      toBase64(signedPrekey.publicKey),
      toBase64(oneTimePrekey.publicKey),
      senderContext,
    );

    receiverContext.payloadCipher = sender.payloadCipher;
    receiverContext.recipientSigningPublicKeyB64 = toBase64(eve.signingKey.publicKey);

    await expect(
      performReceiverKeyAgreement(
        bob.keyAgreementKey.privateKey,
        sender.ephemeralPublicKeyB64,
        sender.signatureB64,
        toBase64(alice.signingKey.publicKey),
        toBase64(alice.keyAgreementKey.publicKey),
        signedPrekey.privateKey,
        oneTimePrekey.privateKey,
        receiverContext,
      ),
    ).rejects.toThrow(/Invalid handshake signature/);
  });

  it("produces a different secret from handshake-v1 for the same prekeys", async () => {
    const { alice, bob, signedPrekey, oneTimePrekey, senderContext } =
      await setupV2Parties();

    const v2 = await performSenderKeyAgreement(
      alice.keyAgreementKey.privateKey,
      alice.signingKey.privateKey,
      toBase64(bob.keyAgreementKey.publicKey),
      toBase64(signedPrekey.publicKey),
      toBase64(oneTimePrekey.publicKey),
      senderContext,
    );

    const v1 = await performSenderKeyAgreement(
      alice.keyAgreementKey.privateKey,
      alice.signingKey.privateKey,
      toBase64(bob.keyAgreementKey.publicKey),
      toBase64(signedPrekey.publicKey),
    );

    expect(v1.protocolVersion).toBe(1);
    expect(Array.from(v2.sharedSecret)).not.toEqual(Array.from(v1.sharedSecret));
  });
});
