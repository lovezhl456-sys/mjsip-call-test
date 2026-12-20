"""Run one media gateway and the local reply service for the dial-test routes."""
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
from threading import Thread
from configure import unified_rtp_range
from dial.echo import EchoServer
from dial.routes import UNIFIED_ROUTES as ROUTES
from dial.settings import OPENAI_NAMES, load_cloud_config, load_compatibility, read_settings

MOSS_NAMES = {"MOSS_API_KEY", "MOSS_REALTIME_URL", "MOSS_INTERPRET_URL", "MOSS_MODEL",
              "MOSS_VOICE_ID", "MOSS_PERSONA_NAME", "MOSS_PERSONA_PROMPT", "MOSS_INSTRUCTIONS",
              "MOSS_MAX_CONNECTIONS"}


def compatibility_profile(local, live, reply, tts_timeout_ms):
    names = {
        "tencent-url": "TENCENT_ASR_URL", "tencent-app-id": "TENCENT_ASR_APP_ID",
        "tencent-secret-id": "TENCENT_ASR_SECRET_ID", "tencent-secret-key": "TENCENT_ASR_SECRET_KEY",
        "aliyun-url": "ALIYUN_NLS_URL", "aliyun-token-url": "ALIYUN_NLS_TOKEN_URL",
        "aliyun-app-key": "ALIYUN_NLS_APP_KEY", "aliyun-access-id": "ALIYUN_AK_ID",
        "aliyun-access-secret": "ALIYUN_AK_SECRET", "aliyun-voice": "ALIYUN_NLS_VOICE",
    }
    return {
        "streaming": {**{prop: local[key] for prop, key in names.items()}, "reply-base": reply,
                      "aliyun-synthesis-timeout-ms": tts_timeout_ms},
        "live": {"endpoint": "wss://api.openai.com/v1/live/sessions", "api-key": live["OPENAI_API_KEY"],
                 **({"http-proxy": live["OPENAI_LIVE_HTTP_PROXY"]} if live.get("OPENAI_LIVE_HTTP_PROXY") else {})},
    }


def stop(_signal, _frame):
    raise KeyboardInterrupt


def main():
    jar, gateway, runtime = (Path(arg).resolve() for arg in sys.argv[1:4])
    sip, http = sys.argv[4:6]
    local, compat_live, timeout = load_compatibility(include_live=True)
    live = read_settings(gateway / ".local/openai-live.env", OPENAI_NAMES)
    moss = read_settings(gateway / ".local/moss-realtime.env", MOSS_NAMES)
    cloud = load_cloud_config(
        Path(os.environ.get("MJSIP_BUSINESS_ENV", gateway / ".local/streaming-cascade.env")))
    rtp = unified_rtp_range()
    copy = runtime / "gateway.jar"
    shutil.copyfile(jar, copy)
    signal.signal(signal.SIGTERM, stop)
    with (runtime / "reply.log").open("w") as reply_log, EchoServer(reply_log) as reply_server:
        Thread(target=reply_server.serve_forever, daemon=True).start()
        reply = f"http://127.0.0.1:{reply_server.server_port}"
        config = {"gateway": {"routing": {"routes": ROUTES, "profiles": {
            "compat": compatibility_profile(local, compat_live, reply, timeout)
        }}}}
        env = {**os.environ, **cloud, **live, **moss, "SPRING_APPLICATION_JSON": json.dumps(config),
               "SPEECH_MODE": "external", "SPEECH_REPLY_RPC_BASE": reply, "SPEECH_REPLY_RPC_TOKEN": "",
               "HTTP_BIND_IP": "127.0.0.1", "HTTP_PORT": http,
               "SIP_BIND_IP": "127.0.0.1", "SIP_ADVERTISE_IP": "127.0.0.1", "SIP_PORT": sip,
               "SIP_ANSWER_DELAY_MS": "0", "RTP_BIND_IP": "127.0.0.1", "RTP_ADVERTISE_IP": "127.0.0.1",
               "RTP_MIN_PORT": str(rtp.start), "RTP_MAX_PORT": str(rtp.stop - 1)}
        try:
            process = subprocess.Popen(["java", "-jar", str(copy)], env=env, start_new_session=True)
            try:
                return process.wait()
            finally:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=15)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()
        finally:
            reply_server.shutdown()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        pass
