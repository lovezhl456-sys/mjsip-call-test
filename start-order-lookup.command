#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd -P)"
gateway="${MJSIP_GATEWAY_DIR:-$root/../mjsip-media-gateway}"
jar="${MJSIP_GATEWAY_JAR:-$gateway/target/mjsip-media-gateway-0.1.0-SNAPSHOT.jar}"
config="${MJSIP_BUSINESS_ENV:-$gateway/.local/streaming-cascade.env}"
[[ -f "$jar" ]] || { printf '请先构建支持 order-lookup 的网关 JAR。\n' >&2; exit 1; }
[[ -f "$config" ]] || { printf '请配置腾讯 ASR 与阿里 TTS：%s\n' "$config" >&2; exit 1; }
source "$gateway/scripts/toolchain.sh"

mkdir -p "$root/.local"
runtime="$(mktemp -d "$root/.local/order-lookup.XXXXXXXX")"
trap 'rm -f "$runtime/gateway.jar"' EXIT
cp "$jar" "$runtime/gateway.jar"
printf '启动 9904 订单号查询，SIP/UDP 127.0.0.1:15074。Ctrl+C 停止。\n'
python3 -B - "$root" "$config" "$runtime/gateway.jar" <<'PY'
import os
import runpy
import sys
from pathlib import Path

root, config, jar = map(Path, sys.argv[1:])
sys.path.insert(0, str(root))
from configure import check_ports

helpers = runpy.run_path(str(root / "business-echo.py"))
check_ports([18092], [15074, *range(41600, 41640)])
cloud = helpers["load_cloud_config"](config)
env = {**os.environ, **cloud}
env.update(
    SPEECH_MODE="order-lookup",
    HTTP_BIND_IP="127.0.0.1", HTTP_PORT="18092",
    SIP_BIND_IP="127.0.0.1", SIP_ADVERTISE_IP="127.0.0.1", SIP_PORT="15074",
    RTP_BIND_IP="127.0.0.1", RTP_ADVERTISE_IP="127.0.0.1",
    RTP_MIN_PORT="41600", RTP_MAX_PORT="41639", RTP_IDLE_KEEPALIVE="true",
    SIP_ANSWER_DELAY_MS="0",
)
os.execvpe("java", ["java", "-jar", str(jar)], env)
PY
