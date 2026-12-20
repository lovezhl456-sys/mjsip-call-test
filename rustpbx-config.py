"""Write the loopback RustPBX configuration used by the dial-test browser."""

import argparse
import json
import secrets
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--http", type=int, default=15866)
    parser.add_argument("--sip", type=int, default=15860)
    parser.add_argument("--sip-compat", type=int, default=15861)
    parser.add_argument("--gateway", type=int, default=5070)
    parser.add_argument("--rtp", type=int, default=38700, help="Start of the 100-port RTP pool")
    parser.add_argument("--webrtc", type=int, default=38800, help="Start of the 100-port WebRTC pool")
    parser.add_argument("--console", action="store_true", help="Enable the loopback web console")
    args = parser.parse_args()
    ports = [args.http, args.sip, args.sip_compat, args.gateway, *range(args.rtp, args.rtp + 100),
             *range(args.webrtc, args.webrtc + 100)]
    if min(ports) < 1024 or max(ports) > 65535 or len(set(ports)) != len(ports):
        parser.error("本机端口需在 1024–65535 且不重叠")
    directory = args.directory.resolve()
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    database = json.dumps(f"sqlite://{directory / 'rustpbx.sqlite3'}")
    config = directory / "rustpbx.toml"
    console = ""
    if args.console:
        console = f'''
[console]
base_path = "/console"
session_secret = "{secrets.token_hex(32)}"
'''
    # 0.5.0 gathers WebRTC candidates on the host interfaces. Do not relabel
    # those sockets as 127.0.0.1 via external_ip.
    config.write_text(f'''http_addr = "127.0.0.1:{args.http}"
database_url = {database}
rtp_start_port = {args.rtp}
rtp_end_port = {args.rtp + 99}
webrtc_port_start = {args.webrtc}
webrtc_port_end = {args.webrtc + 99}

[proxy]
addr = "127.0.0.1"
udp_port = {args.sip}
ws_handler = "/ws"
realms = ["127.0.0.1"]
modules = ["auth", "registrar", "call"]
media_proxy = "all"
audio_codecs = ["pcmu", "opus", "pcma"]

[[proxy.user_backends]]
type = "memory"
# Public test login for this loopback-only SIP endpoint.
users = [{{username = "browser", password = "mjsip-local-test", is_support_webrtc = true}}]

[proxy.trunks.gateway]
dest = "sip:127.0.0.1:{args.sip_compat}"
transport = "udp"
header_passthrough = {{mode = "whitelist", whitelist = ["X-Mjsip-Probe", "X-Mjsip-Translation"]}}

[[proxy.routes]]
name = "local-dial-test"
direction = "any"
action = "forward"
dest = "gateway"
match = {{"to.user" = "^(990[0-5]|991[034])$"}}

[recording]
enabled = false
{console}''', encoding="utf-8")
    config.chmod(0o600)
    (directory / "sip-compat.json").write_text(json.dumps({
        "listen": args.sip_compat,
        "rustpbx": args.sip,
        "gateway": args.gateway,
    }), encoding="utf-8")
    print(config)


if __name__ == "__main__":
    main()
