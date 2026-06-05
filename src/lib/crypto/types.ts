export interface CipherEnvelope {
  ciphertext_b64: string;
  alg: string;
  nonce_b64: string;
  aad_b64?: string;
  version: number;
}

export interface KeyPair {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
}

export interface Prekey extends KeyPair {
  id: number;
}
