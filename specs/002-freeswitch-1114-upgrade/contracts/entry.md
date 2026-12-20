# 入口合同

8080 上的 /mjsip-call-test/sip 只接选定 FreeSWITCH。/mjsip-call-test/sip-rustpbx 继续接 RustPBX。SIP INVITE 按被叫进入中控，并转发 9903／9913 的 X-Mjsip-Probe 以及 9905 的 X-Mjsip-Translation。两条入口支持已有查询参数和相同分机。
