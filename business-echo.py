"""Run the dedicated 9900 gateway and its local transcript readback service."""

import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
from threading import Thread
from time import monotonic, sleep
from urllib.error import URLError
from urllib.request import urlopen
from zipfile import BadZipFile, ZipFile

from dial.routes import check_ports
from dial.echo import EchoServer
from dial.settings import load_cloud_config


def wait_for_gateway(process, log):
    deadline = monotonic() + 20
    while process.poll() is None and monotonic() < deadline:
        try:
            with urlopen("http://127.0.0.1:8088/healthz", timeout=1) as response:
                if json.load(response).get("status") == "UP":
                    return
        except (URLError, OSError, ValueError):
            pass
        sleep(0.2)
    raise SystemExit(f"业务网关启动未就绪，查看日志 {log}")


def main():
    jar, config_file = map(Path, sys.argv[1:3])
    if not jar.is_file():
        raise SystemExit(f"找不到网关 JAR {jar}")
    if not config_file.is_file():
        raise SystemExit(f"找不到腾讯 ASR 与阿里 TTS 的配置文件 {config_file}")
    try:
        sip_port = int(sys.argv[3])
        if not 1 <= sip_port <= 65535:
            raise ValueError
    except ValueError:
        raise SystemExit("MJSIP_SIP_PORT 必须为 1 至 65535 之间的端口。") from None
    check_ports([8088], [sip_port, *range(40000, 40200)])
    config = load_cloud_config(config_file)
    local = Path(__file__).resolve().parent / ".local"
    local.mkdir(exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix="business-echo.", dir=local))
    gateway_log = run / "gateway.log"
    print(f"业务复述日志 {run}", flush=True)

    with tempfile.TemporaryDirectory(dir=run) as runtime_dir, (run / "reply.log").open("w") as reply_log, EchoServer(reply_log) as server:
        # Keep later Maven builds from replacing the archive under a running JVM.
        runtime_jar = Path(runtime_dir) / jar.name
        shutil.copyfile(jar, runtime_jar)
        try:
            with ZipFile(runtime_jar) as archive:
                if archive.testzip() is not None:
                    raise BadZipFile("invalid JAR entry")
        except BadZipFile:
            raise SystemExit("网关 JAR 不完整，请等构建结束后重新启动。") from None

        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        env = {
            **os.environ, **config,
            "SPEECH_MODE": "streaming-cascade",
            "SPEECH_REPLY_RPC_BASE": f"http://127.0.0.1:{server.server_port}",
            "SPEECH_REPLY_RPC_TOKEN": "",
            "HTTP_BIND_IP": "127.0.0.1", "HTTP_PORT": "8088",
            "SIP_BIND_IP": "127.0.0.1", "SIP_ADVERTISE_IP": "127.0.0.1",
            "SIP_PORT": str(sip_port), "SIP_ANSWER_DELAY_MS": "0",
            "RTP_BIND_IP": "127.0.0.1", "RTP_ADVERTISE_IP": "127.0.0.1",
            "RTP_MIN_PORT": "40000", "RTP_MAX_PORT": "40199",
        }
        try:
            with gateway_log.open("w") as file:
                process = subprocess.Popen(
                    ["java", "-jar", str(runtime_jar)], env=env, stdout=file, stderr=file,
                    start_new_session=True,
                )
                try:
                    wait_for_gateway(process, gateway_log)
                    print(f"9900 复述场景就绪，SIP/UDP 127.0.0.1:{sip_port}。Ctrl+C 停止。", flush=True)
                    print("拨测页 http://127.0.0.1:8080/mjsip-call-test/", flush=True)
                    if process.wait():
                        raise SystemExit(f"业务网关退出，查看日志 {gateway_log}")
                finally:
                    if process.poll() is None:
                        process.terminate()
                        try:
                            process.wait(timeout=8)
                        except subprocess.TimeoutExpired:
                            process.kill()
                            process.wait()
        finally:
            server.shutdown()


def stop(_signal, _frame):
    raise KeyboardInterrupt


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, stop)
    try:
        main()
    except KeyboardInterrupt:
        pass
