"""Start and stop only the additional OpenAI test extensions."""

import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import runpy
import shutil
import signal
import subprocess
import tempfile
from threading import Thread
from time import monotonic, sleep
from urllib.error import URLError
from urllib.request import urlopen

from configure import check_ports

ROOT = Path(__file__).resolve().parent
COMPAT = ROOT.parent / "speech-compat-gateway"
SOURCE = Path(os.environ.get("MJSIP_GATEWAY_DIR", ROOT.parent / "mjsip-media-gateway"))
ROUTES = {
    "9910": ("streaming-cascade", 15080, 18110, 41700),
    "9913": ("openai-live-client", 15083, 18113, 41800),
    "9914": ("order-lookup", 15084, 18114, 41900),
}


def wait_health(process, port, log):
    deadline = monotonic() + 20
    while process.poll() is None and monotonic() < deadline:
        try:
            with urlopen(f"http://127.0.0.1:{port}/healthz", timeout=0.5) as response:
                if json.load(response).get("status") == "UP":
                    return
        except (URLError, OSError, ValueError):
            sleep(0.2)
    raise SystemExit(f"端口 {port} 启动未就绪：{log}")


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def child(stack, cmd, env, log, port):
    output = stack.enter_context(log.open("w"))
    process = subprocess.Popen(cmd, env=env, stdout=output, stderr=subprocess.STDOUT, start_new_session=True)
    stack.callback(stop, process)
    wait_health(process, port, log)
    return process


def command_exit(_signal, _frame):
    raise SystemExit(0)


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("route", nargs="?", default="all", choices=["all", *ROUTES])
    parser.add_argument("--existing-compat", action="store_true",
                        help="Use an already running compatibility service on 18120")
    args = parser.parse_args()
    selected = list(ROUTES) if args.route == "all" else [args.route]
    for route in selected:
        _, sip, http, rtp = ROUTES[route]
        check_ports([http], [sip, *range(rtp, rtp + 40)])
    if not args.existing_compat:
        check_ports([18120], [])
    default_jar = SOURCE / "target/mjsip-media-gateway-0.1.0-SNAPSHOT.jar"
    jar = Path(os.environ.get("MJSIP_GATEWAY_JAR", default_jar))
    if not jar.is_file():
        raise SystemExit(f"请先构建 MjSIP 网关：{jar}")

    settings = runpy.run_path(str(COMPAT / "scripts/start.py"))
    local = settings["local_settings"]()
    openai = settings["openai_settings"]() if "9913" in selected else {}
    echo = runpy.run_path(str(ROOT / "business-echo.py"))
    flag = ROOT / ".local"
    flag.mkdir(exist_ok=True)
    run_dir = Path(tempfile.mkdtemp(prefix="openai-compat.", dir=flag))
    print(f"新线路日志：{run_dir}", flush=True)
    for signum in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(signum, command_exit)

    with ExitStack() as stack:
        processes = []
        if not args.existing_compat:
            processes.append(child(stack, [str(COMPAT / "scripts/start.sh")], os.environ,
                                   run_dir / "provider.log", 18120))
        else:
            with urlopen("http://127.0.0.1:18120/healthz", timeout=2) as response:
                if json.load(response).get("status") != "UP":
                    raise SystemExit("18120 兼容服务未就绪")
        for route in selected:
            mode, sip, http, rtp = ROUTES[route]
            folder = run_dir / route
            folder.mkdir()
            runtime_jar = folder / "gateway.jar"
            shutil.copyfile(jar, runtime_jar)
            stack.callback(runtime_jar.unlink, missing_ok=True)
            env = {**os.environ, **local}
            env.pop("SPEECH_API_KEY", None)
            env.pop("OPENAI_API_KEY", None)
            env.update(SPEECH_MODE=mode, HTTP_BIND_IP="127.0.0.1", HTTP_PORT=str(http),
                       SIP_BIND_IP="127.0.0.1", SIP_ADVERTISE_IP="127.0.0.1", SIP_PORT=str(sip),
                       SIP_ANSWER_DELAY_MS="0", RTP_BIND_IP="127.0.0.1", RTP_ADVERTISE_IP="127.0.0.1",
                       RTP_MIN_PORT=str(rtp), RTP_MAX_PORT=str(rtp + 39))
            if route == "9910":
                reply_log = stack.enter_context((folder / "reply.log").open("w"))
                server = stack.enter_context(echo["EchoServer"](reply_log))
                Thread(target=server.serve_forever, daemon=True).start()
                stack.callback(server.shutdown)
                env.update(SPEECH_REPLY_RPC_BASE=f"http://127.0.0.1:{server.server_port}",
                           SPEECH_REPLY_RPC_TOKEN="")
            else:
                env["RTP_IDLE_KEEPALIVE"] = "true"
            if route == "9913":
                env.update(openai, OPENAI_LIVE_URL="wss://api.openai.com/v1/live/sessions",
                           RTP_TIMEOUT_SECONDS="75")
                env["ALIYUN_NLS_SYNTHESIS_TIMEOUT_MS"] = str(settings["client_tts_timeout_ms"]())
            processes.append(child(stack, ["java", "-jar", str(runtime_jar)], env,
                                   folder / "gateway.log", http))
            print(f"{route} 就绪，SIP/UDP {sip}，HTTP {http}。", flush=True)
        while all(process.poll() is None for process in processes):
            sleep(0.25)
        raise SystemExit("新链路进程退出，请检查本次运行日志。")


if __name__ == "__main__":
    run()
