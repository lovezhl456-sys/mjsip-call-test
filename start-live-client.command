#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd -P)"
export MJSIP_LIVE_PROFILE=client
exec "$root/start-live.command"
