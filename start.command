#!/bin/bash
set -euo pipefail

export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
root="$(cd "$(dirname "$0")" && pwd -P)"
gateway="${MJSIP_GATEWAY_DIR:-$root/../mjsip-media-gateway}"
jar="${MJSIP_GATEWAY_JAR:-$gateway/target/mjsip-media-gateway-0.1.0-SNAPSHOT.jar}"
business_port="${MJSIP_SIP_PORT:-5070}"
http_port=8088
layout="${MJSIP_DIAL_LAYOUT:-unified}"
[[ "$layout" == unified || "$layout" == split ]] || { printf 'MJSIP_DIAL_LAYOUT 必须是 unified 或 split。\n' >&2; exit 1; }
[[ "$layout" != split ]] || http_port=18088
echo_only="${MJSIP_ECHO_ONLY:-0}"
if [[ "$echo_only" == 1 && "$layout" != unified ]]; then
  printf 'MJSIP_ECHO_ONLY=1 需要 unified 布局。\n' >&2
  exit 1
fi
media_ip="${BROWSER_RTP_IP:-127.0.0.1}"
site="http://127.0.0.1:8080/mjsip-call-test/"

fail() { printf '%s\n' "$*" >&2; exit 1; }
[[ -f "$jar" ]] || fail "找不到网关 JAR。请先在 $gateway 运行 ./scripts/mvnw -DskipTests package。"
[[ ! -f "$gateway/scripts/toolchain.sh" ]] || source "$gateway/scripts/toolchain.sh"
for dependency in freeswitch fs_cli java node python3 curl rg; do
  command -v "$dependency" >/dev/null || fail "缺少运行依赖 $dependency"
done
node -e 'if (!globalThis.WebSocket) process.exit(1)' || fail "需要支持内置 WebSocket 的 Node.js 22.5 或更新版本。"
module_dir="$(dirname "$(command -v freeswitch)")/../lib/freeswitch/mod"
for module in mod_sofia mod_dialplan_xml mod_dptools mod_event_socket mod_commands; do
  [[ -f "$module_dir/$module.so" ]] || fail "找不到 FreeSWITCH 模块 $module"
done
curl --fail --silent --show-error --max-time 2 "$site" >/dev/null || fail "8080 站点尚未部署，见 $root/README.md。"

mkdir -p "$root/.local"
lock="$root/.local/active"
mkdir "$lock" 2>/dev/null || fail "测试服务已有启动脚本，或上次被强制结束。请先检查 ${lock}。"
children=()
stop() {
  trap - EXIT INT TERM HUP
  if (( ${#children[@]} )); then
    kill "${children[@]}" 2>/dev/null || true
    wait "${children[@]}" 2>/dev/null || true
  fi
  rm -f "$lock/pid"
  rmdir "$lock"
}
trap stop EXIT
trap 'exit 0' INT TERM HUP
printf '%s\n' "$$" > "$lock/pid"
run="$(mktemp -d "$root/.local/run.XXXXXXXX")"
printf '运行日志 %s\n' "$run"

read -r event_port event_password < <(python3 "$root/configure.py" "$run" "$business_port" "$media_ip" "$layout" "$http_port")
[[ -n "$event_port" && -n "$event_password" ]] || fail "测试配置生成失败。"
if [[ "$(uname -s)" == Darwin ]]; then
  switch_lib="$(cd "$module_dir/../.." && pwd -P)/libfreeswitch.dylib"
  [[ -f "$switch_lib" ]] || fail "找不到 $switch_lib"
  mkdir "$run/lib"
  ln -s "$switch_lib" "$run/lib/libfreeswitch.dylib"
fi

if [[ "$echo_only" == 1 ]]; then
  rtp_min="${MJSIP_UNIFIED_RTP_MIN:-40000}"
  rtp_max="${MJSIP_UNIFIED_RTP_MAX:-40199}"
  env -u OPENAI_API_KEY -u SPEECH_API_KEY \
    HTTP_BIND_IP=127.0.0.1 HTTP_PORT="$http_port" SIP_BIND_IP=127.0.0.1 SIP_PORT="$business_port" \
    SIP_ADVERTISE_IP=127.0.0.1 RTP_BIND_IP=127.0.0.1 RTP_ADVERTISE_IP=127.0.0.1 \
    RTP_MIN_PORT="$rtp_min" RTP_MAX_PORT="$rtp_max" SPEECH_MODE=external AGENT_SAMPLE_RATE=8000 \
    SIP_ANSWER_DELAY_MS=0 SPRING_APPLICATION_JSON='{"gateway":{"routing":{"routes":{"9901":{"mode":"external","sample-rate":8000}}}}}' \
    java -jar "$jar" > "$run/gateway.log" 2>&1 &
elif [[ "$layout" == unified ]]; then
  python3 -B "$root/unified-gateway.py" "$jar" "$gateway" "$run" "$business_port" "$http_port" \
    > "$run/gateway.log" 2>&1 &
else
  env -u OPENAI_API_KEY -u SPEECH_API_KEY \
    HTTP_BIND_IP=127.0.0.1 HTTP_PORT=18088 SIP_BIND_IP=127.0.0.1 SIP_PORT=15070 \
    SIP_ADVERTISE_IP=127.0.0.1 RTP_BIND_IP=127.0.0.1 RTP_ADVERTISE_IP=127.0.0.1 \
    RTP_MIN_PORT=41200 RTP_MAX_PORT=41239 SPEECH_MODE=external AGENT_SAMPLE_RATE=8000 \
    SIP_ANSWER_DELAY_MS=0 java -jar "$jar" > "$run/gateway.log" 2>&1 &
fi
gateway_pid=$!
children+=("$gateway_pid")

mkfifo "$run/console.in"
exec 8<> "$run/console.in"
freeswitch -nf -c -nonat -np -base "$run" -conf "$run/conf" -log "$run/log" \
  -run "$run/run" -db "$run/db" -storage "$run/storage" -mod "$module_dir" \
  <&8 > "$run/freeswitch.log" 2>&1 &
switch_pid=$!
children+=("$switch_pid")

ready=0
for (( attempt=0; attempt<100; attempt++ )); do
  kill -0 "$gateway_pid" "$switch_pid" 2>/dev/null || fail "启动失败，检查 $run 中的日志。"
  if curl -fs --max-time 1 "http://127.0.0.1:$http_port/healthz" >/dev/null &&
      fs_cli -H 127.0.0.1 -P "$event_port" -p "$event_password" -x 'sofia status' \
      > "$run/profiles.txt" 2>/dev/null &&
      rg -q '127\.0\.0\.1:15060.*RUNNING' "$run/profiles.txt" &&
      rg -q '127\.0\.0\.1:15061.*RUNNING' "$run/profiles.txt"; then
    ready=1
    break
  fi
  sleep 0.15
done
(( ready )) || fail "网关或 Sofia profile 未就绪，检查 $run 中的日志。"

echo_route=
[[ "$layout" != unified ]] || echo_route=9901
node "$root/echo-agent.mjs" "$http_port" "$echo_route" > "$run/echo.log" 2>&1 &
children+=("$!")
printf '网页 %s\n' "$site"
if [[ "$layout" == unified ]]; then
  printf '拨测布局 unified · 语音中控 SIP 127.0.0.1:%s · HTTP %s\n' "$business_port" "$http_port"
else
  printf '拨测布局 split · 回声 SIP 127.0.0.1:15070 · HTTP %s\n' "$http_port"
fi
printf 'Ctrl+C 停止。\n'
[[ "${MJSIP_NO_OPEN:-0}" == 1 ]] || open "$site"
while kill -0 "${children[@]}" 2>/dev/null; do
  sleep 1
done
fail "测试进程已退出，检查 $run 中的日志。"
