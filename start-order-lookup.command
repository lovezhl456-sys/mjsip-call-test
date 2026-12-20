#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd -P)"
source "$root/dial/paths.sh" standard
config="${MJSIP_BUSINESS_ENV:-$gateway/.local/streaming-cascade.env}"
[[ -f "$jar" ]] || { printf '请先构建支持 order-lookup 的网关 JAR。\n' >&2; exit 1; }
[[ -f "$config" ]] || { printf '请配置腾讯 ASR 与阿里 TTS：%s\n' "$config" >&2; exit 1; }

mkdir -p "$root/.local"
runtime="$(mktemp -d "$root/.local/order-lookup.XXXXXXXX")"
trap 'rm -f "$runtime/gateway.jar"' EXIT
cp "$jar" "$runtime/gateway.jar"
printf '启动 9904 订单号查询，SIP/UDP 127.0.0.1:15074。Ctrl+C 停止。\n'
python3 -B "$root/dial/standalone.py" order "$runtime/gateway.jar" "$config"
