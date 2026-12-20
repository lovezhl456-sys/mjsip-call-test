"""Run the dedicated 9900 gateway and its local transcript readback service."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hashlib
import json
import os
from pathlib import Path
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
from threading import Lock, Thread
from time import monotonic, sleep
from urllib.error import URLError
from urllib.request import urlopen
from uuid import UUID
from zipfile import BadZipFile, ZipFile

from configure import check_ports


RPC_PATH = "/v1/speech/rpc"
STREAM_PREFIX = "/v1/speech/replies/"
REQUIRED_SETTINGS = (
    "TENCENT_ASR_APP_ID", "TENCENT_ASR_SECRET_ID", "TENCENT_ASR_SECRET_KEY",
    "ALIYUN_NLS_APP_KEY", "ALIYUN_AK_ID", "ALIYUN_AK_SECRET",
)


class EchoServer(ThreadingHTTPServer):
    def __init__(self, reply_log):
        self.reply_log = reply_log
        super().__init__(("127.0.0.1", 0), EchoHandler)
        self.lock = Lock()
        self.turns = {}

    def expire_turns(self, now):
        for turn_id, (expiry, _) in list(self.turns.items()):
            if expiry <= now:
                del self.turns[turn_id]

    def register(self, turn_id, text):
        with self.lock:
            now = monotonic()
            self.expire_turns(now)
            if turn_id in self.turns:
                return True
            if len(self.turns) >= 256:
                return False
            self.turns[turn_id] = (now + 60, text)
            return True

    def cancel(self, turn_id):
        with self.lock:
            now = monotonic()
            self.expire_turns(now)
            if turn_id not in self.turns and len(self.turns) >= 256:
                return False
            self.turns[turn_id] = (now + 60, None)
            return True

    def take(self, turn_id):
        with self.lock:
            now = monotonic()
            self.expire_turns(now)
            if turn_id not in self.turns:
                return None
            _, text = self.turns[turn_id]
            self.turns[turn_id] = (now + 60, None)
            return text


class EchoHandler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(3)

    def log_message(self, *_):
        pass

    def send_body(self, mime, body):
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass

    def do_POST(self):
        if self.path != RPC_PATH:
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 16384:
                raise ValueError
            request = json.loads(self.rfile.read(length))
            request_id = request["id"]
            params = request["params"]
            turn_id = str(UUID(params["turnId"]))
            if request["jsonrpc"] != "2.0" or not isinstance(request_id, str):
                raise ValueError
            method = request["method"]
            if method == "speech.reply.start":
                text = params["text"]
                if request_id != turn_id or not isinstance(text, str) or not text.strip():
                    raise ValueError
                if len(text) > 200:
                    self.send_error(422)
                    return
                accepted = self.server.register(turn_id, text)
            elif method == "speech.reply.cancel":
                accepted = self.server.cancel(turn_id)
            else:
                raise ValueError
        except (ValueError, KeyError, TypeError, AttributeError, TimeoutError):
            self.send_error(400)
            return
        reply = {"jsonrpc": "2.0", "id": request_id, "result": {"accepted": accepted}}
        self.send_body("application/json", json.dumps(reply).encode())

    def do_GET(self):
        if not self.path.startswith(STREAM_PREFIX) or not self.path.endswith("/stream"):
            self.send_error(404)
            return
        turn_id = self.path[len(STREAM_PREFIX):-len("/stream")]
        text = self.server.take(turn_id)
        if text is None:
            self.send_error(404)
            return
        body = json.dumps({"type": "delta", "text": text}, ensure_ascii=False).encode()
        digest = hashlib.sha256(text.encode()).hexdigest()
        print(f"复述轮次 {turn_id} 字符数={len(text)} SHA256={digest}",
              file=self.server.reply_log, flush=True)
        self.send_body("application/x-ndjson; charset=utf-8", body + b'\n{"type":"done"}\n')


def load_cloud_config(path):
    config = {}
    for index, raw in enumerate(path.read_text().splitlines(), 1):
        line = raw.strip().removeprefix("export ")
        if not line.startswith(("TENCENT_ASR_", "ALIYUN_")):
            continue
        key, separator, value = line.partition("=")
        try:
            values = shlex.split(value, comments=True)
            if not separator or len(values) > 1:
                raise ValueError
        except ValueError:
            raise SystemExit(f"云配置第 {index} 行格式无效。") from None
        config[key.strip()] = values[0] if values else ""
    missing = [key for key in REQUIRED_SETTINGS if not config.get(key)]
    if missing:
        raise SystemExit("云配置缺少 " + "、".join(missing))
    return config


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
