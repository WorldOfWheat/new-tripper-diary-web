import { describe, it, expect } from "vitest";
import { generateIdentityKeys } from "../identity";
import { deriveMasterKey } from "../masterKey";
import { fromBase64, toBase64 } from "../utils";
import {
  resolvePendingHandshakeKey,
  startInitiatorHandshake,
  unwrapPendingHandshakeKey,
  wrapPendingHandshakeKey,
} from "../friends";

describe("pending handshake key wrapping", () => {
  it("round-trips the initiator ephemeral private key", async () => {
    const alice = await generateIdentityKeys();
    const bob = await generateIdentityKeys();
    const { masterKey } = await deriveMasterKey("correct horse battery staple");

    const started = await startInitiatorHandshake({
      initiatorSigningPublicKeyB64: toBase64(alice.signingKey.publicKey),
      initiatorSigningPrivateKey: alice.signingKey.privateKey,
      recipientSigningPublicKeyB64: toBase64(bob.signingKey.publicKey),
    });

    const wrapped = await wrapPendingHandshakeKey(
      masterKey,
      fromBase64(started.ephemeralPrivateKeyB64),
    );
    const unwrapped = await unwrapPendingHandshakeKey(masterKey, wrapped);

    expect(toBase64(unwrapped)).toBe(started.ephemeralPrivateKeyB64);
  });

  it("rejects a different master key", async () => {
    const alice = await generateIdentityKeys();
    const bob = await generateIdentityKeys();
    const { masterKey } = await deriveMasterKey("password one");
    const { masterKey: wrongKey } = await deriveMasterKey("password two");

    const started = await startInitiatorHandshake({
      initiatorSigningPublicKeyB64: toBase64(alice.signingKey.publicKey),
      initiatorSigningPrivateKey: alice.signingKey.privateKey,
      recipientSigningPublicKeyB64: toBase64(bob.signingKey.publicKey),
    });

    const wrapped = await wrapPendingHandshakeKey(
      masterKey,
      fromBase64(started.ephemeralPrivateKeyB64),
    );

    await expect(
      unwrapPendingHandshakeKey(wrongKey, wrapped),
    ).rejects.toThrow(/Incorrect Master Key/);
  });

  it("supports legacy plaintext pending rows", async () => {
    const { masterKey } = await deriveMasterKey("password");
    const legacy = {
      friendRequestId: "request-1",
      recipientUserId: "user-1",
      ephemeralPrivateKeyB64: toBase64(new Uint8Array(32).fill(7)),
      initiatorSigningPublicKeyB64: "initiator",
      recipientSigningPublicKeyB64: "recipient",
      createdAt: Date.now(),
    };

    const resolved = await resolvePendingHandshakeKey(masterKey, legacy);
    expect(resolved).not.toBeNull();
    expect(toBase64(resolved as Uint8Array)).toBe(legacy.ephemeralPrivateKeyB64);
  });
});
