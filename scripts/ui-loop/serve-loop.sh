#!/usr/bin/env bash
# Build and run the capture server. Pass --stop to stop this checkout's server.
set -euo pipefail
cd "$(dirname "$0")/../.."
exec node scripts/ui-loop/serve-loop.mjs "$@"
