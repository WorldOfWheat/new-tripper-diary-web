# Web Architecture

> 繁體中文：[zh-tw/architecture.md](zh-tw/architecture.md)

> How the Tripper Diary frontend is structured. See the [README](../README.md)
> for setup, [crypto.md](crypto.md) for the E2EE design, and
> [testing.md](testing.md) for the test layers.

## Overview

The frontend is a **Next.js App Router** application (React 19, TypeScript,
Tailwind CSS v4). It is a client-heavy SPA in practice: nearly every page is a
client component because all crypto runs in the browser. Most backend calls go
through `src/lib/api.ts`; `AuthProvider` makes a few direct `fetch` probes for
the cookie session (`/me` and `/me/master-key/challenge`).

There is no plaintext diary data on the server. The browser:

1. derives and holds the Master Key,
2. generates and wraps identity secrets,
3. encrypts entry payloads before uploading them to S3,
4. decrypts downloads locally.

Metadata (title, tags, dates, word count, visibility) stays plaintext so the
server can list, filter, and aggregate entries.

## Runtime topology

```
Browser ── fetch (credentials: include) ──▶ FastAPI /api/v1
   │                                          │
   ├── libsodium (WASM) crypto                ├── PostgreSQL
   ├── IndexedDB (secureStorage)              └── S3 / MinIO (presigned URLs)
   └── httpOnly cookies: access_token, refresh_token
```

## Directory map

| Path | Role |
| ---- | ---- |
| `src/app/` | App Router pages |
| `src/app/layout.tsx` | Root layout: fonts, `<Providers>`, `<RuntimeConfig>` |
| `src/components/providers/` | Theme, Auth, RuntimeConfig, Providers shell |
| `src/components/layout/` | Navbar, Footer |
| `src/components/ui/` | Button, Modal, DatePicker, psychedelic visuals |
| `src/components/diary/` | Tag input and bulk import modal |
| `src/components/friends/` | Safety-code verification modal |
| `src/lib/api.ts` | Typed API client for backend endpoints |
| `src/lib/crypto/` | All E2EE primitives and flows |
| `src/lib/storage.ts` | IndexedDB-backed `secureStorage` wrapper |
| `src/lib/searchIndex.ts` | Incremental browser-side search index (IndexedDB) |
| `src/lib/searchText.ts` | Local search scoring and snippets |
| `src/lib/i18n.ts` | `en` / `zh-TW` translations and `useTranslation()` |
| `src/lib/exportArchive.ts` | ZIP export of decrypted entries |
| `src/lib/formatDate.ts` | Date helpers |
| `e2e/` | Playwright API + browser + responsive tests |

### Routes

| Route | Purpose |
| ----- | ------- |
| `/` | Landing / entry point |
| `/auth/login` | OAuth (Google, GitHub, OIDC/Keycloak) and passkey login |
| `/auth/master-key` | Master-key setup and verification |
| `/diary` | Diary index |
| `/diary/new` | Create entry |
| `/diary/[id]` | View/edit a single entry |
| `/diary/public` | Public wall |
| `/diary/wall` | Friends wall |
| `/friends` | Friends, requests, handshake UI |
| `/settings` | Profile, passkey credentials, Telegram link, export |
| `/admin` | Admin dashboard (users, audit log, S3 orphans) |
| `/about`, `/help` | Static pages |

## Providers

`Providers` composes:

1. `ThemeProvider` — `next-themes`, system-aware dark mode.
2. `AuthProvider` — session state machine and all crypto/key orchestration.
3. `AppShell` — hides Navbar/Footer on `/auth/*` and renders
   `PsychedelicOrbs` background.

### AuthProvider

`AuthState` is one of:

```ts
| { stage: "loading" }
| { stage: "unauthenticated" }
| { stage: "oauth_done"; jwt; needsMasterKeySetup; userId; displayName }
| { stage: "authenticated"; jwt; masterKey: Uint8Array | null; userId; displayName }
```

The `jwt` field is only a `"cookie"` placeholder marking an authenticated
session; the real access/refresh tokens live in httpOnly cookies and are never
readable by JavaScript.

Responsibilities:

- Start OAuth / passkey login and handle the OAuth callback.
- For passkeys enrolled for PRF unlock, request a PRF evaluation on login,
  unwrap the credential's Master Key envelope locally, verify it against the
  server challenge, and skip `/auth/master-key`. PRF output is never sent to
  the server; unsupported authenticators fall back to the master password.
- Set up or verify the master password (Argon2id), persist the Master Key in
  IndexedDB hex for 30 minutes.
- Enable passkey unlock from Settings by wrapping the unlocked Master Key with a
  passkey PRF-derived KEK and uploading the envelope (`PUT .../envelope`).
- On first authenticated load, generate identity keys (Ed25519 + X25519),
  wrap them with the Master Key, upload the public identity, and restore wrapped
  friend secrets.
- `re-key`: when the master password changes, re-wrap identity keys, entry keys,
  and friend shared secrets with the new Master Key. There are no prekeys to
  re-wrap. The server deletes passkey Master Key envelopes during re-key, so
  quick unlock must be re-enabled per passkey afterwards.

The JWT and refresh token live in **httpOnly cookies**; the app never stores
them in JS-readable storage. `secureStorage` holds the user summary, the Master
Key as hex with its expiry, the local friend shared-secret cache, pending
handshake state, and the legacy fallback key used by entries created before a
master key existed. The server copy of friend secrets is Master-Key-wrapped;
local IndexedDB data is plaintext on the device and is part of the client threat
surface. The local search index is cleared on logout and on 401.

## Runtime configuration

`NEXT_PUBLIC_*` variables are inlined at build time, so they cannot be overridden
by Docker/Kubernetes at runtime. To support runtime overrides, the server
component `RuntimeConfig` reads `process.env.API_URL` (not `NEXT_PUBLIC_`) and
injects:

```html
<script>window.__RUNTIME_CONFIG__ = { NEXT_PUBLIC_API_URL, APP_VERSION, GIT_HASH };</script>
```

`getApiUrl()` resolves in this order:

1. `window.__RUNTIME_CONFIG__.NEXT_PUBLIC_API_URL`
2. `process.env.API_URL`
3. `process.env.NEXT_PUBLIC_API_URL`
4. `''`

Docker Compose passes `API_URL` as both a build arg (so the CSP can include the
API origin) and a runtime environment variable. `RuntimeConfig` reads `API_URL`
first and falls back to `NEXT_PUBLIC_API_URL`.

## API client

`src/lib/api.ts` provides:

- `request<T>()` — JSON fetch wrapper with `credentials: "include"`.
- Error normalisation into `ApiError` (`statusCode`, `errorCode`) from the
  backend's `{ error: { code, message } }` envelope, plus `ApiOfflineError` for
  network failures.
- `api.*` — one method per endpoint (auth, passkey, me, identity, entries,
  objects, friends, admin).
- Helpers: `getApiUrl()`, `computeSha256Base64()`, `uploadToS3()`.

A 401 triggers `redirectToLogin()`: clears `secureStorage` and forces a full
navigation to `/auth/login` so all React state is reset.

## Data flow: creating an entry

```
new entry page
  ├─ generateEntryKey()                     random 32-byte symmetric key
  ├─ encrypt payload (XChaCha20-Poly1305)   text + images
  ├─ compute SHA-256 per object
  ├─ api.presignUpload()  ────────────────▶ server creates object_meta, returns PUT URLs
  ├─ uploadToS3()         ────────────────▶ S3/MinIO
  ├─ api.commitObjects()  ────────────────▶ mark committed
  ├─ wrapEntryKey(masterKey, entryKey)      CipherEnvelope
  ├─ wrap payload manifest (object ids)     CipherEnvelope
  └─ api.createEntry()    ────────────────▶ metadata + wrapped key + manifest
                                            (+ plaintext object ids for authz)
```

The entry row stores `text_object_id` / `image_object_ids` in plaintext so the
server can authorise presigned downloads; the objects themselves stay encrypted.

Reading reverses this: fetch entry → unwrap manifest/entry key with the Master
Key (or a friend-shared key) → presign download → fetch objects → decrypt.

## Tags and local search

Tags are plaintext, per-user metadata (`tags` / `entry_tags` tables) exposed by
`/api/v1/entries/tags` and the `?tag=` list filter. The editor uses `TagInput`,
and the list shows tag chips that map to `/diary?tag=...`.

Because entry bodies stay encrypted, full-text search is a browser-side index:
`src/lib/searchIndex.ts` caches decrypted text in IndexedDB keyed by
`updated_at`, and `src/lib/searchText.ts` scores title/tag/content matches and
builds snippets. The index is incremental, never uploaded, and cleared by
`AuthProvider` on logout (and by the 401 redirect path).

## Security headers

`next.config.ts` adds HSTS, `X-Frame-Options`, `X-Content-Type-Options`, a CSP
allowing `connect-src` to the API origin and HTTPS (for presigned S3 URLs),
`img-src` for `https:`/`blob:`/`data:`, and blocks framing/objects/base-uri
changes.

In production the script policy is `'self' 'unsafe-inline' 'wasm-unsafe-eval'`:
`unsafe-inline` is required by Next.js hydration and `wasm-unsafe-eval` by
libsodium's WebAssembly. The dev server additionally allows `unsafe-eval` for
HMR. `connect-src` still allows any HTTPS origin because the S3/MinIO endpoint
is deployment-specific; tighten it if your bucket origin is fixed. Production
also uses `compress: true` and Next's hashed static assets.
