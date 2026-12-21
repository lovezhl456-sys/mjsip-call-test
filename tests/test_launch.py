"""离线检查拨测模式、兼容网关协议及原有启动入口，不访问真实语音服务。"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from dial.routes import ROUTES, SPLIT_PORTS, UNIFIED_ROUTES
from dial.settings import COMPAT_NAMES, load_compatibility, read_settings


ROOT = Path(__file__).resolve().parents[1]


class Configuration(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.gateway = Path(tmp.name) / "test gateway"
        self.local = self.gateway / ".local"
        self.local.mkdir(parents=True)
        self.compat = self.local / "compat.env"
        self.compat.write_text("".join(f"{name}=fixture\n" for name in sorted(COMPAT_NAMES)))

    def test_preconfigured_gateway_does_not_load_launcher(self):
        scripts = self.gateway / "scripts"
        scripts.mkdir()
        (scripts / "start.py").write_text("raise RuntimeError('launcher must stay idle')\n")
        with patch.dict(os.environ, {"COMPAT_TTS_TOTAL_TIMEOUT_MS": "2400"}):
            local, live, timeout = load_compatibility(directory=self.gateway, include_live=False)
        self.assertEqual(set(local), COMPAT_NAMES)
        self.assertEqual(live, {})
        self.assertEqual(timeout, 12000)

    def test_legacy_gateway_at_configured_path_requires_one_initialization(self):
        legacy = self.gateway / "first release"
        scripts = legacy / "scripts"
        scripts.mkdir(parents=True)
        (scripts / "start.py").write_text("raise RuntimeError('launcher must stay idle')\n")
        env = {"PATH": os.environ["PATH"], "SPEECH_COMPAT_DIR": str(legacy),
               "COMPAT_TTS_TOTAL_TIMEOUT_MS": "40500"}
        cmd = [sys.executable, "-B", "-c",
               "from dial.settings import load_compatibility; print(load_compatibility(include_live=False)[2])"]
        first = subprocess.run(cmd, cwd=ROOT, env=env, text=True, capture_output=True, timeout=10)
        self.assertNotEqual(first.returncode, 0)
        self.assertIn("请先初始化兼容网关", first.stderr)
        self.assertFalse((legacy / ".local").exists())
        (legacy / ".local").mkdir()
        config = legacy / ".local/compat.env"
        config.write_bytes(self.compat.read_bytes())
        retry = subprocess.run(cmd, cwd=ROOT, env=env, text=True, capture_output=True, timeout=10)
        self.assertEqual(retry.returncode, 0, retry.stderr)
        self.assertEqual(retry.stdout.strip(), "42500")
        self.assertEqual(config.read_bytes(), self.compat.read_bytes())

    def test_live_route_uses_only_requested_fields(self):
        scripts = self.gateway / "scripts"
        scripts.mkdir()
        (scripts / "route_config.py").write_text(
            "import sys\nassert sys.argv[1:] == ['--prepare']\n"
            "print('{\"version\": 1, \"clientTtsTimeoutMs\": 45000}')\n"
        )
        with self.assertRaisesRegex(SystemExit, "openai-live.env"):
            load_compatibility(directory=self.gateway, include_live=True)
        (self.local / "openai-live.env").write_text(
            "export OPENAI_API_KEY='loopback-fixture' # no external use\nOTHER=ignored\n"
        )
        _, live, timeout = load_compatibility(directory=self.gateway, include_live=True)
        self.assertEqual(live, {"OPENAI_API_KEY": "loopback-fixture", "OPENAI_LIVE_HTTP_PROXY": ""})
        self.assertEqual(timeout, 45000)

    def test_bad_contract_does_not_enable_fallback(self):
        scripts = self.gateway / "scripts"
        scripts.mkdir()
        for data in ({"version": 2, "clientTtsTimeoutMs": 32000}, {"version": 1, "clientTtsTimeoutMs": 100},
                     {"version": 1, "clientTtsTimeoutMs": "32000"}, {"version": True, "clientTtsTimeoutMs": 32000}, None):
            with self.subTest(data=data):
                (scripts / "route_config.py").write_text("print(" + repr(json.dumps(data)) + ")\n")
                with self.assertRaisesRegex(SystemExit, "v1"):
                    load_compatibility(directory=self.gateway, include_live=False)

    def test_duplicate_or_malformed_values_are_rejected_without_echo(self):
        for value in ("NAME=first\nNAME=private-fixture", 'NAME="private-fixture', "NAME=private-fixture extra"):
            self.compat.write_text(value)
            with self.assertRaises(SystemExit) as raised:
                read_settings(self.compat, {"NAME"})
            self.assertNotIn("private-fixture", str(raised.exception))

    def test_missing_fields_and_missing_gateway(self):
        self.compat.write_text("TENCENT_ASR_APP_ID=12345\n")
        with self.assertRaisesRegex(SystemExit, "缺少必填值"):
            load_compatibility(directory=self.gateway, include_live=False)
        with self.assertRaisesRegex(SystemExit, "SPEECH_COMPAT_DIR"):
            load_compatibility(directory=self.gateway / "missing", include_live=False)


class Launchers(unittest.TestCase):
    def test_routes_match_in_both_layouts(self):
        self.assertEqual(set(ROUTES), {"9910", "9913", "9914"})
        for number, (mode, sip, _, _) in ROUTES.items():
            self.assertEqual(SPLIT_PORTS[number], sip)
            self.assertEqual(UNIFIED_ROUTES[number]["mode"], mode)
            self.assertEqual(UNIFIED_ROUTES[number]["profile"], "compat")
        self.assertEqual(UNIFIED_ROUTES["9913"]["rtp-timeout-seconds"], 75)
        self.assertNotIn("idle-keepalive", UNIFIED_ROUTES["9910"])

    def test_live_jar_selection_without_workspace_toolchain(self):
        with tempfile.TemporaryDirectory() as tmp:
            local = Path(tmp) / ".local"
            local.mkdir()
            live = local / "openai-live-client-gateway.jar"
            live.touch()
            for profile, override, expected in (
                    ("client", "", live),
                    ("responses", "", Path(tmp) / "target/mjsip-media-gateway-0.1.0-SNAPSHOT.jar"),
                    ("client", "my jar", "my jar")):
                result = subprocess.run(
                    ["bash", "-euc", 'root="$1"; source "$root/dial/paths.sh" live; printf "%s" "$jar"', "_", str(ROOT)],
                    env={"PATH": os.environ["PATH"], "MJSIP_GATEWAY_DIR": tmp,
                         "MJSIP_LIVE_PROFILE": profile, "MJSIP_GATEWAY_JAR": override},
                    check=True, capture_output=True, text=True,
                )
                self.assertEqual(result.stdout, str(expected))

    def test_compat_help_needs_no_gateway(self):
        with tempfile.TemporaryDirectory() as tmp:
            result = subprocess.run(
                ["bash", str(ROOT / "start-compat.command"), "--help"], cwd=tmp,
                env={"PATH": str(Path(sys.executable).parent) + os.pathsep + os.environ["PATH"],
                     "MJSIP_GATEWAY_DIR": tmp, "SPEECH_COMPAT_DIR": tmp},
                check=True, capture_output=True, text=True,
            )
            self.assertIn("--existing-compat", result.stdout)


if __name__ == "__main__":
    unittest.main()
