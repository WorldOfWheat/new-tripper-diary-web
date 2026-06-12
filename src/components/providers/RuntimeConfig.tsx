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
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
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
