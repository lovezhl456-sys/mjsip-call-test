#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd -P)"
gateway="${MJSIP_GATEWAY_DIR:-$root/../mjsip-media-gateway}"
jar="${MJSIP_GATEWAY_JAR:-$gateway/.local/moss-interpret-gateway.jar}"
config="$gateway/.local/moss-realtime.env"
[[ -f "$jar" ]] || { printf '找不到同传网关 JAR %s\n' "$jar" >&2; exit 1; }
[[ -f "$config" ]] || { printf '找不到 MOSS 配置 %s\n' "$config" >&2; exit 1; }
source "$gateway/scripts/toolchain.sh"
source "$config"
[[ -n "${MOSS_API_KEY:-}" ]] || { printf '请在 %s 填写 MOSS_API_KEY\n' "$config" >&2; exit 1; }
python3 -B - "$root" <<'PY'
import sys
sys.path.insert(0, sys.argv[1])
from configure import check_ports
check_ports([18091], [15073, *range(41500, 41540)])
PY
printf '启动 9905 MOSS 电话同传，SIP/UDP 127.0.0.1:15073。Ctrl+C 停止。\n'
exec env SPEECH_MODE=moss-interpret HTTP_BIND_IP=127.0.0.1 HTTP_PORT=18091 \
  SIP_BIND_IP=127.0.0.1 SIP_ADVERTISE_IP=127.0.0.1 SIP_PORT=15073 \
  RTP_BIND_IP=127.0.0.1 RTP_ADVERTISE_IP=127.0.0.1 RTP_MIN_PORT=41500 RTP_MAX_PORT=41539 \
  RTP_IDLE_KEEPALIVE=true java -jar "$jar"
