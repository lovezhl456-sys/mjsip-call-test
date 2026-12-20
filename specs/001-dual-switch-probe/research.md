# 实施依据

- 同 OS 对照。正式 tag 0.5.0 可用原生 Rust 工具链构建，Linux 容器的网络转发会引入额外变量。用两组隔离交换机配置，固定网关 JAR、采样和 Chrome。
- SIP 合同。RustPBX 的 0.5.0 源码支持 `ws_handler`、内存用户、静态号码正则和 SIP 中继目标。中继改写 host/port，保留 user。保留 X-Mjsip-Probe 与 X-Mjsip-Translation，实验中以语音中控接收或字幕会话核查。
- 编码控制。浏览器分别只提供 PCMU 或 Opus 及相应 telephone-event，语音中控腿保持 G.711。用双方 SDP/Chrome 统计核对结果。
- 历史试验复用。旧 9902 录音左声道提供相同自然音源，原 JAR 通过 SHA-256 核对，复用中控的本机 Live 回声和 SIP 负载探针。依时钟和共同事件关联包与音轨。
- 浏览器入口。用 `switch=fs|rustpbx`，现有/无效值使用 FreeSWITCH。独立 WebSocket 路由。架构页保留现有章节锚点。
