# Changelog

All notable changes to the web app are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/) and the project uses semantic
versioning.

## [Unreleased]

### Security

- The sender now verifies the Ed25519 signature on every claimed prekey before
  using it. A failed signature aborts the handshake instead of continuing.
- New handshakes use `handshake-v2`: two distinct prekey slots, a
  domain-separated KDF (`F` + identity/prekey-id associated data), and an
  Ed25519 signature over the full transcript (identities, prekey ids, ephemeral
  key, payload cipher). `handshake-v1` remains for existing handshakes.
- Removed silent downgrades: claim failures and missing prekey private keys
  abort the handshake rather than falling back to the weaker single-DH path.
- The safety-code view no longer uses a public-keys-only fallback; it requires
  the stored shared secret so its words match the handshake.
- `sender_identity_version` is taken from the real identity instead of being
  hard-coded to `1`.
- `handshake-v2` uses DH1/DH3 with the signed-prekey slot and an optional DH4
  with a distinct one-time prekey; DH3 is no longer duplicated as DH4.
- Added local TOFU identity pinning in a dedicated IndexedDB database. The first
  sighting of a friend's Ed25519/X25519 keys is recorded; later changes block the
  handshake and show old/new fingerprints until the user confirms the new
  six-word safety code. Pins are scoped per account and survive logout/401.

### Known limitations

- The per-friend shared secret is long-lived and there is no Double Ratchet yet.
- Local TOFU detects identity-key changes after first contact, but first contact
  still requires out-of-band safety-code verification, and there is no key
  transparency log for cross-device equivocation.

## [1.0.0] - 2026-11-13

First stable release.

### Added

- OAuth (Google, GitHub, Keycloak), passkey login, and Argon2id master-key
  setup/verification.
- Client-side E2EE for entries: per-entry keys, XChaCha20-Poly1305 payloads,
  wrapped manifests, and presigned S3 uploads/downloads.
- Signal-style friend handshake with prekeys, safety-code verification, and
  entry-key sharing.
- Public wall, friends wall, bulk import, ZIP export, dark mode, responsive UI,
  and English / Traditional Chinese localization.
- Production deployment guide covering runtime config, S3 CORS, CSP, browser
  support, and release checks.

### Changed

- ZIP export is explicitly documented as plaintext and outside the E2EE
  boundary.
- Production CSP drops `unsafe-eval` (keeps `wasm-unsafe-eval` for libsodium).
- Docker builds install from the frozen lockfile for reproducibility.
- README now documents the known limitations and the 1.0.0 test expectations.

### Security

- Documented XSS/compromised-deployment limits of browser-side E2EE.
- Added a security policy and operator responsibilities.

### Known issues

- A forgotten Master Password cannot be recovered.
- A `friends`-visibility entry created before the friendship and without a
  `Share` record returns 404 to the friend because the server cannot re-wrap
  the entry key.
- The Master Key is readable in the browser while unlocked; XSS is mitigated
  but not eliminated by CSP.

## [0.1.0] - 2026-06-09

- Initial development release.
