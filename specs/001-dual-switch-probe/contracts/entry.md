# 拨测和架构入口合同

- `/mjsip-call-test/?switch=fs` 使用既有 `/mjsip-call-test/sip`。无参数或未知入口时同样使用 FreeSWITCH。
- `/mjsip-call-test/?switch=rustpbx` 使用本机 `/mjsip-call-test/sip-rustpbx`，注册成功才开始 INVITE。服务不可用时显示当前入口错误。
- 两个入口接受既有 `route`、`case` 和锚点。切换时保留其他参数。架构页的拨测链接带上选择。
- RustPBX 以并行本机 SIP 中继送到相同业务分机。日常实例使用语音中控 SIP 5070，负载工况使用隔离池。
- RustPBX 的 SIP 与 HTTP 在回环监听。回环 SIP 适配只将已等于 RTP+1 的 RTCP 声明改为隐式，并把多种 DTMF 时钟收敛为单一 8 kHz。适配时保留号码与自定义头。浏览器 DTLS-SRTP 使用本机实际网卡 ICE 候选，电话侧 RTP／RTCP 不经过适配进程。
