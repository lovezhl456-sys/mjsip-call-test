"""分机、协议及本地端口检查，供拨测和隔离联调共用。"""

import socket

ROUTES = {
    "9910": ("streaming-cascade", 15080, 18110, 41700),
    "9913": ("openai-live-client", 15083, 18113, 41800),
    "9914": ("order-lookup", 15084, 18114, 41900),
}

SPLIT_PORTS = {
    "9901": 15070, "9902": 15071, "9903": 15072, "9904": 15074, "9905": 15073,
    **{number: sip for number, (_, sip, _, _) in ROUTES.items()},
}

UNIFIED_ROUTES = {
    "9900": {"mode": "streaming-cascade"},
    "9901": {"mode": "external", "sample-rate": 8000},
    "9902": {"mode": "openai-live", "idle-keepalive": True, "rtp-timeout-seconds": 75},
    "9903": {"mode": "openai-live-client", "idle-keepalive": True, "rtp-timeout-seconds": 75},
    "9904": {"mode": "order-lookup", "idle-keepalive": True},
    "9905": {"mode": "moss-interpret", "idle-keepalive": True},
    "9910": {"mode": ROUTES["9910"][0], "profile": "compat"},
    "9913": {"mode": ROUTES["9913"][0], "profile": "compat", "idle-keepalive": True, "rtp-timeout-seconds": 75},
    "9914": {"mode": ROUTES["9914"][0], "profile": "compat", "idle-keepalive": True},
}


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
