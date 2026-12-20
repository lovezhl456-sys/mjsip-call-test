import importlib.util
from pathlib import Path
import unittest


entry = Path(__file__).resolve().parents[1] / "sip-sdp-compat.py"
spec = importlib.util.spec_from_file_location("sip_sdp_compat", entry)
compat = importlib.util.module_from_spec(spec)
spec.loader.exec_module(compat)


def invite(body):
    return (
        b"INVITE sip:9902@127.0.0.1:15861 SIP/2.0\r\n"
        b"X-Mjsip-Probe: probe-test\r\nX-Mjsip-Translation: zh,en\r\n"
        b"Content-Type: application/sdp\r\nContent-Length: "
        + str(len(body)).encode()
        + b"\r\n\r\n"
        + body
    )


SDP = (
    b"v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\n"
    b"m=audio 38532 RTP/AVP 111 0 8 110 126\r\na=sendrecv\r\na=rtcp:38533\r\n"
    b"a=rtpmap:111 opus/48000/2\r\na=rtpmap:0 PCMU/8000\r\na=rtpmap:8 PCMA/8000\r\n"
    b"a=rtpmap:110 telephone-event/48000\r\na=fmtp:110 0-16\r\n"
    b"a=rtpmap:126 telephone-event/8000\r\na=fmtp:126 0-16\r\n"
)


class SdpCompatibilityTest(unittest.TestCase):
    def test_removes_only_redundant_rtcp_and_unusable_dtmf(self):
        for payloads in (b"111 0 8 110 126", b"0 111 8 126 110"):
            with self.subTest(payloads=payloads):
                body = SDP.replace(b"111 0 8 110 126", payloads)
                packet = compat.normalize_invite(invite(body))
                head, sdp = packet.split(b"\r\n\r\n", 1)
                self.assertIn(f"Content-Length: {len(sdp)}".encode(), head)
                self.assertIn(b"X-Mjsip-Probe: probe-test", head)
                self.assertIn(b"X-Mjsip-Translation: zh,en", head)
                self.assertIn(b"a=rtpmap:126 telephone-event/8000", sdp)
                self.assertNotIn(b"110", sdp)
                self.assertNotIn(b"a=rtcp:", sdp)
                self.assertIn(b"m=audio 38532 RTP/AVP " + b" ".join(
                    part for part in payloads.split() if part != b"110"
                ), sdp)
                self.assertEqual(compat.normalize_invite(packet), packet)

    def test_does_not_infer_uncertain_rtcp_or_rewrite_responses(self):
        packets = [
            invite(SDP.replace(b"a=rtcp:38533", b"a=rtcp:40001")),
            invite(SDP + b"a=rtcp-mux\r\n"),
            invite(SDP.replace(b"c=IN IP4 127.0.0.1", b"c=IN IP4 192.0.2.10")),
            invite(SDP).replace(b"INVITE sip:9902@127.0.0.1:15861", b"SIP/2.0 200 OK", 1),
        ]
        for packet in packets:
            with self.subTest(packet=packet):
                self.assertEqual(compat.normalize_invite(packet), packet)


if __name__ == "__main__":
    unittest.main()
