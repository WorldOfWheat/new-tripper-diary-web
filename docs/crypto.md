# Client-Side E2EE Design

> 繁體中文：[zh-tw/crypto.md](zh-tw/crypto.md)

> All cryptography runs in the browser. The server stores ciphertext and public
> keys only. This document describes the primitives and flows implemented in
> `src/lib/crypto/`.

## Primitives

| Purpose | Primitive | Implementation |
| ------- | --------- | -------------- |
| Password → Master Key | Argon2id13 (`crypto_pwhash`, interactive limits) | libsodium-wrappers-sumo |
| Authenticated encryption | XChaCha20-Poly1305 IETF | libsodium |
| Signing | Ed25519 (`crypto_sign`) | libsodium |
| Key agreement | X25519 (`crypto_scalarmult`) | libsodium |
| Keyed hashing / KDF combine | BLAKE2b (`crypto_generichash`) | libsodium |
| Object checksums | SHA-256 | Web Crypto (`crypto.subtle.digest`) |

> Note: the verification-word derivation in `verifyFriend.ts` uses
> `crypto_generichash` (BLAKE2b-256). Some comments call it SHA-256; the code is
> the source of truth.

## Key hierarchy

```
master password
   │ Argon2id (salt + opslimit + memlimit, stored as kdf_params)
   ▼
Master Key (32 bytes, never sent to server)
   ├── wraps Ed25519 signing private key      ┐
   ├── wraps X25519 agreement private key     ├ identity bundle
   ├── wraps each retained prekey private key ┘
   │
   ├── wraps per-entry entry keys
   └── wraps per-friend shared secrets

entry payload ── encrypted by ── entry key (random 32 bytes)
```

The Master Key is held in memory during a session and cached in IndexedDB as hex
for 30 minutes (`MASTER_KEY_EXPIRY_MS`). The JWT/refresh token are **not** in
JS-readable storage — they are httpOnly cookies.

## Master key setup and verification

`setupMasterKey(password)`:

1. Derive the Master Key with Argon2id (`deriveMasterKey`), producing
   `salt_b64`, `opslimit`, `memlimit`.
2. Derive a deterministic Ed25519 key pair with the Master Key as the seed.
3. The **public** key is the verifier uploaded to the server. The KDF params are
   stored alongside it.

To prove possession later, the server issues a random challenge; the client
signs it with the seed-derived Ed25519 key (`signChallenge`), and the server
verifies the signature against the stored verifier. The Master Key itself never
leaves the device.

Changing the master password triggers a **re-key**: the client re-wraps the
identity private-key bundle and every stored prekey private key with the new
Master Key, and uploads them in one `/me/re-key` request. The server swaps all
wrapped blobs atomically.

## Crypto identity

`generateIdentityKeys()` creates:

- an **Ed25519** signing key pair (identity authentication), and
- an **X25519** agreement key pair (DH).

`wrapIdentityPrivateKeys(masterKey, identity, prekeyPrivateKeys)` serialises:

```json
{
  "signing_private_key_b64": "...",
  "agreement_private_key_b64": "...",
  "prekey_private_keys": [{ "prekey_id": 1, "private_key_b64": "..." }]
}
```

and wraps it as a `CipherEnvelope`. The server stores the public keys in
plaintext plus this wrapped bundle.

`resolveIdentityFromWrapped()` supports both the current bundle format and a
legacy format (where identity keys were derived directly from the Master Key),
so older accounts still work.

## Prekeys

- `generatePrekeys()` creates one-time X25519 key pairs.
- The **public** half is signed by the Ed25519 identity key and uploaded
  (`POST /me/prekeys`). Senders claim prekeys atomically; `handshake-v2` claims
  two (a signed-prekey slot and an optional one-time-prekey slot). The server
  enforces a unique
  `(user_id, prekey_id)` constraint, rejects stale `identity_version` uploads,
  and writes idempotently (`INSERT ... ON CONFLICT DO NOTHING`).
- The **private** half stays local and is uploaded **individually wrapped** to
  `/me/prekey-private-keys` (append-only: `INSERT ... ON CONFLICT DO NOTHING`).
  This prevents two devices refilling concurrently from clobbering each other.
- `POST /prekeys/claim` marks a prekey as claimed with a conditional
  `UPDATE ... WHERE claimed_by IS NULL`, so two concurrent claims cannot receive
  the same key. Claimed prekeys record `claimed_at`.
- Claims are rate-limited per `(claimer, target)` and per target, which prevents
  one account from draining another user's pool and forcing a weaker handshake.
- The receiver fetches exactly the prekey it needs by `prekey_id`, unwraps it
  with the Master Key, and completes the DH.
- Cleanup deletes claimed prekeys after `PREKEY_CLAIMED_RETENTION_DAYS` and
  unclaimed prekeys after `PREKEY_UNCLAIMED_EXPIRY_DAYS`.

## Friend handshake (handshake-v2)

> Older clients and existing handshakes still use `handshake-v1`. New
> handshakes are always `handshake-v2`; the receiver branches on the `type`
> field. A v2 failure is **not** silently downgraded to v1.

```mermaid
sequenceDiagram
    participant A as Sender
    participant S as Server
    participant B as Recipient
    A->>S: POST /prekeys/claim (B) ×2
    S-->>A: IK_B + SPK_B + optional OPK_B
    A->>A: verify Ed25519 signature on each prekey
    A->>A: derive sharedSecret, sign full transcript
    A->>S: POST /friends/requests (+ handshake-v2)
    S-->>B: GET incoming request / handshake messages
    B->>B: verify transcript signature, derive same secret
    B-->>A: compare 6-word safety code out-of-band
```

### Two prekey slots

`handshake-v2` claims **two distinct** prekeys from the recipient:

- a **signed-prekey slot** (`recipient_prekey_id`), and
- an optional **one-time-prekey slot** (`recipient_one_time_prekey_id`).

The client verifies the Ed25519 signature on **both** prekeys against the
recipient's identity signing key before using them. `verifyPrekeySignature()`
is mandatory in the main flow; a failed signature aborts the handshake.

### DH inputs

`performSenderKeyAgreement()` (initiator) with the recipient's identity
agreement key `IK_B`, signed prekey `SPK_B`, and optional one-time prekey
`OPK_B`:

```
DH1 = DH(IK_A, SPK_B)      sender identity  × recipient signed prekey
DH2 = DH(EK_A, IK_B)       sender ephemeral × recipient identity
DH3 = DH(EK_A, SPK_B)      sender ephemeral × recipient signed prekey
DH4 = DH(EK_A, OPK_B)      sender ephemeral × recipient one-time prekey (optional)
```

When no one-time prekey is available, DH4 is omitted (3-DH variant). The
implementation never duplicates DH3 as DH4.

### KDF and transcript binding

```
F       = 32 bytes of 0xFF (X25519 domain separator)
context = "tripper-x3dh-v2" || initiator_signing_pk || recipient_signing_pk
          || u32(signed_prekey_id) || u32(one_time_prekey_id)
sharedSecret = BLAKE2b-256(F || DH1 || DH2 || DH3 [|| DH4] || context)
```

The sender signs a **transcript** with its Ed25519 identity key:

```
transcript = context || ephemeral_public_key || canonical(payload_cipher)
signature  = Ed25519_sign(transcript)
```

`canonical(payload_cipher)` length-prefixes `alg`, `version`, `nonce_b64`,
`ciphertext_b64`, and `aad_b64`. This binds the identities, both prekey slots,
the ephemeral key, and the exact ciphertext. The receiver verifies the
transcript before doing any DH work (a bad signature throws
`Invalid handshake signature`).

The server also checks that both prekey ids belong to the recipient and were
claimed by the sender, and that `using_prekey.prekey_id` matches
`recipient_prekey_id`. This does not replace client-side verification; it only
rejects malformed/arbitrary ids.

### No silent downgrade

- If the sender cannot claim a signed prekey, the friend request is aborted with
  an error. It does **not** fall back to the legacy single-DH handshake.
- If the receiver cannot unwrap a prekey private key that the handshake names,
  the handshake is aborted. It does not silently derive a different secret.
- `handshake-v1` remains supported only for existing handshakes.

The derived shared secret is stored locally **and** uploaded wrapped by the
Master Key to `/friend-secrets`, so it can be restored after IndexedDB is
cleared or on a new device.

## Safety codes

`computeVerificationWords(mySigningPk, theirSigningPk, sharedSecret)`:

```
input = sorted(Ed25519_pk_A, Ed25519_pk_B) || sharedSecret
hash  = BLAKE2b-256(input)
words = [ WORD_LIST[hash[0..5]] ]        // 6 words from a 256-word list
```

Both sides derive the same six words out-of-band (read aloud / compare). If the
server substitutes an identity key during the handshake, the derived words
differ — this is the defence against a malicious server swapping keys.

The "view safety code" flow for an existing friend requires the stored shared
secret. There is **no** public-keys-only fallback, because that would produce
different words from the ones shown during the handshake.

## Local TOFU identity pinning

The client pins a friend's long-lived identity keys the first time it sees them
(Trust On First Use). Pins are stored in a **dedicated IndexedDB database**
(`tripper_diary_identity_pins`), not in `secureStorage`, because a 401 clears
`secureStorage` and would erase the trust history. Pins are scoped by the
signed-in owner user id, so multiple accounts on one browser do not share them.

A pin records:

```
ownerUserId, friendUserId,
signingPublicKeyB64, agreementPublicKeyB64, identityVersion,
firstSeenAt, lastSeenAt, verifiedAt
```

The check runs at every place friend identity keys are fetched:

| Flow | Behaviour |
| ---- | --------- |
| Sending a request (`handleAddFriend`) | Pin the recipient on first use; on a match, continue; on a mismatch, show the identity-change warning with the new safety code |
| Accepting a request (`handleAccept`) | Same check for the sender before deriving the shared secret |
| Viewing a safety code (`handleShowSecurityCode`) | On a mismatch, block and explain that the old code is invalid; the user must re-add the friend or verify the new key out-of-band |

On first use the pin is stored unverified. Confirming the six-word safety code
sets `verifiedAt`. A key mismatch is a **hard failure**: the pin is never
overwritten automatically. The handshake may still derive the new safety code so
the user can compare it with the other person, but the new key is only trusted
after the user explicitly confirms it (`trustChangedIdentity`). Viewing an
existing friend's code also marks the pin verified when the user clicks Done.

Limits of local TOFU:

- It does not protect the **first** contact. A malicious server can present a
  fake identity before any pin exists; the six-word safety code is still the
  first-contact defence.
- Pins are per-device. A new device or cleared site data starts TOFU again.
- It does not detect a server showing different key histories to different
  devices (equivocation). That requires a transparency log.

## Entry encryption

- `generateEntryKey()` — 32 random bytes.
- `wrapEntryKey(masterKey, entryKey)` / `unwrapEntryKey(...)` — XChaCha20-Poly1305
  envelope wrapped by the Master Key.
- The payload (text and images) is encrypted with the entry key. A wrapped
  **payload manifest** binds the object ids to the entry key; the entry row also
  stores the text/image object ids in plaintext so the server can authorise and
  presign downloads. Object *contents* remain encrypted.
- Every envelope carries `alg`, `nonce_b64`, optional `aad_b64`, and `version`;
  decryption rejects unsupported algorithms and failed authentication.

## Tags and local full-text search

- `title` and `tags` are **plaintext metadata** stored in PostgreSQL, alongside
  dates, word counts, and visibility. Tags are NFKC-normalized, casefolded for
  comparison, de-duplicated, and scoped per user. The server can therefore
  filter and aggregate them; the trade-off is that tag names are visible to the
  operator just like titles.
- Entry bodies remain encrypted, so full-text search runs in the browser.
  `searchIndex.ts` incrementally fetches the user's entries, decrypts their text
  (Master Key or the local fallback key), and caches it in the
  `tripper_diary_search` IndexedDB database. `searchText.ts` performs the
  scoring and snippet generation locally; nothing is uploaded.
- The index is keyed by `entry_id` and refreshed when `updated_at`, the title,
  or the tags change. Tag-only PATCH requests explicitly bump `updated_at` so
  the client notices.
- The index is plaintext at rest on the device. It is cleared on logout, 401,
  and user switch, but not merely by closing the tab. This is part of the local
  threat surface documented in `SECURITY.md`.

## Sharing entries with friends

`encryptEntryKeyForFriend(sharedSecret, entryKey)` wraps the entry key with the
friend's shared secret; the result is posted to `/shares` and stored as a
`Share`. The recipient fetches it via `/entries/share-key/{id}` and unwraps it
with the same shared secret. The recipient can then download and decrypt the
objects through `/objects/presign-download`.

Limitation: for a `friends`-visibility entry with **no** `Share` record, the
server only has the owner's master-key-wrapped copy and cannot re-wrap it for a
friend. The receiver gets 404. This is covered by
`e2e/friends-integration.spec.ts` and is intentionally asserted as current
(undesired) behaviour.

## Data recovery, export, and deletion

- **No Master Password recovery.** The Master Key is derived from the password
  and never stored server-side. If the password and all unlocked devices are
  lost, encrypted entries are unrecoverable.
- **Export is plaintext.** The ZIP archive produced by `exportArchive.ts` is
  decrypted on the device. It is outside the E2EE boundary; treat it as
  sensitive data and do not upload it to shared storage.
- **Deletion.** Deleting an entry removes its metadata and objects from the
  server, but copies in local exports, browser downloads, or operator backups
  are not automatically removed.
- **New device.** The wrapped identity bundle, prekey private keys, and friend
  secrets can be restored from the server after entering the Master Password;
  IndexedDB does not need to survive.

## Known limitations

- **No Double Ratchet.** The handshake derives a long-lived per-friend shared
  secret that is reused to wrap every shared entry key. If that secret (or the
  Master Key) leaks, past and future shares with that friend are exposed. The
  X3DH handshake provides forward secrecy for the initial agreement, not for the
  ongoing share stream.
- **The "signed prekey" slot is still a one-time prekey.** handshake-v2 uses two
  distinct one-time prekeys so DH3 and DH4 are independent, but there is no
  medium-term rotating signed prekey separate from the one-time pool.
- **First contact still needs the safety code.** Local TOFU pinning detects key
  changes after the first sighting, but a malicious server can present a fake
  identity before any pin exists. There is no key transparency log yet, so first
  contact and cross-device equivocation are not detected automatically.
- **No post-compromise security.** If a device is compromised while unlocked,
  the attacker can read the Master Key and future plaintext. There is no
  ratchet-based recovery.
- **Legacy handshakes.** `handshake-v1` remains supported for existing
  handshakes. Its DH3 and DH4 reuse the same prekey, so it has the historical
  limitations described above.

## Threat model

| Attacker capability | Mitigation |
| ------------------- | ---------- |
| Reads the database | All secrets are ciphertext; Master Key never stored |
| Reads S3 | Objects are encrypted with entry keys |
| Substitutes identity keys during handshake | Safety-code comparison fails; prekey signatures catch prekey-only swaps |
| Changes a previously pinned identity key | Local TOFU pin blocks the handshake until the user confirms the new safety code |
| Substitutes a prekey but keeps the identity key | Client-side Ed25519 prekey signature verification fails |
| Replays/tampers with handshake | Full-transcript signature (identities + prekey ids + ephemeral + payload) + AEAD authentication |
| Drains a victim's prekey pool | Atomic claim, unique prekey ids, per-target claim limits, and no silent downgrade |
| Clears local storage / new device | Wrapped identity bundle and friend secrets restore from server |
| Steals a signed-in browser | Limited to the in-memory Master Key lifetime; not defended against — use device security and logout |
| Injects script into the app (XSS) | Production CSP drops `unsafe-eval`; the Master Key is still readable while unlocked, so dependency and output hygiene matter |
| Compromises the web deployment | Can serve malicious JS; E2EE does not protect against a malicious client. Pin images, review changes, and use integrity controls for releases |

The server can still observe metadata (who talks to whom, entry sizes and
dates), drop messages, and deny service. It cannot read diary content or entry
keys.
