#!/bin/bash
set -euo pipefail

export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
root="$(cd "$(dirname "$0")" && pwd -P)"
gateway="${MJSIP_GATEWAY_DIR:-$root/../mjsip-media-gateway}"
jar="${MJSIP_GATEWAY_JAR:-$gateway/target/mjsip-media-gateway-0.1.0-SNAPSHOT.jar}"
config="${MJSIP_BUSINESS_ENV:-$gateway/.local/streaming-cascade.env}"
[[ ! -f "$gateway/scripts/toolchain.sh" ]] || source "$gateway/scripts/toolchain.sh"

exec python3 "$root/business-echo.py" "$jar" "$config" "${MJSIP_SIP_PORT:-5070}"
