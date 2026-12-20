#!/bin/bash
set -euo pipefail

export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
root="$(cd "$(dirname "$0")" && pwd -P)"
source "$root/dial/paths.sh" standard
config="${MJSIP_BUSINESS_ENV:-$gateway/.local/streaming-cascade.env}"

exec python3 "$root/business-echo.py" "$jar" "$config" "${MJSIP_SIP_PORT:-5070}"
