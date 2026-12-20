"""读取本项目使用的字段，绝不执行配置文件中的 shell 命令。"""

import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys

COMPAT = Path(os.environ.get("SPEECH_COMPAT_DIR", Path(__file__).resolve().parents[2] / "speech-compat-gateway"))
OPENAI_NAMES = {"OPENAI_API_KEY", "OPENAI_LIVE_HTTP_PROXY"}
REQUIRED_SETTINGS = (
    "TENCENT_ASR_APP_ID", "TENCENT_ASR_SECRET_ID", "TENCENT_ASR_SECRET_KEY",
    "ALIYUN_NLS_APP_KEY", "ALIYUN_AK_ID", "ALIYUN_AK_SECRET",
)
COMPAT_NAMES = set(REQUIRED_SETTINGS) | {
    "TENCENT_ASR_URL", "ALIYUN_NLS_URL", "ALIYUN_NLS_TOKEN_URL", "ALIYUN_NLS_VOICE",
}


def read_settings(path, allowed):
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        raise SystemExit(f"找不到配置文件：{path}") from None
    result = {}
    for number, line in enumerate(lines, 1):
        match = re.fullmatch(r"\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*", line)
        if not match or match[1] not in allowed:
            continue
        try:
            values = shlex.split(match[2], comments=True)
            if len(values) > 1 or match[1] in result:
                raise ValueError
        except ValueError:
            raise SystemExit(f"配置第 {number} 行无效：{path}") from None
        result[match[1]] = values[0] if values else ""
    return result


def compatibility_timeout(directory):
    prepare = directory / "scripts/route_config.py"
    if not prepare.is_file():
        # 已初始化的旧网关仍可使用自己的配置，缺失时给出明确的升级路径。
        if not (directory / ".local/compat.env").is_file():
            raise SystemExit(f"缺少 {prepare}，请先初始化兼容网关或设置 SPEECH_COMPAT_DIR")
        try:
            return max(12000, int(os.environ.get("COMPAT_TTS_TOTAL_TIMEOUT_MS", "30000")) + 2000)
        except ValueError:
            raise SystemExit("COMPAT_TTS_TOTAL_TIMEOUT_MS 必须为整数") from None
    try:
        output = subprocess.run([sys.executable, "-B", str(prepare), "--prepare"], check=True,
                                text=True, stdout=subprocess.PIPE, timeout=10)
        metadata = json.loads(output.stdout)
        if (isinstance(metadata, dict) and type(metadata.get("version")) is int
                and metadata["version"] == 1):
            timeout = metadata.get("clientTtsTimeoutMs")
            if type(timeout) is int and timeout >= 12000:
                return timeout
    except (subprocess.SubprocessError, OSError, ValueError):
        pass
    raise SystemExit(f"兼容网关未返回有效的 v1 配置：{prepare}")


def load_compatibility(*, include_live, directory=COMPAT):
    timeout = compatibility_timeout(directory)
    path = directory / ".local/compat.env"
    local = read_settings(path, COMPAT_NAMES)
    if any(not local.get(key) for key in COMPAT_NAMES):
        raise SystemExit(f"兼容配置缺少必填值：{path}")
    live = {}
    if include_live:
        path = directory / ".local/openai-live.env"
        live = {"OPENAI_LIVE_HTTP_PROXY": "", **read_settings(path, OPENAI_NAMES)}
        key = live.get("OPENAI_API_KEY", "")
        if not key or any(char.isspace() for char in key):
            raise SystemExit(f"OPENAI_API_KEY 无效：{path}")
    return local, live, timeout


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
