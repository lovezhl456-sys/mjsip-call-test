# FreeSWITCH 与 RustPBX 双入口验收

执行日期 2026-11-21。四组交换路径使用同一台 macOS arm64 主机、Chrome 157 和同一个隔离语音中控。两套交换机为原生进程。全程将在线入口与负载端口分开。

## 版本和设备

- RustPBX 正式 tag 0.5.0，提交 `eca0d3efe4d4c1e34299393886326c53087eb11f`。arm64 release 可执行文件 SHA-256 为 `4b18e450068dd712f6557145a11b51495ee51f899ee1a72f67e927665a502667`。构建使用发布 crate 的依赖锁起点以保留兼容的 rsipstack 0.6.7 和 rustrtc 0.3.132。源代码未改。[构建指纹](../../.local/dual-switch-20261121/build-fingerprints.txt)
- 两个对照原生交换机分别为 FreeSWITCH 1.11.3 和 RustPBX 0.5.0。隔离语音中控 JAR SHA-256 为 `9ff68472783a5daa56964570aae3ff8b8f90aae5a93e7255ea70258035bb510c`，与此前 9902 故障定位一致。自然音源为同次使用的 9902 WAV 左轨，按原方法转单声道 Opus 96 kbps。JVM 可见 8 CPU，4 个 SIP、4 个媒体分片，130 个 RTP/RTCP 名额，模型是本机 WebSocket 回声。
- 站点通过 Nginx 8080 提供两个入口。原 FreeSWITCH 15066 在本次工作中出现 SIP INVITE 与 ESL 查询超时。保留原进程，页面的 FreeSWITCH 入口用同版本独立 15966，继续转到既有 5070。RustPBX 页面使用 15866、SIP 15860 和 SDP 适配 15861，电话媒体直通 5070 分配的 RTP/RTCP。18120 兼容服务保持运行。

## 9901 真实浏览器

RustPBX 的 Digest REGISTER（401 后 200）、INVITE 200、BYE 200 和最终注销均成功。浏览器实际播放器录下 5 个不同频率的 200 ms 短音。用 5 ms 步长的频率检测，五段返听起点均约 185 ms，测得持续约 210 ms，与检测窗下的源轨 215 ms 相近。中控活动会话归零，媒体名额 100→100。FreeSWITCH 独立 15966 也通过 8080 拨到 9901、有声并归还全部名额。[RustPBX 音轨和 SIP](../../.local/dual-switch-20261121/smoke/rustpbx-pcmu/) · [FreeSWITCH 对照拨号](../../.local/dual-switch-20261121/smoke/fs-pcmu/)

直接连接时先测到 SIP 488。B 腿原始抓包显示 RustPBX 送出显式 RTP+1 RTCP 和同时含 8 kHz、48 kHz 的 telephone-event。中控的当前合同接受隐式 RTCP 和单一 8 kHz DTMF。现用适配只改变这几处的 SDP 和 Content-Length，保留原两个制品。初试若把 WebRTC 候选一律改写为回环地址，Chrome 的 STUN 没有收到回复。最终保留真实本机网卡的 ICE 候选，SIP、HTTP、电话腿留在回环。[直连证据](../../.local/dual-switch-20261121/rustpbx-b-leg-interop.pcap)

## 9902 带载方法

浏览器持续走所选交换机，99 路持续有声与每秒 20 次短呼走同一隔离中控的直接 SIP 入口。每个有效窗口 300 秒。Chrome 分别限制 PCMU 或 Opus，B 腿均由中控确认 PCMU。FreeSWITCH 隔离配置只给出向 9902 绑 PCMU。RustPBX 只适配出向信令。对两组分别按四方向 RTP、实际播放器右轨、对齐的自然音源左轨和短呼结果取证。

统计区间采用负载驱动的 300 秒单调时钟窗口映射到本机抓包时钟。返听静音用与历史故障相同的 125 ms 最短区间，过滤输入也安静的片段。旧音年龄用 220 ms 匹配窗，最多向前搜索 20 秒，相关度阈值 0.77。没有匹配的片段不计入年龄统计。复跑脚本、协商详情、原始包、浏览器音轨、时序和短呼计数保存在 [运行证据目录](../../.local/dual-switch-20261121/)。

四组有效窗口如下。每段均从 100 通开始，在 100 通结束，6,000 次短呼全成功，最终名额恢复 130。抓包保存 189,569 个包，内核丢弃 0。最大无包时间包含窗口首尾。尾部停发没有下一包可用于普通相邻间隔统计，因此单列解释。

| 工况 | 浏览器→交换机 | 交换机→中控 | 中控→交换机 | 交换机→浏览器 | 最长返听静音 | 可匹配旧音最大年龄 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| FreeSWITCH，PCMU→PCMU | 135.474 s | 333.6 ms | 568.0 ms | 334.0 ms | 1,110 ms | 18.260 s，3 段匹配。扩查确认 61.684 s |
| RustPBX，PCMU→PCMU | 29.1 ms | 34.1 ms | 60.3 ms | 71.8 ms | 无符合判据区间 | 360.8 ms，231 段匹配 |
| FreeSWITCH，Opus→PCMU | 160.956 s | 332.0 ms | 544.4 ms | 297.6 ms | 965 ms | 20 秒窗未可靠匹配。扩查确认 22.447 s |
| RustPBX，Opus→PCMU | 29.1 ms | 30.6 ms | 66.1 ms | 45.6 ms | 无符合判据区间 | 254.5 ms，65 段匹配 |

- 两组 FreeSWITCH 浏览器上行先后停止，直至窗口结束。只看停止前相邻 RTP 包，最大间隔均约 29.1 ms。Chrome 的有选定候选对统计与实际上行同时消失。交换机其余方向仍在发送，但每方向观察到的包数明显少于持续 20 ms cadence 的约 15,000 包。RustPBX 的四方向分别观测到 14,994–15,000 包。
- FreeSWITCH 的转码首轮也完成 6,000 次短呼，但在 12:45:48 有三条绕过交换机的本机 Live 连接因 `live_connection_failed IOException` 提前结束。这轮未满足持续 100 通条件，单独保留。原条件补跑有效，表用补跑值。[首轮失败原因和原始数据](../../.local/dual-switch-20261121/load/fs-opus-first/)
- FreeSWITCH 的两份录音另将向前搜索延长到 65 秒。仅将有相邻波形窗印证同一延迟的结果纳入扩查，PCMU 约 61.684 秒的相邻窗相关度 0.881 和 0.849，Opus→PCMU 约 22.447 秒的相邻窗相关度 0.816 和 0.811。两者都确认听到数十秒前的音频。最大年龄仅代表已匹配到的片段，停止发送后的源声排除在匹配之外。实际返听静音低于 125 ms 的短区间不计入最长静音列。[PCMU 扩查](../../.local/dual-switch-20261121/load/fs-pcmu/extended-age.json) · [转码扩查](../../.local/dual-switch-20261121/load/fs-opus/extended-age.json)
- 用户的业务门槛已达到。RustPBX 的两种媒体路径均保持浏览器 A 腿双向媒体，最长可观测无包区间明显短于对应 FreeSWITCH，本机单轮证据尚不能推定长期生产可靠性。未做可比的 CPU 同窗采样。

## 交换层改善后的业务验收

以下三个阶段依次从 8080 的 RustPBX 入口拨打，使用现有语音中控与网关。录音取自浏览器真正用于输出的 `<audio>`。每通挂断后活动会话归零，媒体名额均恢复 100。

| 分机 | 实测证据 |
| --- | --- |
| 9904、9914 | 用页面键盘输入 `907042#`。按会话 ID 关联的中控日志均为 `method=dtmf digits=6 outcome=FOUND`，两通实际播放器均录到后续播报。[日志](../../.local/dual-switch-20261121/order-matched.log) · [两路实际音轨](../../.local/dual-switch-20261121/order/) |
| 9903、9913 | 长清单播报中均先发「嗯」并继续原委派，再明确插话改约。两次都出现不同的新委派 ID、旧 ID 的打断事件，以及新 ID 的浏览器音轨标记与有声接续。中控打断事件到浏览器启用工作线程静音分别为 113 ms、39 ms。静音至收到切换标记分别为 1,250 ms、1,067 ms。完整案例均通过，另保留实际播放轨供复核。[9903](../../.local/dual-switch-20261121/page-cases/rustpbx-client-interrupt/) · [9913](../../.local/dual-switch-20261121/page-cases/rustpbx-openai-client-interrupt/) |
| 9905 | 语音中控收到的 9905 INVITE 带 `X-Mjsip-Translation: zh,en`。浏览器出现中文原文和包含 Friday at 3 PM、7042 的两段英文最终字幕，并录到实际译音。[B 腿 SIP 头](../../.local/dual-switch-20261121/translation-sip-headers.txt) · [字幕和浏览器录音](../../.local/dual-switch-20261121/page-cases/rustpbx-moss-interpret-zh-en/) |

### 9900／9910 真实云端

同一 Chrome 以 PCMU 拨两条入口，播放同一个 `site/samples/order-1.wav` 测试订单。本次 9900 使用直连腾讯 ASR、阿里 TTS，9910 通过独立语音网关的 OpenAI 兼容链路。转写为 ASR 最终事件。中控读取 ASR 所判的发言结束→最终转写、最终转写→TTS 首块 PCM、发言结束→首个含声下行 RTP。末列来自浏览器双声道录音，使用本地送出的波形结束位置和实际播放器首段连续至少 40 ms，RMS ≥240 的声音。两个观测点各自的发言结束时间存在差异。浏览器首个入站 RTP 的 250 ms 采样区间也在音频分析 JSON 中。

| 分机与入口 | 最终转写 | ASR 最终 | TTS 首块 PCM | 首个含声下行 RTP | 浏览器首个可听音频 |
| --- | --- | ---: | ---: | ---: | ---: |
| 9900 · RustPBX | 完整，含 QX 7042、周五下午三点半、三号楼 | 270.8 ms | 369.9 ms | 864.3 ms | 1,515 ms |
| 9910 · RustPBX | 完整，含 QX 七零四二、周五下午三点半、三号楼 | 1,810.3 ms | 2,659.7 ms | 4,497.6 ms | 4,645 ms |
| 9900 · FreeSWITCH | 两轮各 8／7 条碎片，未形成完整句 | 补跑首事件 254.0 ms | 补跑首事件 322.5 ms | 补跑首事件 728.2 ms | 首轮 1,075 ms。补跑在源声结束前 955 ms 已播过碎片回复 |
| 9910 · FreeSWITCH | 两轮都只识别到送货后半句 | 2,179.4／2,146.2 ms | 未观测到 | 未观测到 | 两轮均无可听返听 |

FreeSWITCH 9900 补跑每 120 ms 采一次指标。三列取各自首次只新增一个计数的区间，不能作为完整句时延。9900 首轮与补跑都保留了原始音轨和全部最终事件。FreeSWITCH 9910 每轮从播放输入开始继续采集 18 秒，PCM 和含声下行 RTP 的计数均未增加。两次 SIP 与 WebRTC 都接通，Chrome 有上行包，截断与未出声的具体原因仍需逐段取证。每通挂断后可用媒体名额恢复为 100。云端样本只代表测试的一句语料。[首次四组原始证据](../../.local/dual-switch-20261121/cloud/) · [FreeSWITCH 补跑](../../.local/dual-switch-20261121/cloud-stage-samples/)

最初的采样脚本用收到下行 RTP 作为送样条件。ASR 静候上行内容时，下行尚未开始，因而没有送样。保留预试记录。正式记录改为确认上行连接和浏览器播放器可采集后立即送样。[预试日志](../../.local/dual-switch-20261121/business-cloud-before-input-check.log)

## 页面、切换与故障反馈

- [8080 总导航](http://127.0.0.1:8080/) 可打开架构与拨测页。Playwright 使用 1440×960 桌面浅色和 390×844 窄屏深色验证总览和浏览器链路 SVG、缩放、两个入口往返、锚点及分机号保持。两种视口均无页面横向溢出和脚本异常。[页面验收数据](../../.local/dual-switch-20261121/ui-verification.json)
- 实拨时入口选择锁定，挂断释放后可继续切换。额外模拟 RustPBX WebSocket 断开，页面明确提示该入口不可连接，保留 RustPBX 选中状态，没有向 FreeSWITCH 发起连接；用户可手动切换，`case=echo-tone` 和深色均保持。
- 浏览器委派探针 6 项及 SDP 适配 2 项单元测试通过。RustPBX 启动脚本通过 `bash -n`。两套在线入口继续服务 8080，批量负载进程已结束。
