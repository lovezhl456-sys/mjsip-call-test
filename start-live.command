#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd -P)"
source "$root/dial/paths.sh" live
profile="${MJSIP_LIVE_PROFILE:-responses}"
config="$gateway/.local/openai-live.env"

tts_config="${MJSIP_TTS_ENV:-$gateway/.local/streaming-cascade.env}"
exec python3 -B "$root/dial/standalone.py" live "$jar" "$config" "$tts_config" "$profile"
