export interface CipherEnvelope {
  ciphertext_b64: string;
  alg: string;
  nonce_b64: string;
  aad_b64?: string;
  version: number;
}

export interface CryptoIdentityResponse {
  identity_version: number;
  signing_public_key_b64: string;
  key_agreement_public_key_b64: string;
  private_keys_wrapped_by_master: CipherEnvelope;
  device_label: string;
}

export interface CryptoIdentityUpsertRequest {
  identity_version: number;
  signing_public_key_b64: string;
  key_agreement_public_key_b64: string;
  private_keys_wrapped_by_master: CipherEnvelope;
  device_label: string;
}

export interface KeyPair {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
}

export interface Prekey extends KeyPair {
  id: number;
}