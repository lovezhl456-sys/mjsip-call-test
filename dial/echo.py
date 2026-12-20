"""兼容线路与普通线路共用的本地应答服务。"""

import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from threading import Lock
from time import monotonic
from uuid import UUID


RPC_PATH = "/v1/speech/rpc"
STREAM_PREFIX = "/v1/speech/replies/"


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
