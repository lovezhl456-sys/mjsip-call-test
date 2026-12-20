"""Adapt the local RustPBX RTP offer for the existing MjSIP SIP ingress."""

import json
from pathlib import Path
import re
import socket
import sys


LOOPBACK = "127.0.0.1"
OFFER = re.compile(rb"(?im)^(?:content-type|c):[ \t]*application/sdp(?:[; \t]|\r?$)")
CONTENT_LENGTH = re.compile(rb"(?im)^((?:content-length|l):[ \t]*)\d+(?=\r?$)")
DTMF = re.compile(rb"a=rtpmap:(\d+) telephone-event/(\d+)(?:/1)?", re.I)
PAYLOAD_ATTRIBUTE = re.compile(rb"a=(?:rtpmap|fmtp|rtcp-fb):(\d+)(?: |$)", re.I)


def normalize_invite(packet):
    """Remove redundant RTP+1 signaling and offer one 8 kHz telephone-event."""
    headers, separator, body = packet.partition(b"\r\n\r\n")
    if not headers.startswith(b"INVITE ") or not separator or not OFFER.search(headers):
        return packet

    lines = body.split(b"\r\n")
    media = [index for index, line in enumerate(lines) if line.startswith(b"m=")]
    if len(media) != 1:
        return packet
    audio = media[0]
    fields = lines[audio].split()
    if len(fields) < 4 or fields[0] != b"m=audio" or fields[2] != b"RTP/AVP":
        return packet
    if not fields[1].isdigit():
        return packet
    connections = [line for line in lines if line.startswith(b"c=")]
    if not connections or any(line != b"c=IN IP4 127.0.0.1" for line in connections):
        return packet
    implicit_rtcp = int(fields[1]) + 1

    removed = set()
    skip = set()
    kept_dtmf = False
    for index, line in enumerate(lines[audio + 1:], start=audio + 1):
        if line.startswith(b"a=rtcp-mux"):
            return packet
        if line.startswith(b"a=rtcp:"):
            if line[7:] not in {
                str(implicit_rtcp).encode(),
                f"{implicit_rtcp} IN IP4 {LOOPBACK}".encode(),
            }:
                return packet
            skip.add(index)
        event = DTMF.fullmatch(line)
        if event and event[1] in fields[3:]:
            if event[2] == b"8000" and 96 <= int(event[1]) <= 127 and not kept_dtmf:
                kept_dtmf = True
            else:
                removed.add(event[1])

    if not skip and not removed:
        return packet
    lines[audio] = b" ".join(fields[:3] + [payload for payload in fields[3:] if payload not in removed])
    kept = []
    for index, line in enumerate(lines):
        attribute = PAYLOAD_ATTRIBUTE.match(line) if index > audio else None
        if index not in skip and (attribute is None or attribute[1] not in removed):
            kept.append(line)
    normalized = b"\r\n".join(kept)
    headers, count = CONTENT_LENGTH.subn(lambda match: match[1] + str(len(normalized)).encode(), headers)
    return headers + separator + normalized if count == 1 else packet


def main():
    ports = json.loads(Path(sys.argv[1]).read_text())
    rustpbx = (LOOPBACK, ports["rustpbx"])
    gateway = (LOOPBACK, ports["gateway"])
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as relay:
        relay.bind((LOOPBACK, ports["listen"]))
        Path(sys.argv[2]).touch()
        while True:
            packet, source = relay.recvfrom(65535)
            if source == rustpbx:
                relay.sendto(normalize_invite(packet), gateway)
            elif source == gateway:
                relay.sendto(packet, rustpbx)


if __name__ == "__main__":
    main()
