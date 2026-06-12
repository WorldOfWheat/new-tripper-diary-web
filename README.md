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

| Command               | Description              |
| --------------------- | ------------------------ |
| `pnpm dev`            | Start development server |
| `pnpm build`          | Production build         |
| `pnpm start`          | Start production server  |
| `pnpm lint`           | Run ESLint               |
| `pnpm test`           | Run Vitest unit tests    |
| `npx playwright test` | Run Playwright e2e tests |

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
