# ===== Stage 1: Dependencies =====
FROM node:22-alpine AS deps

RUN corepack enable && corepack prepare pnpm@10 --activate

WORKDIR /app

# Copy dependency manifests and config
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./

# Install dependencies (allow lockfile updates for pnpm version differences)
RUN pnpm install --no-frozen-lockfile

# ===== Stage 2: Build =====
FROM node:22-alpine AS builder

RUN corepack enable && corepack prepare pnpm@10 --activate

# Install git so the build can capture the commit hash
RUN apk add --no-cache git

WORKDIR /app

# Copy node_modules from deps stage
COPY --from=deps /app/node_modules /app/node_modules
# Copy source code (including .git for commit hash)
COPY . .

# Build the Next.js application
RUN pnpm run build

# ===== Stage 3: Production =====
FROM node:22-alpine AS production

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
