#!/bin/sh
set -e

# Allow runtime override of NEXT_PUBLIC_API_URL via docker -e / docker-compose environment.
# If set, this will be picked up by the RuntimeConfig server component on every request.
# The build-time value (set during "next build") is still compiled into the JS bundle,
# but the RuntimeConfig component reads process.env at request time and wins over it.

# No need to do anything special here: the RuntimeConfig server component reads
# process.env.NEXT_PUBLIC_API_URL directly at request time.

exec "$@"