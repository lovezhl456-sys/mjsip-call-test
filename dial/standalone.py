"""分机独立启动，保持调用方的当前目录和相对路径。"""

import os
from pathlib import Path
import sys

from routes import check_ports
from settings import load_cloud_config, read_settings


def live(jar, config, tts_config, profile):
    if not jar.is_file():
        raise SystemExit(f"找不到网关 JAR {jar}")
    if not config.is_file():
        raise SystemExit(f"找不到 GPT-Live-1 配置 {config}")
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


def order(jar, config):
    check_ports([18092], [15074, *range(41600, 41640)])
    cloud = load_cloud_config(config)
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


if __name__ == "__main__":
    command = sys.argv[1]
    if command == "live":
        live(*map(Path, sys.argv[2:5]), sys.argv[5])
    elif command == "order":
        order(*map(Path, sys.argv[2:4]))
    elif command == "check-moss":
        check_ports([18091], [15073, *range(41500, 41540)])
    else:
        raise SystemExit("不支持的启动模式")
