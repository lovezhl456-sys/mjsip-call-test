# FreeSWITCH 1.11.4 验收记录

测试于 2026-11-21 在同一台 macOS arm64 主机执行。候选期间 8080 的 FreeSWITCH 上游继续使用原 1.11.3 的 15966。另一条 RustPBX 入口继续使用 15866。先前绑定 15066 的进程与语音中控、回声 Agent 共享启动器，保留作为现有运行的一部分。

## 构建与影响

- 候选为官方 Homebrew 1.11.4 Tahoe arm64 bottle，SHA-256 `9288f91320436552d468af928717f050d87db91e54ef63d7cb520544ad82b571`，运行版本为 `1.11.4-release`。候选实际加载本地隔离的 libfreeswitch、Sofia SIP 1.13.19 以及该机已有 OpenSSL 4.0.1。Homebrew 当前 1.11.3 及其全局链接保留。[制品指纹](../../.local/freeswitch-1114-20261121/bottle-provenance.json) · [依赖指纹](../../.local/freeswitch-1114-20261121/dependency-provenance.json)
- 1.11.4 涉及 SRTP 底层 API、Sofia SIP、XML 拨号计划等行为。上游两个标签的 STUN、桥接相关文件未见直接对应旧故障的修复。旧抓包按 Chrome 选定端口和 STUN transaction ID 匹配，RTP 停发前最后成功应答延迟 **103.194／106.996 秒**。停发后 Chrome 仍发 STUN，内部排队位置待定位。[上游变更](https://github.com/signalwire/freeswitch/releases/tag/v1.11.4) · [STUN 处理源码](https://github.com/signalwire/freeswitch/blob/v1.11.4/src/switch_rtp.c#L6599-L6613) · [旧抓包复算](../../.local/freeswitch-1114-20261121/stun-113.jsonl)
- 比较时沿用固定旧版 JAR SHA-256 `9ff68472783a5daa56964570aae3ff8b8f90aae5a93e7255ea70258035bb510c`、自然音源 SHA-256 `fa11a7af922e9831c3734bd5ef99a7d8c058adab8369307aa33c831c99de4336`、同版本 Chrome 157 及原双编码配置。99 个背景长呼及短呼绕过交换机，独立中控、夹具和 Web 代理使用 15670／18288／18289。

## 候选冒烟

候选独立启动了 15666 负载实例与 15566 实拨实例。两者的 ESL `status`、`sofia status` 和 `show channels count` 均响应。浏览器与电话 SIP profile 均处于 RUNNING。候选在独立测试网页 18290 的 9901 取得实际有声返听，5 个 200 ms 测试短音均匹配，各持续约 215 ms，起音约 200–305 ms。挂断后活动会话回到 0，媒体名额 100→100。负载环境预检确认 PCMU→PCMU 与 Opus→PCMU 两组实际协商。[候选 ESL](../../.local/freeswitch-1114-20261121/run-bench/esl-check.txt) · [9901 音轨分析](../../.local/freeswitch-1114-20261121/smoke/fs-pcmu/media-analysis.json)

## 9902 同机故障复测

两种编码各完成一个 300 秒的有效窗口。每组前后均 100 个活动会话，其中 1 路浏览器经候选 FreeSWITCH，99 路直达隔离中控。每组 6,000/6,000 次短呼成功，媒体名额最终恢复至 130。浏览器录音的安静区间以输入 RMS 仍有声、持续至少 125 ms 为判据，旧音通过同一 220 ms 波形窗口相关匹配。表中旧音代表所匹配样本的最大值。

| 1.11.4 工况 | 浏览器→交换机 | 交换机→中控 | 中控→交换机 | 交换机→浏览器 | 最长实际静音 | 已匹配最旧音频 | STUN 最长应答 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| PCMU→PCMU | 29.1 ms | 497.7 ms | 300.1 ms | 496.9 ms | 390 ms | 2.261 s，相关度 0.935 | 0.751 s |
| Opus→PCMU | 29.2 ms | 2,355.3 ms | 2,318.7 ms | 2,358.1 ms | 2,300 ms | 14.008 s，相关度 0.779。另有 13.303 s，相关度 0.897 | 32.617 s |

原 1.11.3 的浏览器上行在第 165／139 秒附近停发，直到窗口结束。1.11.4 的两组 Chrome 上行均持续至结束前 10 ms 内。旧版实际静音分别为 1,110／965 ms。1.11.4 的 PCMU 静音缩短到 390 ms，Opus 转码静音反而延长到 2,300 ms。Opus 组仅收到 107/119 个绑定应答，首次超过 1 秒的应答在第 9 秒前出现，最长 32.617 秒的应答在窗口结束后约 0.26 秒才收到。媒体停顿与旧音积压仍能复现，尤其在转码路径。发布门槛未通过。[新版本 STUN 时序](../../.local/freeswitch-1114-20261121/stun-114.jsonl) · [PCMU 报告](../../.local/freeswitch-1114-20261121/load/fs-pcmu/media-analysis.json) · [Opus 报告](../../.local/freeswitch-1114-20261121/load/fs-opus/media-analysis.json) · [原始抓包](../../.local/freeswitch-1114-20261121/media-1114.pcap)

## 实际分机回归

候选 FreeSWITCH 用独立浏览器入口 18290 和 SIP/WebSocket 15566。真实业务使用原来运行的中控与网关。每通挂断后可用媒体名额恢复到 100。

| 分机 | 候选首轮与补测结果 |
| --- | --- |
| 9900 | 首轮通过。最终转写完整，包含 QX 7042、周五下午三点半、三号楼。中控 ASR 最终 472.4 ms，最终转写至 TTS 首块 377.6 ms，发言结束至首个含声 RTP 1,086.7 ms。浏览器实际首声 1,780 ms。 |
| 9901 | 通过。五个短音完整匹配，返回后释放名额。 |
| 9902 | 未通过。接通，真实 Live 服务完成一次委派。浏览器录到短片段，自动案例未检出持续回复，在第一轮结束。现有 RustPBX 同案例四轮均收到有声回复并完成插话。 |
| 9903 | 通过。浏览器收到旧委派打断事件，88 ms 后启用静音，随后匹配新委派和有声接续。 |
| 9904、9914 | 通过。浏览器键盘输入 6 位加井号，中控两次均记录 DTMF 命中，实际播放器录到后续语音。 |
| 9905 | 通过。中控侧 SIP 抓包确认 zh,en 语言头。中文原文、Friday at three p.m. 和订单号 7042 对应的英文终稿及译音均收到。 |
| 9910 | 首轮 18 秒采样内没有最终转写、首块 PCM、含声 RTP 或可听音。补跑完整转写，浏览器 5,040 ms 出声。原 RustPBX 入口随后同语料也完整转写，浏览器 2,990 ms 出声。两通云端各只采一轮可比回复。 |
| 9913 | 未通过。首轮中控已完成 Luna 委派，在 TTS 阶段记录 tts_ExecutionException，案例提前结束。原 RustPBX 同案例通过。记录到异常阶段，异常触发原因仍待定位。 |

[分机案例及录音](../../.local/freeswitch-1114-20261121/page-cases/) · [DTMF 业务日志](../../.local/freeswitch-1114-20261121/order-matched.log) · [9905 语言头](../../.local/freeswitch-1114-20261121/translation-sip-headers.txt) · [首轮云端指标](../../.local/freeswitch-1114-20261121/business-wave-analysis.txt) · [9910 补跑与对照](../../.local/freeswitch-1114-20261121/business-control-wave.txt)

## 替换决定与清理

两个编码窗口仍测到实际静音和秒级旧音，实拨也有未通过项。本次保留 8080 原 FreeSWITCH 1.11.3（15966），Nginx 上游配置字节一致。RustPBX 入口仍为 15866。未改动标准启动器管理的旧 15066 及共享语音中控。

停止本次 1.11.4 候选、隔离中控、测试网页和抓包。清理本轮 4 份下载包及测试未使用的候选内置音库，共 957,647,902 字节（0.89 GiB）。保留候选可执行、必要库、包校验和、业务录音、原始抓包、置换前代理快照和可重用测试脚本。抓包 144,505 个包，内核丢弃 0。[清理清单](../../.local/freeswitch-1114-20261121/cleanup.json) · [抓包统计](../../.local/freeswitch-1114-20261121/tcpdump-1114.log)

清理后从原 8080 实拨 9901。FreeSWITCH 1.11.3 可接通、返听并回收名额，首轮录音内匹配四个短音。延长采集后五个均匹配，起音延迟约 1.32–3.81 秒。RustPBX 五个均匹配，起音约 170 ms。8088 与 18120 健康，活动会话归零，可用媒体名额 100。隔离候选的五个 TCP 监听均已关闭。[在线复验](../../.local/freeswitch-1114-20261121/post-check-8080/) · [旧版补录](../../.local/freeswitch-1114-20261121/post-check-8080-extended/)
