# 各入口先设置 root。优先使用显式指定的外部 JAR，保留旧工作区的专用版本。
gateway="${MJSIP_GATEWAY_DIR:-$root/../mjsip-media-gateway}"
jar="$gateway/target/mjsip-media-gateway-0.1.0-SNAPSHOT.jar"
case "$1" in
  moss) jar="$gateway/.local/moss-interpret-gateway.jar" ;;
  live)
    live_jar="$gateway/.local/openai-live-gateway.jar"
    if [[ "${MJSIP_LIVE_PROFILE:-responses}" == client ]]; then
      live_jar="$gateway/.local/openai-live-client-gateway.jar"
    fi
    if [[ -f "$live_jar" ]]; then jar="$live_jar"; fi
    ;;
  standard) ;;
  *) printf '未知的网关模式 %s\n' "$1" >&2; return 2 ;;
esac
jar="${MJSIP_GATEWAY_JAR:-$jar}"

if [[ -f "$gateway/scripts/toolchain.sh" ]]; then
  source "$gateway/scripts/toolchain.sh"
elif [[ -n "${JAVA_HOME:-}" ]]; then
  export PATH="$JAVA_HOME/bin:$PATH"
fi
