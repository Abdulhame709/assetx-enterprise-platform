#!/usr/bin/env bash
set -Eeuo pipefail
# HTTPS only. Node keeps authentication credentials out of command arguments.
exec node "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/release-smoke.js"
