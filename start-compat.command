#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
gateway="${MJSIP_GATEWAY_DIR:-$root/../mjsip-media-gateway}"
source "$gateway/scripts/toolchain.sh"
exec python3 -B "$root/compat-routes.py" "$@"
