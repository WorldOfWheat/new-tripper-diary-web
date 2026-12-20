# ===== Stage 1: Dependencies =====
FROM node:22-alpine AS deps

RUN corepack enable && corepack prepare pnpm@10 --activate

WORKDIR /app

# Copy dependency manifests and config
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./

# Install dependencies from the lockfile for reproducible release builds
RUN pnpm install --frozen-lockfile

# ===== Stage 2: Build =====
FROM node:22-alpine AS builder

# Accept optional commit hash from GitHub Actions build-arg.
# When provided, this is set as NEXT_PUBLIC_GIT_HASH so the build uses it
# without needing the git CLI or .git directory.
ARG GIT_HASH
ENV NEXT_PUBLIC_GIT_HASH=${GIT_HASH}

# Build-time values consumed by next.config.ts. Next.js evaluates headers()
# (including the CSP connect-src) during "next build", so these must be present
# here rather than only at runtime.
ARG API_URL=""
ARG S3_PUBLIC_ORIGIN=""
ENV API_URL=${API_URL}
ENV S3_PUBLIC_ORIGIN=${S3_PUBLIC_ORIGIN}

RUN corepack enable && corepack prepare pnpm@10 --activate

# Install git as fallback for capturing commit hash (used when build-arg is empty)
RUN apk add --no-cache git

WORKDIR /app

# Copy node_modules from deps stage
COPY --from=deps /app/node_modules /app/node_modules
# Copy source code
COPY . .

# Build the Next.js application
RUN pnpm run build

# ===== Stage 3: Production =====
FROM node:22-alpine AS production

# Persist the commit hash env var from the build arg so it's available
# at runtime when next.config.ts re-evaluates on next start.
ARG GIT_HASH
ENV NEXT_PUBLIC_GIT_HASH=${GIT_HASH}

RUN corepack enable && corepack prepare pnpm@10 --activate

WORKDIR /app

# Copy production dependencies only
COPY --from=builder /app/node_modules /app/node_modules
# Copy the built output
COPY --from=builder /app/.next /app/.next
COPY --from=builder /app/public /app/public
COPY --from=builder /app/package.json /app/package.json
COPY --from=builder /app/next.config.ts /app/next.config.ts

# Next.js standalone output mode not configured, so we copy all needed files
# The node_modules contain everything required to run `next start`

COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 3000

ENV NODE_ENV=production

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["pnpm", "run", "start"]
