import type { CipherEnvelope } from "./types";

/**
 * Domain-separated, canonical AAD builder for AEAD envelopes.
 *
 * Every field is length-prefixed so concatenation cannot be ambiguous.
 * AAD only contains public/contextual identifiers and purpose labels; it must
 * never include secrets or mutable metadata such as titles or tags.
 */
const AAD_DOMAIN = "tripper-aad-v1";

export const AAD_ENVELOPE_VERSION = 2;

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function u32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, false);
  return out;
}

function lengthPrefixed(bytes: Uint8Array): Uint8Array {
  return concatBytes([u32(bytes.length), bytes]);
}

function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

export function buildAad(
  purpose: string,
  fields: Array<string | number | null | undefined>,
): Uint8Array {
  const parts: Uint8Array[] = [
    lengthPrefixed(utf8(AAD_DOMAIN)),
    lengthPrefixed(utf8(purpose)),
  ];
  for (const field of fields) {
    parts.push(lengthPrefixed(utf8(field == null ? "" : String(field))));
  }
  return concatBytes(parts);
}

export function entryKeyAad(
  ownerUserId: string,
  textObjectId: string,
  imageObjectIds: string[],
): Uint8Array {
  return buildAad("entry-key", [
    ownerUserId,
    textObjectId,
    ...imageObjectIds,
  ]);
}

export function entryManifestAad(
  ownerUserId: string,
  textObjectId: string,
  imageObjectIds: string[],
): Uint8Array {
  return buildAad("entry-manifest", [
    ownerUserId,
    textObjectId,
    ...imageObjectIds,
  ]);
}

export function entryPayloadAad(
  ownerUserId: string,
  objectId: string,
  kind: "text_json" | "image",
): Uint8Array {
  return buildAad("entry-payload", [ownerUserId, objectId, kind]);
}

export function identityBundleAad(
  ownerUserId: string,
  identityVersion: number,
  signingPublicKeyB64: string,
  agreementPublicKeyB64: string,
): Uint8Array {
  return buildAad("identity-bundle", [
    ownerUserId,
    identityVersion,
    signingPublicKeyB64,
    agreementPublicKeyB64,
  ]);
}

export function friendSecretAad(
  ownerUserId: string,
  friendUserId: string,
): Uint8Array {
  return buildAad("friend-secret", [ownerUserId, friendUserId]);
}

export function pendingHandshakeKeyAad(
  ownerUserId: string,
  friendRequestId: string,
  recipientUserId: string,
): Uint8Array {
  return buildAad("pending-handshake-key", [
    ownerUserId,
    friendRequestId,
    recipientUserId,
  ]);
}

export function shareEntryKeyAad(
  fromUserId: string,
  toUserId: string,
  entryId: string,
): Uint8Array {
  return buildAad("share-entry-key", [fromUserId, toUserId, entryId]);
}

export function passkeyKekContext(
  ownerUserId: string,
  credentialId: string,
): Uint8Array {
  return buildAad("passkey-kek", [ownerUserId, credentialId]);
}

export function passkeyMasterKeyAad(
  ownerUserId: string,
  credentialId: string,
  version: number,
): Uint8Array {
  return buildAad("passkey-master-key", [
    ownerUserId,
    credentialId,
    version,
  ]);
}

export function recoveryKekContext(ownerUserId: string): Uint8Array {
  return buildAad("recovery-kek", [ownerUserId]);
}

export function recoveryMasterKeyAad(
  ownerUserId: string,
  version: number,
): Uint8Array {
  return buildAad("recovery-master-key", [ownerUserId, version]);
}

export function handshakeGreetingAad(
  context: {
    protocol: string;
    initiatorSigningPublicKeyB64: string;
    recipientSigningPublicKeyB64: string;
  },
  initiatorEphemeralPublicKeyB64: string,
  recipientEphemeralPublicKeyB64: string,
): Uint8Array {
  return buildAad("handshake-v3-greeting", [
    context.protocol,
    context.initiatorSigningPublicKeyB64,
    context.recipientSigningPublicKeyB64,
    initiatorEphemeralPublicKeyB64,
    recipientEphemeralPublicKeyB64,
  ]);
}

/** Whether an envelope claims to be an AAD-bound (v2+) envelope. */
export function isAadEnvelope(envelope: CipherEnvelope): boolean {
  return (
    envelope.version >= AAD_ENVELOPE_VERSION ||
    (envelope.aad_b64 != null && envelope.aad_b64 !== "")
  );
}

/**
 * Selects the AAD to pass to AEAD decryption.
 *
 * v2+ envelopes must be decrypted with the caller-reconstructed expected AAD
 * (never with the envelope's stored aad_b64). Legacy v1 envelopes were
 * encrypted without AAD and remain decryptable for migration.
 */
export function envelopeAadForDecrypt(
  envelope: CipherEnvelope,
  expectedAad: Uint8Array,
): Uint8Array | null {
  if (envelope.version >= AAD_ENVELOPE_VERSION) {
    if (!expectedAad) {
      throw new Error("Expected AAD is required for AAD-bound envelopes.");
    }
    return expectedAad;
  }
  return null;
}
