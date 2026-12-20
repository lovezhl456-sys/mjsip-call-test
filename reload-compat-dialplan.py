"""Add the three compatibility extensions to a running local test FreeSWITCH."""

from pathlib import Path
import re
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from configure import split_bridges

ROOT = Path(__file__).resolve().parent
NAMES = ("call-openai-compat-business", "call-openai-compat-live-client", "call-openai-compat-order")


def active_config():
    sockets = subprocess.run(["lsof", "-nP", "-iTCP:15066", "-sTCP:LISTEN", "-Fp"],
                             check=True, capture_output=True, text=True).stdout
    pids = {line[1:] for line in sockets.splitlines() if re.fullmatch(r"p[0-9]+", line)}
    if len(pids) != 1:
        raise SystemExit("找不到唯一的本机拨测 FreeSWITCH 实例")
    files = subprocess.run(["lsof", "-a", "-p", pids.pop(), "-Fn"],
                           check=True, capture_output=True, text=True).stdout
    runs = {Path(line[1:]).parent for line in files.splitlines()
            if line.startswith("n" + str(ROOT / ".local" / "run.")) and line.endswith("/console.in")}
    if len(runs) != 1:
        raise SystemExit("找不到拨测 FreeSWITCH 的活动配置目录")
    return runs.pop() / "conf/freeswitch.xml"


def main():
    path = active_config()
    original = path.read_text()
    template = (ROOT / "freeswitch.xml").read_text()
    business_block = re.search(r'<extension name="call-business">.*?</extension>', original, re.S)
    business = re.search(r'sofia/telephone/(9900|speech-gateway)@127\.0\.0\.1:(\d+)', business_block[0]) if business_block else None
    if not business:
        raise SystemExit("活动拨测配置缺少 9900 目标")
    user, port = business.groups()
    if user == "speech-gateway":
        template = split_bridges(template, port)
    template = template.replace("{business_port}", port)
    blocks = []
    for name in NAMES:
        pattern = rf'      <extension name="{name}">.*?</extension>\n'
        if re.search(pattern, original, re.S):
            continue
        block = re.search(pattern, template, re.S)
        if not block:
            raise SystemExit(f"模板缺少 {name}")
        blocks.append(block[0].replace("${{sip_h_X-Mjsip-Probe}}", "${sip_h_X-Mjsip-Probe}"))
    if not blocks:
        print("新增分机已在活动拨测配置中")
        return
    marker = '      <extension name="call-moss-interpret">'
    if original.count(marker) != 1:
        raise SystemExit("活动拨测配置缺少唯一插入位置")
    updated = original.replace(marker, "".join(blocks) + marker)
    xml = ET.fromstring(updated)
    settings = {p.get("name"): p.get("value") for p in xml.findall(
        ".//configuration[@name='event_socket.conf']/settings/param")}

    def reload():
        result = subprocess.run(["fs_cli", "-H", "127.0.0.1", "-P", settings["listen-port"],
                                 "-p", settings["password"], "-x", "reloadxml"],
                                capture_output=True, text=True, timeout=5)
        return result.returncode == 0 and "+OK" in result.stdout

    def replace(contents):
        with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as file:
            file.write(contents)
            stage = Path(file.name)
        try:
            stage.chmod(0o600)
            stage.replace(path)
        finally:
            stage.unlink(missing_ok=True)

    replace(updated)
    try:
        if not reload():
            raise RuntimeError("FreeSWITCH 未确认 reloadxml")
    except (RuntimeError, subprocess.TimeoutExpired):
        replace(original)
        try:
            reload()
        except subprocess.TimeoutExpired:
            pass
        raise SystemExit("FreeSWITCH 重载失败，已恢复原配置") from None
    print("已增量加载 9910、9913、9914")


if __name__ == "__main__":
    main()
