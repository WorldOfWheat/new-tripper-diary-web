# Tripper Diary — Frontend Web

> End-to-end encrypted diary frontend built with [Next.js](https://nextjs.org) (App Router).

All encryption, decryption, and key management happens in the browser using the **Web Crypto API**. The server never sees plaintext data.

## Tech Stack

| Layer     | Technology                                                                           |
| --------- | ------------------------------------------------------------------------------------ |
| Framework | [Next.js](https://nextjs.org/) 16 (App Router)                                       |
| Language  | [TypeScript](https://www.typescriptlang.org/)                                        |
| UI        | [Tailwind CSS](https://tailwindcss.com/) v4, [Lucide](https://lucide.dev/) icons     |
| Crypto    | [libsodium-wrappers-sumo](https://github.com/jedisct1/libsodium.js) (WASM) + Web Crypto (SHA-256) |
| State     | React Context + hooks                                                                |
| Auth      | OAuth 2.0 (Google, GitHub, Keycloak), WebAuthn / Passkey, Master Key (Argon2id)      |
| Storage   | S3 presigned URLs via backend API                                                    |
| Testing   | [Vitest](https://vitest.dev/) (unit), [Playwright](https://playwright.dev/) (e2e)    |
| Runtime   | Node.js 22, pnpm 10                                                                  |

## Features

- **OAuth login** — Sign in with Google, GitHub, or Keycloak
- **Passkey / WebAuthn** — passwordless authentication (platform authenticators)
- **Master Key** — Argon2id-based master password for E2EE key wrapping
- **Crypto identity** — Ed25519 + X25519 key pairs generated & stored client-side
- **Diary entries** — create, edit, delete encrypted entries
- **End-to-end encryption** — entries encrypted with per-entry keys, wrapped by master key
- **Friends** — search users, send/receive friend requests with E2EE handshake (Signal-like)
- **Entry sharing** — share encrypted entry keys with friends
- **Public wall** — browse public entries from all users
- **Friends wall** — browse friends' entries
- **Bulk import & export** — import entries from files, export all diaries as a ZIP (the archive is **plaintext**; protect it)
- **Dark mode** — system-aware theme toggle
- **Responsive** — mobile-first design with psychedelic UI theme
- **I18n** — English and Traditional Chinese (zh-TW)

## Quick Start (Development)

### Prerequisites

- Node.js 22+
- [pnpm](https://pnpm.io/) 10

### 1. Setup

```bash
cd tripper-diary-web

# Install dependencies
pnpm install

# Copy environment variables
cp .env.example .env.local
```

### 2. Configure environment

```env
# API URL (must point to the running backend server)
NEXT_PUBLIC_API_URL=http://localhost:8000
```

### 3. Start the dev server

```bash
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

> **Note:** The backend server must be running for full functionality. See [tripper-diary-server](../tripper-diary-server/README.md).

## Run with Docker Compose (Full Stack)

From the project root (`FUCK/`):

```bash
docker compose up -d
```

This starts both the frontend and backend along with PostgreSQL and MinIO.

## Project Structure

```
tripper-diary-web/
├── src/
│   ├── app/                    # Next.js App Router pages
│   │   ├── about/
│   │   ├── admin/
│   │   ├── auth/
│   │   │   ├── login/          # OAuth login page
│   │   │   └── master-key/     # Master key setup/verify page
│   │   ├── diary/
│   │   │   ├── [id]/           # View/edit single entry
│   │   │   ├── new/            # Create new entry
│   │   │   ├── public/         # Public wall
│   │   │   └── wall/           # Friends wall
│   │   ├── friends/            # Friends management
│   │   ├── help/
│   │   └── settings/           # User settings
│   ├── components/
│   │   ├── diary/              # BulkImportModal
│   │   ├── friends/            # VerifyFriendModal (safety codes)
│   │   ├── layout/             # Navbar, Footer
│   │   ├── providers/          # Auth, Theme, RuntimeConfig providers
│   │   └── ui/                 # Button, Modal, DatePicker, psychedelic visuals
│   └── lib/
│       ├── crypto/             # E2EE crypto (key generation, encryption, handshake)
│       │   └── __tests__/      # Crypto unit tests
│       ├── api.ts              # API client (all backend endpoints)
│       ├── storage.ts          # IndexedDB-backed secure storage wrapper
│       ├── i18n.ts             # Internationalization (en / zh-TW)
│       ├── formatDate.ts       # Date formatting utilities
│       └── exportArchive.ts    # ZIP archive export logic
├── docs/                       # Detailed documentation (see below)
├── e2e/                        # Playwright API, browser, and responsive tests
├── public/                     # Static assets
├── Dockerfile                  # Multi-stage production build
├── docker-entrypoint.sh        # Docker runtime entrypoint
├── next.config.ts              # Next.js configuration + security headers
├── vitest.config.ts            # Vitest config (@ alias, node environment)
├── playwright.config.ts        # Playwright projects (api, chromium, RWD devices)
├── lighthouserc.js             # Lighthouse CI configuration
├── RWD_TESTING.md              # Responsive testing strategy
├── package.json                # v1.0.0
└── README.md
```

## Documentation

| Document | Contents |
| -------- | -------- |
| [docs/architecture.md](docs/architecture.md) | App Router structure, providers, runtime config, API client, data flow |
| [docs/crypto.md](docs/crypto.md) | E2EE primitives, key hierarchy, X3DH handshake, safety codes, threat model |
| [docs/testing.md](docs/testing.md) | Vitest, Playwright API/e2e, RWD profiles, Lighthouse |
| [docs/development.md](docs/development.md) | Local setup, scripts, environment, Docker builds, troubleshooting |
| [docs/deployment.md](docs/deployment.md) | Production builds, runtime config, browser support, S3 CORS, CSP, release checks |
| [SECURITY.md](SECURITY.md) | Vulnerability reporting, security boundaries, known limitations |
| [CHANGELOG.md](CHANGELOG.md) | Release history and known issues |
| [docs/zh-tw/](docs/zh-tw/architecture.md) | 繁體中文（zh-TW）：[架構](docs/zh-tw/architecture.md)、[密碼學](docs/zh-tw/crypto.md)、[測試](docs/zh-tw/testing.md)、[開發](docs/zh-tw/development.md)、[部署](docs/zh-tw/deployment.md) |
| [RWD_TESTING.md](RWD_TESTING.md) | Detailed responsive testing guide |

## Scripts

| Command               | Description                                    |
| --------------------- | ---------------------------------------------- |
| `pnpm dev`            | Start development server                       |
| `pnpm build`          | Production build                               |
| `pnpm start`          | Start production server                        |
| `pnpm lint`           | Run ESLint                                     |
| `pnpm test`           | Run Vitest unit tests (single run)             |
| `pnpm test:watch`     | Run Vitest in watch mode                       |
| `pnpm test:e2e`       | Run Playwright browser e2e tests (chromium)    |
| `pnpm test:api`       | Run Playwright API integration tests (no browser) |
| `pnpm test:rwd`       | Run responsive tests on all four device profiles |
| `pnpm test:rwd:chrome` | Responsive tests — Pixel 7                    |
| `pnpm test:rwd:safari` | Responsive tests — iPhone 14                  |
| `pnpm test:rwd:small` | Responsive tests — Galaxy S5 (narrow)          |
| `pnpm test:rwd:tablet` | Responsive tests — iPad Mini                  |
| `pnpm test:rwd:report` | Open the last Playwright report               |
| `pnpm lighthouse`     | Run Lighthouse CI (mobile perf/a11y/touch)     |

## Testing

The project has independent test layers — you can run any one of them on its
own.

| Layer             | Runner     | Location                       | What it covers                                              |
| ----------------- | ---------- | ------------------------------ | ----------------------------------------------------------- |
| Crypto unit       | Vitest     | `src/lib/crypto/__tests__/`    | Pure crypto primitives (key derivation, AEAD, verification) |
| API integration   | Playwright | `e2e/api-integration.spec.ts`  | Auth, crypto identity, prekeys, entries CRUD, error shapes  |
| Friend & sharing  | Playwright | `e2e/friends-integration.spec.ts` | Full handshake, safety codes, entry-key sharing          |
| Browser e2e       | Playwright | `e2e/diary-create.spec.ts`     | Real UI flows in a headless browser                         |
| Responsive (RWD)  | Playwright | `e2e/responsive.spec.ts`       | Layout/overflow on Pixel 7, iPhone 14, Galaxy S5, iPad Mini |
| Lighthouse        | `@lhci/cli`| `lighthouserc.js`              | Mobile performance, accessibility, touch targets            |

See [docs/testing.md](docs/testing.md) for details.

### Crypto unit tests (Vitest)

No backend required — these exercise the crypto modules in isolation.

```bash
pnpm test          # single run
pnpm test:watch    # watch mode
```

> Vitest mirrors the tsconfig `@/* → ./src/*` path alias via `vitest.config.ts`,
> so crypto modules that import `@/lib/...` resolve correctly under test.

### API integration tests (Playwright)

These run in **Node — no browser**. They hit the **real backend** and exercise
the **real client crypto modules** from `src/lib/crypto`, not mocks.

```bash
pnpm test:api
```

`playwright.config.ts` starts the backend for you with `ENV=TEST`:

```bash
cd ../tripper-diary-server && ENV=TEST uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
```

`ENV=TEST` mounts the `/api/v1/testing/*` router, which exposes
`POST /api/v1/testing/login?email=...`. This issues a real session cookie
without going through an OAuth provider, so tests can authenticate as any user.

> ⚠️ **Never run the backend with `ENV=TEST` in production.** The testing router
> bypasses authentication. The server prints a warning banner on startup when it
> is active.

**Prerequisites:** the backend's Python environment must be set up (`uv sync`)
and its database migrated. See [tripper-diary-server](../tripper-diary-server/README.md).

To run a single spec or filter by test name:

```bash
npx playwright test --project=api friends-integration
npx playwright test --project=api -g "safety code"
```

### Browser e2e tests (Playwright)

These drive a real Chromium instance against the Next.js dev server.

```bash
pnpm test:e2e
```

Playwright starts both the backend (with `ENV=TEST`) and the frontend dev
server automatically. On first run you may need to install the browser:

```bash
npx playwright install chromium
```

### What the integration tests actually verify

The friend and sharing suites are the most valuable tests in the repo because
they assert security properties, not just HTTP status codes:

- **Safety codes match on both sides.** Both parties independently derive the
  same 6-word code from `BLAKE2b-256(sorted(pkA, pkB) || sharedSecret)` (the
  `verifyFriend.ts` implementation uses libsodium `crypto_generichash`). This is
  what protects users against a malicious server swapping identity keys.
- **Tampering is detected.** If the server substitutes an identity key, the
  derived safety codes differ — the test asserts they are *not* equal.
- **Bad signatures are rejected.** A handshake signed by the wrong identity
  throws `Invalid handshake signature`.
- **The server relays ciphertext unmodified.** The wrapped entry key is compared
  byte-for-byte (ciphertext, nonce, algorithm) before and after the round trip.
- **The recipient recovers the exact key.** The decrypted entry key is compared
  byte-for-byte with the owner's original, and then used to decrypt a real
  payload to prove it is genuinely usable.
- **Authorization boundaries hold.** Non-recipients get `404`, owners are told
  to use their master key (`400`), and unauthenticated calls get `401`.

> **Note on a known limitation:** `e2e/friends-integration.spec.ts` contains a
> test named *"a friends-visible entry with no Share record returns 404"*. It
> asserts **current, undesired** behaviour: if an entry is saved with
> `visibility="friends"` but no `Share` record was created (e.g. the friendship
> formed after the entry was saved), the friend cannot obtain the key, because
> the server holds only the owner's master-key-wrapped copy and cannot re-wrap
> it. See `app/api/entries.py`. If the auto-share-on-accept fix is implemented,
> **this test must be inverted** to assert success.

## Known limitations

- **A forgotten Master Password cannot be recovered.** The backend never sees
  the Master Key or plaintext, so there is no server-side recovery path.
- **ZIP export is plaintext.** Anything exported through the settings page is
  decrypted on the device; store and delete the archive carefully.
- A `friends`-visibility entry created before the friendship (and without a
  `Share` record) returns 404 to the friend because the server cannot re-wrap
  the owner's master-key-wrapped entry key.
- The client keeps the Master Key in memory and cached in IndexedDB for 30
  minutes. XSS or a compromised browser can read it during that window; the
  production CSP reduces, but does not eliminate, this risk.

## E2EE Architecture (Client-Side)

1. **Master Key** — derived from user's master password via Argon2id; used to wrap all other private keys
2. **Crypto Identity** — Ed25519 signing key pair + X25519 key agreement key pair; private keys wrapped with master key and stored on server
3. **Prekeys** — one-time X25519 key pairs for asynchronous friend handshake (Signal protocol style)
4. **Entry Keys** — random symmetric keys generated per entry; wrapped with master key
5. **Payload encryption** — entry text and images encrypted with entry key before uploading to S3

## Environment Variables

| Variable              | Required | Default                 | Description          |
| --------------------- | -------- | ----------------------- | -------------------- |
| `NEXT_PUBLIC_API_URL` | Yes      | `http://localhost:8000` | Backend API base URL |
| `API_URL`             | No       | —                       | Runtime-only override read by the `RuntimeConfig` server component; not inlined at build time, so preferred for Docker/k8s |
| `NEXT_PUBLIC_APP_URL` | No       | `http://localhost:3000` | App base URL used by Playwright |
| `NEXT_PUBLIC_GIT_HASH`| No       | git short hash          | Commit hash displayed in the UI |

The API URL is read at **request time** via the `RuntimeConfig` server component (`window.__RUNTIME_CONFIG__`), allowing runtime overrides in Docker deployments. Resolution order: `window.__RUNTIME_CONFIG__.NEXT_PUBLIC_API_URL` → `API_URL` → `NEXT_PUBLIC_API_URL`. See [docs/development.md](docs/development.md#environment-variables).

## Production Build

```bash
pnpm build
pnpm start
```

Or build the Docker image:

```bash
docker build -t tripper-diary-web .
docker run -e NEXT_PUBLIC_API_URL=http://your-api:8000 -p 3000:3000 tripper-diary-web
```

## License

Proprietary — internal use only. See [LICENSE](LICENSE).
