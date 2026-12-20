import { describe, expect, it } from "vitest";
import {
  IdentityKeyChangedError,
  fingerprintIdentity,
  fingerprintPin,
  forgetPinnedIdentity,
  getPinnedIdentity,
  markIdentityVerified,
  pinOrVerifyIdentity,
  trustChangedIdentity,
  type IdentityLike,
} from "../identityPin";

function identity(
  userId: string,
  signing = "signing-key-a",
  agreement = "agreement-key-a",
  version = 1,
): IdentityLike {
  return {
    user_id: userId,
    signing_public_key_b64: signing,
    key_agreement_public_key_b64: agreement,
    identity_version: version,
  };
}

describe("identityPin (local TOFU)", () => {
  it("pins an identity on first use", async () => {
    const owner = "owner-tofu-new";
    const friend = "friend-tofu-new";

    expect(await getPinnedIdentity(owner, friend)).toBeNull();
    const pin = await pinOrVerifyIdentity(owner, identity(friend));

    expect(pin.signingPublicKeyB64).toBe("signing-key-a");
    expect(pin.agreementPublicKeyB64).toBe("agreement-key-a");
    expect(pin.verifiedAt).toBeNull();
    expect((await getPinnedIdentity(owner, friend))?.friendUserId).toBe(friend);
  });

  it("accepts the same keys on later fetches", async () => {
    const owner = "owner-tofu-match";
    const friend = "friend-tofu-match";

    await pinOrVerifyIdentity(owner, identity(friend));
    const pin = await pinOrVerifyIdentity(owner, identity(friend));
    expect(pin.signingPublicKeyB64).toBe("signing-key-a");
  });

  it("throws when the signing key changes and keeps the old pin", async () => {
    const owner = "owner-tofu-signing";
    const friend = "friend-tofu-signing";

    await pinOrVerifyIdentity(owner, identity(friend));

    await expect(
      pinOrVerifyIdentity(owner, identity(friend, "signing-key-b")),
    ).rejects.toBeInstanceOf(IdentityKeyChangedError);

    const pin = await getPinnedIdentity(owner, friend);
    expect(pin?.signingPublicKeyB64).toBe("signing-key-a");
  });

  it("throws when the agreement key changes", async () => {
    const owner = "owner-tofu-agreement";
    const friend = "friend-tofu-agreement";

    await pinOrVerifyIdentity(owner, identity(friend));

    await expect(
      pinOrVerifyIdentity(owner, identity(friend, "signing-key-a", "agreement-key-b")),
    ).rejects.toBeInstanceOf(IdentityKeyChangedError);
  });

  it("marks a matching pin as verified after safety-code confirmation", async () => {
    const owner = "owner-tofu-verified";
    const friend = "friend-tofu-verified";

    await pinOrVerifyIdentity(owner, identity(friend));
    await markIdentityVerified(owner, friend);

    const pin = await getPinnedIdentity(owner, friend);
    expect(pin?.verifiedAt).not.toBeNull();
  });

  it("only overwrites a changed pin through explicit trust", async () => {
    const owner = "owner-tofu-trust";
    const friend = "friend-tofu-trust";

    await pinOrVerifyIdentity(owner, identity(friend));
    const trust = await trustChangedIdentity(
      owner,
      identity(friend, "signing-key-b", "agreement-key-b"),
    );

    expect(trust.signingPublicKeyB64).toBe("signing-key-b");
    expect(trust.verifiedAt).not.toBeNull();
    const pin = await getPinnedIdentity(owner, friend);
    expect(pin?.agreementPublicKeyB64).toBe("agreement-key-b");
  });

  it("forgets a pin only when explicitly requested", async () => {
    const owner = "owner-tofu-forget";
    const friend = "friend-tofu-forget";

    await pinOrVerifyIdentity(owner, identity(friend));
    await forgetPinnedIdentity(owner, friend);
    expect(await getPinnedIdentity(owner, friend)).toBeNull();
  });

  it("scopes pins by owner user id", async () => {
    const friend = "friend-tofu-scope";

    await pinOrVerifyIdentity("owner-one", identity(friend));
    expect(await getPinnedIdentity("owner-two", friend)).toBeNull();
  });

  it("produces stable fingerprints for the same key pair", async () => {
    const pinLike = {
      signingPublicKeyB64: "signing-key-a",
      agreementPublicKeyB64: "agreement-key-a",
    };
    const pin = await pinOrVerifyIdentity("owner-fp", identity("friend-fp"));
    const fpFromIdentity = await fingerprintIdentity(identity("friend-fp"));
    const fpFromPin = await fingerprintPin(pin);

    expect(fpFromIdentity).toBe(fpFromPin);
    expect(fpFromIdentity).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
    expect(fpFromIdentity).toBe(
      await fingerprintIdentity({
        ...identity("friend-fp"),
        ...pinLike,
      } as IdentityLike),
    );
  });
});
