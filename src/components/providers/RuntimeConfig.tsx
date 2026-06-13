/**
 * Server component that injects runtime environment variables into the browser.
 *
 * Unlike `NEXT_PUBLIC_*` variables which are baked into the JS bundle at build
 * time, this component reads the actual `process.env` at request time and
 * injects the values via a `<script>` tag.  Client code can then read from
 * `window.__RUNTIME_CONFIG__` to get the "live" values.
 *
 * Usage in root layout:
 *   <RuntimeConfig />
 */

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { version: pkgVersion } = require('../../../package.json');

export function RuntimeConfig() {
    // NOTE: NEXT_PUBLIC_* env vars are inlined by the Next.js compiler at
    // build time, even in server components.  This means the env var value
    // at "docker build" time is baked into the output and runtime overrides
    // via "docker run -e NEXT_PUBLIC_API_URL=..." have NO effect.
    //
    // For true runtime overrides (Docker / k8s), we use process.env.API_URL
    // which is NOT prefixed with NEXT_PUBLIC_ and therefore NOT inlined.
    // Fall back to NEXT_PUBLIC_API_URL in case the user prefers that naming
    // in their runtime environment (k8s, docker-compose, etc.).
    const apiUrl = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || '';
    const gitHash = process.env.NEXT_PUBLIC_GIT_HASH || '';

    return (
        <script
            dangerouslySetInnerHTML={{
                __html: `window.__RUNTIME_CONFIG__ = ${JSON.stringify({
                    NEXT_PUBLIC_API_URL: apiUrl,
                    APP_VERSION: pkgVersion,
                    GIT_HASH: gitHash,
                })};`,
            }}
        />
    );
}
