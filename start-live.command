#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd -P)"
gateway="${MJSIP_GATEWAY_DIR:-$root/../mjsip-media-gateway}"
profile="${MJSIP_LIVE_PROFILE:-responses}"
live_jar="$gateway/.local/openai-live-gateway.jar"
if [[ "$profile" == client ]]; then
  live_jar="$gateway/.local/openai-live-client-gateway.jar"
fi
[[ -f "$live_jar" ]] || live_jar="$gateway/target/mjsip-media-gateway-0.1.0-SNAPSHOT.jar"
jar="${MJSIP_GATEWAY_JAR:-$live_jar}"
config="$gateway/.local/openai-live.env"
[[ ! -f "$gateway/scripts/toolchain.sh" ]] || source "$gateway/scripts/toolchain.sh"

tts_config="${MJSIP_TTS_ENV:-$gateway/.local/streaming-cascade.env}"
exec python3 - "$root" "$jar" "$config" "$tts_config" "$profile" <<'PY'
import os
from pathlib import Path
import re
import sys

root, jar, config, tts_config = map(Path, sys.argv[1:5])
profile = sys.argv[5]
sys.path.insert(0, str(root))
from configure import check_ports

if not jar.is_file():
    raise SystemExit(f"找不到网关 JAR {jar}")
if not config.is_file():
    raise SystemExit(f"找不到 GPT-Live-1 配置 {config}")

def read_settings(path, keys):
    values = {}
    for line in path.read_text().splitlines():
        setting = re.fullmatch(r"\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*", line)
        if setting and setting[1] in keys:
            values[setting[1]] = setting[2].strip("'\042")
    return values


settings = read_settings(config, {"OPENAI_API_KEY", "OPENAI_LIVE_HTTP_PROXY"})
key = settings.get("OPENAI_API_KEY", "")
if not key or any(character.isspace() for character in key):
    raise SystemExit(f"请在 {config} 填写 OPENAI_API_KEY")

tts = {}
if profile == "client":
    required = {"ALIYUN_NLS_APP_KEY", "ALIYUN_AK_ID", "ALIYUN_AK_SECRET"}
    if not tts_config.is_file():
        raise SystemExit(f"找不到阿里 TTS 配置 {tts_config}")
    tts = read_settings(tts_config, required | {"ALIYUN_NLS_URL", "ALIYUN_NLS_TOKEN_URL", "ALIYUN_NLS_VOICE"})
    if missing := sorted(name for name in required if not tts.get(name)):
        raise SystemExit(f"请在 {tts_config} 填写 {', '.join(missing)}")
    extension, sip, http, rtp, mode = "9903 Client 委派", 15072, 18090, 41400, "openai-live-client"
elif profile == "responses":
    extension, sip, http, rtp, mode = "9902 GPT-Live-1", 15071, 18089, 41300, "openai-live"
else:
    raise SystemExit("无效的 GPT-Live 启动模式")
check_ports([http], [sip, *range(rtp, rtp + 40)])
env = {
    **os.environ,
    **tts,
    "OPENAI_API_KEY": key,
    "OPENAI_LIVE_URL": "wss://api.openai.com/v1/live/sessions",
    "OPENAI_LIVE_HTTP_PROXY": os.environ.get("OPENAI_LIVE_HTTP_PROXY", settings.get("OPENAI_LIVE_HTTP_PROXY", "")),
    "SPEECH_MODE": mode,
    "HTTP_BIND_IP": "127.0.0.1",
    "HTTP_PORT": str(http),
    "SIP_BIND_IP": "127.0.0.1",
    "SIP_ADVERTISE_IP": "127.0.0.1",
    "SIP_PORT": str(sip),
    "SIP_ANSWER_DELAY_MS": "0",
    "RTP_BIND_IP": "127.0.0.1",
    "RTP_ADVERTISE_IP": "127.0.0.1",
    "RTP_MIN_PORT": str(rtp),
    "RTP_MAX_PORT": str(rtp + 39),
    "RTP_IDLE_KEEPALIVE": "true",
    "RTP_TIMEOUT_SECONDS": "75",
}
env.pop("SPEECH_API_KEY", None)
print(f"启动 {extension} 网关，SIP/UDP 127.0.0.1:{sip}。Ctrl+C 停止。", flush=True)
os.execvpe("java", ["java", "-jar", str(jar)], env)
PY
