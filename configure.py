"""Render the dial-test FreeSWITCH configuration and check its local ports."""

import ipaddress
import os
from pathlib import Path
import secrets
import socket
import sys

SPLIT_PORTS = {"9901": 15070, "9902": 15071, "9903": 15072, "9904": 15074,
               "9905": 15073, "9910": 15080, "9913": 15083, "9914": 15084}


def unified_rtp_range():
    low = int(os.environ.get("MJSIP_UNIFIED_RTP_MIN", "40000"))
    high = int(os.environ.get("MJSIP_UNIFIED_RTP_MAX", "40199"))
    if not (1024 <= low < high <= 65535 and low % 2 == 0 and high % 2 == 1):
        raise SystemExit("语音中控 RTP 端口池须从偶数到奇数，且位于 1024–65535。")
    return range(low, high + 1)


def split_bridges(template, business):
    for route, port in {"9900": business, **SPLIT_PORTS}.items():
        template = template.replace(f"{route}@127.0.0.1:{{business_port}}", f"speech-gateway@127.0.0.1:{port}")
    return template


def check_ports(tcp_ports, udp_ports, host="127.0.0.1"):
    for kind, ports in ((socket.SOCK_STREAM, tcp_ports), (socket.SOCK_DGRAM, udp_ports)):
        for port in ports:
            with socket.socket(socket.AF_INET, kind) as sock:
                if kind == socket.SOCK_STREAM:
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                try:
                    sock.bind((host, port))
                    if kind == socket.SOCK_STREAM:
                        sock.listen(1)
                except OSError as error:
                    protocol = "TCP" if kind == socket.SOCK_STREAM else "UDP"
                    raise SystemExit(f"无法使用 {host}:{port}/{protocol}，{error}") from error


def main():
    run = Path(sys.argv[1])
    business = int(sys.argv[2])
    media = str(ipaddress.IPv4Address(sys.argv[3]))
    split = len(sys.argv) > 4 and sys.argv[4] == "split"
    http = int(sys.argv[5]) if len(sys.argv) > 5 else 8088
    gateway_http = 18088 if split else http
    switch_rtp = range(37200, 37280)
    if not 1 <= gateway_http <= 65535 or gateway_http in (15060, 15061, 15066):
        raise SystemExit("语音中控 HTTP 端口无效或与 FreeSWITCH 冲突。")
    rtp = range(41200, 41240) if split else unified_rtp_range()
    if (not 1 <= business <= 65535 or business in (15060, 15061, 15066) or business in switch_rtp
            or business in rtp or (split and business in SPLIT_PORTS.values())):
        raise SystemExit("MJSIP_SIP_PORT 无效或与 SIP、RTP 端口冲突。")
    if {15060, 15061, *switch_rtp}.intersection(rtp):
        raise SystemExit("语音中控 RTP 端口池与 FreeSWITCH 冲突。")
    gateway_udp = (15070 if split else business, *rtp)
    check_ports([15060, 15061, 15066, gateway_http], [15060, 15061, *switch_rtp, *gateway_udp])
    if media != "127.0.0.1":
        check_ports([], range(37200, 37280), media)
    with socket.socket() as event_socket:
        event_socket.bind(("127.0.0.1", 0))
        event = event_socket.getsockname()[1]
    password = secrets.token_hex(24)
    for path in ("conf", "log", "run", "db", "storage", "certs"):
        (run / path).mkdir()
    template = Path(__file__).with_name("freeswitch.xml").read_text()
    if split:
        template = split_bridges(template, business)
    (run / "conf/freeswitch.xml").write_text(template.format(
        business_port=business, event_port=event, password=password, media_ip=media,
    ))
    (run / "conf/freeswitch.xml").chmod(0o600)
    print(event, password)


if __name__ == "__main__":
    main()
