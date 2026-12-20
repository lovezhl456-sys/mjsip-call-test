#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
source "$root/dial/paths.sh" standard
exec python3 -B "$root/compat-routes.py" "$@"
