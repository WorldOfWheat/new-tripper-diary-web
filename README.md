# Tripper Diary — Frontend Web

> End-to-end encrypted diary frontend built with [Next.js](https://nextjs.org) (App Router).

All encryption, decryption, and key management happens in the browser using the **Web Crypto API**. The server never sees plaintext data.

## Tech Stack

| Layer     | Technology                                                                           |
| --------- | ------------------------------------------------------------------------------------ |
| Framework | [Next.js](https://nextjs.org/) 16 (App Router)                                       |
| Language  | [TypeScript](https://www.typescriptlang.org/)                                        |
| UI        | [Tailwind CSS](https://tailwindcss.com/) v4, [Lucide](https://lucide.dev/) icons     |
| Crypto    | [libsodium-wrappers-sumo](https://github.com/jedisct1/libsodium.js) (Web Crypto API) |
| State     | React Context + hooks                                                                |
| Auth      | OAuth 2.0 (Google, GitHub), WebAuthn / Passkey, Master Key (Argon2id)                |
| Storage   | S3 presigned URLs via backend API                                                    |
| Testing   | [Vitest](https://vitest.dev/) (unit), [Playwright](https://playwright.dev/) (e2e)    |
| Runtime   | Node.js 22, pnpm 10                                                                  |

## Features

- **OAuth login** — Sign in with Google or GitHub
- **Passkey / WebAuthn** — passwordless authentication (platform authenticators)
- **Master Key** — Argon2id-based master password for E2EE key wrapping
- **Crypto identity** — Ed25519 + X25519 key pairs generated & stored client-side
- **Diary entries** — create, edit, delete encrypted entries
- **End-to-end encryption** — entries encrypted with per-entry keys, wrapped by master key
- **Friends** — search users, send/receive friend requests with E2EE handshake (Signal-like)
- **Entry sharing** — share encrypted entry keys with friends
- **Public wall** — browse public entries from all users
- **Friends wall** — browse friends' entries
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
│   │   ├── contact/
│   │   ├── diary/
│   │   │   ├── [id]/           # View/edit single entry
│   │   │   ├── new/            # Create new entry
│   │   │   ├── public/         # Public wall
│   │   │   └── wall/           # Friends wall
│   │   ├── friends/            # Friends management
│   │   ├── help/
│   │   └── settings/           # User settings
│   ├── components/
│   │   ├── friends/            # Friend-related components
│   │   ├── layout/             # Navbar, Footer
│   │   ├── providers/          # Auth, Theme, RuntimeConfig providers
│   │   └── ui/                 # Button, Modal, PsychedelicBackground, etc.
│   └── lib/
│       ├── crypto/             # E2EE crypto (key generation, encryption, handshake)
│       │   └── __tests__/      # Crypto unit tests
│       ├── api.ts              # API client (all backend endpoints)
│       ├── storage.ts          # Secure local storage wrapper
│       ├── i18n.ts             # Internationalization
│       ├── formatDate.ts       # Date formatting utilities
│       └── exportArchive.ts    # Archive export logic
├── e2e/                        # Playwright end-to-end tests
├── public/                     # Static assets
├── Dockerfile                  # Multi-stage production build
├── docker-entrypoint.sh        # Docker runtime entrypoint
├── next.config.ts              # Next.js configuration + security headers
├── package.json                # v0.1.0
└── README.md
```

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

## Testing

The project has three layers of tests. They are independent — you can run any
one of them on its own.

| Layer             | Runner     | Location                       | What it covers                                              |
| ----------------- | ---------- | ------------------------------ | ----------------------------------------------------------- |
| Crypto unit       | Vitest     | `src/lib/crypto/__tests__/`    | Pure crypto primitives (key derivation, AEAD, verification) |
| API integration   | Playwright | `e2e/api-integration.spec.ts`  | Auth, crypto identity, prekeys, entries CRUD, error shapes  |
| Friend & sharing  | Playwright | `e2e/friends-integration.spec.ts` | Full handshake, safety codes, entry-key sharing          |
| Browser e2e       | Playwright | `e2e/diary-create.spec.ts`     | Real UI flows in a headless browser                         |

### Crypto unit tests (Vitest)

No backend required — these exercise the crypto modules in isolation.

```bash
pnpm test          # single run
pnpm test:watch    # watch mode
```

> **Known issue:** `src/lib/crypto/__tests__/friends.test.ts` currently fails to
> load because Vitest cannot resolve the `@/` path alias used by
> `src/lib/crypto/friends.ts` (it imports `@/lib/storage`). The suite reports
> `no tests` rather than a test failure. The behaviour it intends to cover is
> exercised end-to-end by `e2e/friends-integration.spec.ts`. Fixing this needs
> an `alias` entry in the Vitest config.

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
  same 6-word code from `SHA256(sorted(pkA, pkB) || sharedSecret)`. This is what
  protects users against a malicious server swapping identity keys.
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

The API URL is read at **request time** via the `RuntimeConfig` server component, allowing runtime override in Docker deployments.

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

Private — internal project.
