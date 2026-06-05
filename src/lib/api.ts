import { CipherEnvelope } from './crypto/types';

export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080';

// Custom error to differentiate offline server from other errors
export class ApiOfflineError extends Error {
  constructor() {
    super('API_OFFLINE');
    this.name = 'ApiOfflineError';
  }
}

let token: string | null = null;

export const setApiToken = (newToken: string | null) => {
  token = newToken;
};

// Safe request wrapper that checks for offline states
async function request(path: string, options: RequestInit = {}): Promise<any> {
  const headers = new Headers(options.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body && !(options.body instanceof Uint8Array || options.body instanceof Blob)) {
    headers.set('Content-Type', 'application/json');
  }

  try {
    const response = await fetch(`${API_URL}/api/v1${path}`, {
      ...options,
      headers,
    });

    if (response.status === 401) {
      // Clear token on auth error
      setApiToken(null);
    }

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({}));
      throw new Error(errBody?.error?.message || `API error: ${response.status}`);
    }

    // Handle 204 No Content
    if (response.status === 204) {
      return null;
    }

    return await response.json();
  } catch (err: any) {
    // Treat network failure as offline
    if (err instanceof TypeError && err.message.includes('Failed to fetch')) {
      throw new ApiOfflineError();
    }
    throw err;
  }
}

// Compute SHA-256 checksum of bytes in base64 format for S3 uploads
export async function computeSha256Base64(bytes: Uint8Array): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  const hashArray = new Uint8Array(hashBuffer);
  let binary = '';
  for (let i = 0; i < hashArray.byteLength; i++) {
    binary += String.fromCharCode(hashArray[i]);
  }
  return btoa(binary);
}

export interface ApiEntrySummary {
  entry_id: string;
  title: string;
  starred: boolean;
  occurred_on: string;
  created_at: string;
  updated_at: string;
}

export interface ApiEntryDetail {
  entry_id: string;
  title: string;
  starred: boolean;
  occurred_on: string;
  entry_key_wrapped_by_master: CipherEnvelope;
  payload_manifest_cipher: CipherEnvelope;
  payload_objects: {
    text_object_id: string;
    image_object_ids: string[];
  };
  created_at: string;
  updated_at: string;
}

export const api = {
  // Auth Challenge
  getChallenge: async (): Promise<{ challenge_id: string; challenge_b64: string }> => {
    return request('/me/master-key/challenge');
  },

  verifyChallenge: async (challengeId: string, proofB64: string): Promise<{ valid: boolean }> => {
    return request('/me/master-key/verify', {
      method: 'POST',
      body: JSON.stringify({ challenge_id: challengeId, proof_b64: proofB64 }),
    });
  },

  // Set Verifier on setup
  setVerifier: async (payload: {
    verifier_version: number;
    kdf_params: { name: string; m: number; t: number; p: number };
    salt_b64: string;
    verifier_b64: string;
  }): Promise<{ status: string }> => {
    return request('/me/master-key/verifier', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Set Crypto Identity
  setCryptoIdentity: async (payload: {
    identity_version: number;
    signing_public_key_b64: string;
    key_agreement_public_key_b64: string;
    private_keys_wrapped_by_master: CipherEnvelope;
    device_label: string;
  }): Promise<{ status: string }> => {
    return request('/me/crypto-identity', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  // Diaries Entries API
  getEntries: async (): Promise<{ entries: ApiEntrySummary[] }> => {
    return request('/entries');
  },

  getEntry: async (id: string): Promise<ApiEntryDetail> => {
    return request(`/entries/${id}`);
  },

  createEntry: async (payload: {
    title: string;
    starred: boolean;
    occurred_on: string;
    entry_key_wrapped_by_master: CipherEnvelope;
    payload_manifest_cipher: CipherEnvelope;
    payload_objects: { text_object_id: string; image_object_ids: string[] };
  }): Promise<{ entry_id: string }> => {
    return request('/entries', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateEntry: async (id: string, payload: {
    entry_key_wrapped_by_master: CipherEnvelope;
    payload_manifest_cipher: CipherEnvelope;
    payload_objects: { text_object_id: string; image_object_ids: string[] };
  }): Promise<void> => {
    return request(`/entries/${id}/payload`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteEntry: async (id: string): Promise<void> => {
    return request(`/entries/${id}`, {
      method: 'DELETE',
    });
  },

  // S3 Presigned Upload & Commit
  presignUpload: async (payload: {
    purpose: string;
    items: Array<{ kind: 'text_json' | 'image'; content_type: string; byte_size: number; checksum_sha256_b64: string }>;
  }): Promise<{
    upload_batch_id: string;
    objects: Array<{
      object_id: string;
      kind: 'text_json' | 'image';
      method: string;
      upload_url: string;
      headers: Record<string, string>;
    }>;
  }> => {
    return request('/objects/presign-upload', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  commitObjects: async (uploadBatchId: string, objectIds: string[]): Promise<void> => {
    return request('/objects/commit', {
      method: 'POST',
      body: JSON.stringify({
        upload_batch_id: uploadBatchId,
        objects: objectIds.map(id => ({ object_id: id })),
      }),
    });
  },

  // S3 Presigned Download URLs
  presignDownload: async (objectIds: string[]): Promise<{
    downloads: Array<{ object_id: string; method: string; download_url: string }>;
  }> => {
    return request('/objects/presign-download', {
      method: 'POST',
      body: JSON.stringify({
        objects: objectIds.map(id => ({ object_id: id })),
      }),
    });
  },

  // Direct upload bytes to S3 using PUT url
  uploadToS3: async (uploadUrl: string, headers: Record<string, string>, bytes: Uint8Array): Promise<void> => {
    const fetchHeaders = new Headers();
    Object.entries(headers).forEach(([k, v]) => {
      fetchHeaders.set(k, v);
    });

    try {
      const response = await fetch(uploadUrl, {
        method: 'PUT',
        headers: fetchHeaders,
        body: bytes as unknown as BodyInit,
      });

      if (!response.ok) {
        throw new Error(`S3 upload failed: ${response.status}`);
      }
    } catch (err) {
      if (err instanceof TypeError && err.message.includes('Failed to fetch')) {
        throw new ApiOfflineError();
      }
      throw err;
    }
  },

  // Friends & Prekey Sharing
  getFriends: async (): Promise<{ friends: Array<{ friendship_id: string; user: { user_id: string; display_name: string; avatar_url?: string }; created_at: string }> }> => {
    return request('/friends');
  },

  getIncomingRequests: async (): Promise<{ requests: Array<{ friend_request_id: string; from_user: { user_id: string; display_name: string }; status: string; created_at: string }> }> => {
    return request('/friends/requests/incoming');
  },

  acceptRequest: async (requestId: string): Promise<void> => {
    return request(`/friends/requests/${requestId}/accept`, {
      method: 'POST',
    });
  },

  sendRequest: async (payload: {
    to_user_id: string;
    using_prekey: { prekey_id: number; recipient_identity_version: number };
    handshake_message: any;
  }): Promise<void> => {
    return request('/friends/requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  claimPrekey: async (userId: string): Promise<{
    user_id: string;
    identity_version: number;
    signing_public_key_b64: string;
    key_agreement_public_key_b64: string;
    one_time_prekey: { prekey_id: number; public_key_b64: string; signature_b64: string };
  }> => {
    return request('/prekeys/claim', {
      method: 'POST',
      body: JSON.stringify({ user_id: userId }),
    });
  },
};
