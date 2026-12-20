"""Run one media gateway and the local reply service for the dial-test routes."""
import json
import os
from pathlib import Path
import runpy
import shutil
import signal
import subprocess
import sys
from threading import Thread
from configure import unified_rtp_range

ROOT = Path(__file__).resolve().parent
COMPAT = ROOT.parent / "speech-compat-gateway"
ROUTES = {
    "9900": {"mode": "streaming-cascade"},
    "9901": {"mode": "external", "sample-rate": 8000},
    "9902": {"mode": "openai-live", "idle-keepalive": True, "rtp-timeout-seconds": 75},
    "9903": {"mode": "openai-live-client", "idle-keepalive": True, "rtp-timeout-seconds": 75},
    "9904": {"mode": "order-lookup", "idle-keepalive": True},
    "9905": {"mode": "moss-interpret", "idle-keepalive": True},
    "9910": {"mode": "streaming-cascade", "profile": "compat"},
    "9913": {"mode": "openai-live-client", "profile": "compat", "idle-keepalive": True,
             "rtp-timeout-seconds": 75},
    "9914": {"mode": "order-lookup", "profile": "compat", "idle-keepalive": True},
}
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
    settings = runpy.run_path(str(COMPAT / "scripts/start.py"))
    business = runpy.run_path(str(ROOT / "business-echo.py"))
    read = settings["read_settings"]
    live = read(gateway / ".local/openai-live.env", settings["OPENAI_NAMES"])
    moss = read(gateway / ".local/moss-realtime.env", MOSS_NAMES)
    cloud = business["load_cloud_config"](
        Path(os.environ.get("MJSIP_BUSINESS_ENV", gateway / ".local/streaming-cascade.env")))
    rtp = unified_rtp_range()
    copy = runtime / "gateway.jar"
    shutil.copyfile(jar, copy)
    signal.signal(signal.SIGTERM, stop)
    with (runtime / "reply.log").open("w") as reply_log, business["EchoServer"](reply_log) as reply_server:
        Thread(target=reply_server.serve_forever, daemon=True).start()
        reply = f"http://127.0.0.1:{reply_server.server_port}"
        config = {"gateway": {"routing": {"routes": ROUTES, "profiles": {
            "compat": compatibility_profile(settings["local_settings"](), settings["openai_settings"](),
                                            reply, settings["client_tts_timeout_ms"]())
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
