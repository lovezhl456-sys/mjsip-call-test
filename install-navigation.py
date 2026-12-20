"""Install the 8080 site and add its card next to the existing architecture card."""

import argparse
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parent
include = Path("/opt/homebrew/etc/nginx/sites-8080/mjsip-call-test.conf")
index = Path("/opt/homebrew/var/www/index.html")
nginx = "/opt/homebrew/bin/nginx"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--freeswitch-ws-port", type=int, default=15066)
options = parser.parse_args()
if not 1024 <= options.freeswitch_ws_port <= 65535:
    parser.error("--freeswitch-ws-port 须在 1024–65535")
href = 'href="/mjsip-call-test/"'
anchor = 'href="/mjsip-architecture/"'
card = (
    '<a class="card" href="/mjsip-call-test/" '
    'data-search="MjSIP Media Core WebRTC FreeSWITCH SIP RTP 网关 语音 拨测 回声">'
    '<b>MjSIP 语音拨测</b><span>浏览器拨号 · 双向回声 · 业务网关</span></a>\n'
)


def replace(path, content):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stage:
        stage.write(content)
        temp = Path(stage.name)
    try:
        temp.chmod(path.stat().st_mode & 0o777 if path.exists() else 0o644)
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


original_index = index.read_text()
new_index = original_index
if href not in original_index:
    lines = original_index.splitlines(keepends=True)
    positions = [position for position, line in enumerate(lines) if anchor in line]
    if len(positions) != 1:
        raise SystemExit("导航中未找到唯一的 MjSIP 架构图入口。")
    lines.insert(positions[0] + 1, card)
    new_index = "".join(lines)

previous = include.read_bytes() if include.exists() else None
config = (root / "nginx.conf").read_text().replace(
    "/opt/voice-demo/mjsip-call-test/site/", f"{root}/site/",
).replace(
    "proxy_pass http://127.0.0.1:15066/;",
    f"proxy_pass http://127.0.0.1:{options.freeswitch_ws_port}/;",
).encode()
try:
    if previous != config:
        replace(include, config)
    subprocess.run([nginx, "-t"], check=True)
    if previous != config:
        subprocess.run([nginx, "-s", "reload"], check=True)
    if new_index != original_index:
        if index.read_text() != original_index:
            raise RuntimeError("总导航同时发生修改，请重新运行安装脚本。")
        replace(index, new_index.encode())
except Exception:
    if previous is None:
        include.unlink(missing_ok=True)
    elif previous != config:
        replace(include, previous)
    if previous != config:
        subprocess.run([nginx, "-s", "reload"], check=False)
    raise
