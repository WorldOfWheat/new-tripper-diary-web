# Changelog

All notable changes to the web app are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/) and the project uses semantic
versioning.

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
