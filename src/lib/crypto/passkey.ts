import sodium from 'libsodium-wrappers-sumo';
import type { CipherEnvelope } from './types';
import { fromBase64, ready, toBase64 } from './utils';
import {
  AAD_ENVELOPE_VERSION,
  envelopeAadForDecrypt,
  passkeyKekContext,
  passkeyMasterKeyAad,
} from './aad';

/**
 * Passkey-assisted Master Key unlock using the WebAuthn PRF extension.
 *
 * A passkey's PRF output is deterministic for a fixed salt, so it can be used
 * to derive a key-encryption key (KEK) that wraps the Master Key. The PRF
 * output and KEK never leave the browser; the server only stores the AEAD
 * envelope.
 */

export const PASSKEY_ENVELOPE_ALG = 'XChaCha20-Poly1305';

const PRF_SALT_LABEL = 'tripper-passkey-mk-wrap-v1';
const MASTER_KEY_BYTES = 32;
const PRF_OUTPUT_BYTES = 32;

let cachedPrfSalt: Uint8Array | null = null;

/** Stable 32-byte PRF salt for wrapping the Master Key. */
export const getPasskeyPrfSalt = async (): Promise<Uint8Array> => {
  await ready();
  if (!cachedPrfSalt) {
    cachedPrfSalt = sodium.crypto_hash_sha256(
      new TextEncoder().encode(PRF_SALT_LABEL),
    );
  }
  return new Uint8Array(cachedPrfSalt);
};

/** WebAuthn extension input requesting a PRF evaluation for the Master Key salt. */
export const passkeyPrfExtensionInput = async (): Promise<AuthenticationExtensionsClientInputs> => {
  const salt = await getPasskeyPrfSalt();
  return {
    prf: { eval: { first: salt } },
  } as unknown as AuthenticationExtensionsClientInputs;
};

export interface PasskeyPrfOutput {
  /** Whether the authenticator reported PRF support. */
  supported: boolean;
  /** 32-byte PRF output, or null if the authenticator did not return one. */
  output: Uint8Array | null;
}

interface PrfClientExtensionResults {
  prf?: {
    enabled?: boolean;
    results?: {
      first?: ArrayBuffer | ArrayBufferView | null;
    } | null;
  } | null;
}

function toUint8Array(value: unknown): Uint8Array | null {
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value.slice(0));
  }
  if (ArrayBuffer.isView(value)) {
    const view = value as ArrayBufferView;
    const copy = new Uint8Array(view.byteLength);
    copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
    return copy;
  }
  return null;
}

/**
 * Extracts the PRF output from a WebAuthn credential's client extension
 * results. Never send this value to the server.
 */
export const extractPasskeyPrfOutput = (credential: {
  getClientExtensionResults?: () => unknown;
}): PasskeyPrfOutput => {
  if (typeof credential.getClientExtensionResults !== 'function') {
    return { supported: false, output: null };
  }
  const results = credential.getClientExtensionResults() as
    | PrfClientExtensionResults
    | null
    | undefined;
  const prf = results?.prf;
  const output = toUint8Array(prf?.results?.first);
  return {
    supported: prf?.enabled === true || output !== null,
    output,
  };
};

/**
 * Derives the passkey KEK from a PRF output. Binding the owner user id and
 * credential id prevents a wrapped envelope from being replayed for another
 * user or passkey.
 */
export const derivePasskeyKek = async (
  prfOutput: Uint8Array,
  ownerUserId: string,
  credentialId: string,
): Promise<Uint8Array> => {
  await ready();
  if (prfOutput.length !== PRF_OUTPUT_BYTES) {
    throw new Error('Invalid PRF output length.');
  }
  const context = passkeyKekContext(ownerUserId, credentialId);
  const message = new Uint8Array(prfOutput.length + context.length);
  message.set(prfOutput, 0);
  message.set(context, prfOutput.length);
  return sodium.crypto_generichash(32, message, null);
};

/** Wraps the Master Key with a passkey-derived KEK (AAD-bound v2 envelope). */
export const wrapMasterKeyWithPasskey = async (
  masterKey: Uint8Array,
  kek: Uint8Array,
  ownerUserId: string,
  credentialId: string,
): Promise<CipherEnvelope> => {
  await ready();
  if (masterKey.length !== MASTER_KEY_BYTES) {
    throw new Error('Invalid master key length.');
  }

  const aad = passkeyMasterKeyAad(
    ownerUserId,
    credentialId,
    AAD_ENVELOPE_VERSION,
  );
  const nonce = sodium.randombytes_buf(
    sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES,
  );
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    masterKey,
    aad,
    null,
    nonce,
    kek,
  );

  return {
    ciphertext_b64: toBase64(ciphertext),
    alg: PASSKEY_ENVELOPE_ALG,
    nonce_b64: toBase64(nonce),
    aad_b64: toBase64(aad),
    version: AAD_ENVELOPE_VERSION,
  };
};

/** Unwraps a passkey-wrapped Master Key, validating owner/credential AAD. */
export const unwrapMasterKeyWithPasskey = async (
  envelope: CipherEnvelope,
  kek: Uint8Array,
  ownerUserId: string,
  credentialId: string,
): Promise<Uint8Array> => {
  await ready();

  if (envelope.alg !== PASSKEY_ENVELOPE_ALG) {
    throw new Error(`Unsupported algorithm: ${envelope.alg}`);
  }
  if (envelope.version < AAD_ENVELOPE_VERSION) {
    throw new Error('Passkey key envelope must be AAD-bound.');
  }

  const expectedAad = passkeyMasterKeyAad(
    ownerUserId,
    credentialId,
    envelope.version,
  );
  const ciphertext = fromBase64(envelope.ciphertext_b64);
  const nonce = fromBase64(envelope.nonce_b64);
  const aad = envelopeAadForDecrypt(envelope, expectedAad);

  let masterKey: Uint8Array;
  try {
    masterKey = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      ciphertext,
      aad,
      nonce,
      kek,
    );
  } catch {
    throw new Error('Failed to unwrap master key with passkey.');
  }

  if (masterKey.length !== MASTER_KEY_BYTES) {
    throw new Error('Invalid wrapped master key.');
  }
  return masterKey;
};
