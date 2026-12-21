# MjSIP 语音拨测

[Agent 文档](docs/agent/README.md) · [项目约定](AGENTS.md) · [可直接使用的提示词](docs/agent/prompts.md)

在编程工具中打开项目根目录，使用 DeepSeek Flash 等模型时，先让助手读取 `AGENTS.md`。从单仓帮助和离线用例开始，按分机或播放故障追到实现。

在 Mac 上双击 [start.command](start.command)，看到终端打印网页地址后，打开 [拨测页](http://127.0.0.1:8080/mjsip-call-test/)。选中「回声测试」，点击「开始拨号」，允许麦克风。建议戴耳机说一句话，听回送的声音。终端内按 Ctrl+C 停止本次测试服务。

## 拨测目标

| 分机 | 拨测内容 |
| --- | --- |
| 9900 | 腾讯 ASR → 本机复述 → 阿里 TTS |
| 9901 | 本机 Agent 回送通话 PCM |
| 9902 | GPT-Live 托管委派与语音对话 |
| 9903 | GPT-Live Client → Luna → 阿里 TTS |
| 9904 | 腾讯口述识别或 DTMF → 模拟订单查询 → 阿里 TTS |
| 9905 | MOSS 实时同传与双语字幕 |
| 9910 | 经语音网关使用 OpenAI 转写和合成，中间保留本机复述 |
| 9913 | GPT-Live Client → Luna → 经语音网关使用 OpenAI 合成 |
| 9914 | 经语音网关识别口述或使用 DTMF → 模拟订单查询 → 经语音网关合成 |

浏览器以 SIP WebSocket 和 ICE/DTLS-SRTP 接入 FreeSWITCH。FreeSWITCH 将九个分机送到同一语音中控 SIP/UDP 端口 `127.0.0.1:5070`，例如发出 `INVITE sip:9910@127.0.0.1:5070`。语音中控从被叫号码选择每通电话的模式和供应商，共用 HTTP `127.0.0.1:8088` 和 RTP/RTCP 端口池 `40000–40199`。每通仍通过 SDP 分配自己的 RTP/RTCP 端口。三个 OpenAI 对照分机使用独立语音网关 `127.0.0.1:18120`。

页面上的包数、丢包和抖动来自浏览器与 FreeSWITCH 之间的媒体腿。回声 Agent 只处理 9901，在启动时所列目录的 `echo.log` 记录 Call-ID、编解码、实际 RTP 地址和有声帧数。音频仅在内存中转发。

## 9900 腾讯识别与阿里复述

拨测站就绪后选择 9900，拨号说一句话，再停顿让腾讯完成断句。语音中控把文本交给本机复述服务，再用阿里普通语音合成朗读回复。9900 与 9910 共用本机复述服务。运行目录的 `reply.log` 记录轮次、字符数和文字摘要值。

### 浏览器自动拨测

在[拨测页](http://127.0.0.1:8080/mjsip-call-test/#probe-heading)选择「测试案例」，预览每轮台词或测试音，再点「运行案例」。页面自动拨号、发送样本、显示上行进度和实际返听电平，完成后自动挂断。运行中可点「停止拨测」。首次使用 Chrome 时按提示授权麦克风，以便协商本地媒体地址。拨测上行使用测试音频。

| 分机 | 案例 | 页面核对 |
| --- | --- | --- |
| 9900 | 订单改约与插话 | 四轮有声回复和插话后的停声间隙 |
| 9900 | 编号、地址与备注复述 | 三轮各有有声回复，具体内容可在通话中核听 |
| 9901 | 三频回声基准 | 分别发送 440、730、1030 Hz，显示浏览器返听的近似主频 |
| 9901 | 短句、长清单与短句回声 | 三轮有声回声，可核听长句的连贯性 |
| 9902 | GPT-Live 托管委派与插话 | 四轮有声回复和插话后的停声观测 |
| 9903 | Client 单轮委派与播报 | 委派 ID、浏览器音轨边界、有声返听及播报完成事件 |
| 9903 | Client 附和与改约 | 先附和再改约，核对新委派、旧播报取消和新返听边界 |

当前测试样本和轮次定义在 `site/probe-cases.js`，语音文件在 `site/samples/`。真实返听中的字词与播报自然度以实际听感核对。

### 录制浏览器返听

拨号或「运行案例」前勾选「录制浏览器返听」。录音取自浏览器播放的远端音频流。9903、9913 使用打断和静音处理后的输出，并跟随页面播放音量。正常挂断或对端结束时，录音会自动保存到语音链路监控目录下的 `.local/browser-recordings/`。开关默认关闭。

页面下方可直接试听或下载默认目录的录音。点击「独立看板」在新窗口打开语音链路监控。「打开其他文件夹」用浏览器读取所选目录的音频，随后可点「读取默认文件夹」切回。其他文件夹只供浏览，新录音仍保存到默认目录。

本机录音保存和看板读取使用 9311 采集器。保存失败时，可在当前页面重试或下载录音。只有同 ID 存在链路打点时，录音条目才会显示「查看此通链路」。[采集器与目录说明](../voice-latency-monitor/README.md#浏览器返听录音)

### 9900 订单改约与插话台词

保持同一通 9900 电话，按以下顺序读虚构订单，句间留出识别停顿。

1. 「请核对订单编号 Q X 七零四二，周五下午三点半送到三号楼。」听回复里是否保留编号、星期和时间。
2. 「请确认这次订单里面有两台白色空气净化器三盒替换滤芯一套墙面安装支架以及两根三米长的电源延长线并把所有物品一次性送到三号楼一单元一零二室。」
3. 在第 2 句回播中说「请改到周六上午九点半，送到六号楼二单元一零二室。」观察旧回复何时停住，并核对听到的新时间和地址。
4. 听完后说「新的订单备注是到门口以后先打电话。」确认插话后仍可继续正常复述，再挂断。

## 安装和启动配置

- 当前站点已接入 8080 总导航。重装时运行 `python3 install-navigation.py`，需要能写入本机 Nginx 站点配置和导航页。
- 启动脚本复用工作区网关 JAR、Java 17、Homebrew FreeSWITCH 和 Node.js 22.5+。找不到 JAR 时，先到 `mjsip-media-gateway` 运行 `./scripts/mvnw -DskipTests package`。
- 先启动 [语音网关](https://github.com/lovezhl456-sys/speech-compat-gateway)，再运行 `./start.command` 启动语音中控、FreeSWITCH、复述服务与回声 Agent。本机运行四个媒体调度分片时使用 `MEDIA_SCHEDULER_SHARDS=4 ./start.command`，要求 JVM 至少可见 8 个 CPU。
- 用 `MJSIP_SIP_PORT=5080 ./start.command` 可调整全部分机的 SIP 目标。FreeSWITCH 会同步使用该端口。管理和浏览器探针共用 HTTP 8088。
- 直连分机读取语音中控的 `.local/streaming-cascade.env`、`.local/openai-live.env` 和 `.local/moss-realtime.env`，可用 `MJSIP_BUSINESS_ENV` 覆盖第一项。OpenAI 对照分机用语音网关的本地协议配置，9913 的 Live/Luna 使用语音网关项目内的 OpenAI 配置副本，沿用其中已配置的代理。
- 首次拨号需要 Chrome 的麦克风授权。如果页面显示接通但 ICE 未连接，先检查浏览器权限和运行目录的 `freeswitch.log`。默认媒体绑定回环地址，也可用 `BROWSER_RTP_IP` 显式指定这台 Mac 的 IPv4 地址，仅用于浏览器这一条 DTLS-SRTP 媒体腿。
- 站点和 SIP 信令使用本机回环地址。窄屏布局适用于在这台 Mac 上缩小浏览器窗口。

浏览器 SIP 库为附带许可证的 [SIP.js 0.21.1 官方构建](https://github.com/onsip/SIP.js/releases/tag/0.21.1)。

### 入口和依赖

原有八个 `.command` 启动入口保留。普通、Live、订单、同传和兼容分机从 [dial/paths.sh](dial/paths.sh) 确认 Java 和媒体 JAR。优先使用 `MJSIP_GATEWAY_JAR`，可通过 `MJSIP_GATEWAY_DIR` 指定网关目录。Live 会先找对应的专用 JAR。同级仓库提供的工具链脚本可选，缺少脚本时可用 `JAVA_HOME` 或 PATH。

- [线路表](dial/routes.py) 定义统一布局与分实例布局使用的分机、端口和模式。复述服务放在 [dial/echo.py](dial/echo.py)，启动脚本不再互相执行来寻找函数。
- [配置读取](dial/settings.py) 默认定位同级 `speech-compat-gateway`，可用 `SPEECH_COMPAT_DIR` 覆盖。拨测端调用其 `scripts/route_config.py --prepare` 取得版本和超时，按字段白名单从文件读取所需配置。旧网关须已生成 `.local/compat.env`。协议异常或字段缺失时终止启动。只选择 9910、9914 且复用已有服务时，无需给拨测客户端提供 9913 的模型配置。
- [自动探针](site/probe.js) 读取当前 [播放器](site/client-playout.js) 的 `timeoutMs`，默认仍为 35000 毫秒。收到网关的已发送事件后还要确认浏览器实际播放边界。

在仓库根目录运行以下离线检查。它们覆盖分机映射、缺少同级项目时的帮助、配置错误、JAR 选择、SDP 和返听事件，均不会拨号。

```sh
python3 -m unittest discover -s tests -v
node --test tests/voice-probe.test.cjs
./start-compat.command --help
```

### 跨版本启动检查

[持续集成](.github/workflows/verify.yml)先独立检查本仓，再选择固定版本的首版拨测端与新旧网关。每次更新网关引用时，先确认两仓都已通过本地验收，再将工作流中的网关提交号更新到对应版本。

在本仓根目录可以用以下命令复核。三个同级目录分别是工作流中 `gateway`、`legacy-client` 和 `legacy-gateway` 对应的源码，具体目录可替换。

```sh
python3 ../gateway/tests/check_dial_compat.py \
  --legacy-client ../legacy-client --client . --legacy-gateway ../legacy-gateway
```

测试在临时目录中组合两个拨测端、两个网关和首次或已有配置，分别检查统一路由和 9913 分机。首版网关尚未初始化时，新客户端应提示先启动网关，初始化后重试可成功。网关升级和回退应保留同一份兼容配置。测试只用合成数据与 Java 进程替身，不接入真实服务。

### 仅回声启动

运行 `MJSIP_ECHO_ONLY=1 ./start.command` 启用统一端口的 9901 回声，适用于没有云服务账号的本机。该模式只配置 9901，省去云服务配置文件与模拟复述进程。RustPBX 仍可用 `./start-rustpbx.command` 接入同一个中控。首次搭建双入口使用[架构站部署方案](http://127.0.0.1:8080/mjsip-architecture/deployment.html)。

### FreeSWITCH 和 RustPBX 双入口

- 页面上方的「拨测入口」选择新通话使用的交换机。同一分机可从两边拨打。旧链接默认选择 FreeSWITCH；链接可附带 `switch=fs` 或 `switch=rustpbx`。挂断后可以切换。
- 发布时 FreeSWITCH WebSocket 默认指向 15066。若本机改用独立监听，可执行 `python3 install-navigation.py --freeswitch-ws-port <端口>`。本机验收使用同版本的独立 15966，重装时用 `--freeswitch-ws-port 15966` 保留该入口。需要重新启动该独立实例时，使用[本机复现脚本](.local/dual-switch-20261121/start-standalone-freeswitch.sh)。
- RustPBX 使用 0.5.0。将可执行文件放到 `.local/rustpbx-0.5.0/rustpbx`，或用 `RUSTPBX_BIN` 指定路径，然后运行 `./start-rustpbx.command`。8080 的 WebSocket 代理路径为 `/mjsip-call-test/sip-rustpbx`，本机 RustPBX 使用 SIP/UDP 15860、HTTP/WS 15866。浏览器媒体使用实际网卡的 ICE 候选。
- 常用启动入口从同版 [RustPBX 0.5.0 源码包](https://crates.io/crates/rustpbx/0.5.0) 读取放在 `.local/rustpbx-0.5.0/` 下的 `templates`、`static` 和 `locales`。拨测页上方的「RustPBX 管理后台」会在新标签页打开本机后台。首次使用时，从登录页创建管理员。常用实例的配置、管理员和话单保存在 `.local/rustpbx/`。
- 脚本一并启动回环 UDP 15861 的 SDP 适配，向语音中控 5070 转发信令。它只去掉与 RTP+1 等价的 RTCP 显式声明，并保留电话侧 8 kHz DTMF。RTP 和 RTCP 直接在 RustPBX 与中控之间交换。
- 语音中控和语音网关由现有启动流程管理。RustPBX 的本机浏览器账号由拨测页自动注册。语音中控的回声 Agent 正常运行时，可用 [RustPBX 9901 回声](http://127.0.0.1:8080/mjsip-call-test/?switch=rustpbx&route=9901#call-heading) 开始验证。
- [查看两条架构链路](http://127.0.0.1:8080/mjsip-architecture/#browser) · [试验规范](specs/001-dual-switch-probe/spec.md) · [验收结果](specs/001-dual-switch-probe/results.md)。

## 9902 GPT-Live-1

网页选择 9902，或运行「9902 · GPT-Live 托管委派与插话」。自动拨测检测有声媒体和停声，改约内容以实际听到的回复为准。9902 和 9903 可以从 `.local/openai-live.env` 获取 `OPENAI_LIVE_HTTP_PROXY`。Live 分机启用 RTP 静音保活，连续 75 秒无入站 RTP 时挂断。

## 9903 GPT-Live Client 委派

选择「9903 · Client 附和与改约」并运行。清单播报期间，页面先发送「嗯」，再发送「等一下，改到星期日」。页面按委派 ID 核对本轮 Agent 的音轨标记。收到打断后，浏览器屏蔽旧音，等同一音轨上的新标记再恢复播放。实际改约与备注内容以浏览器返听为准。手动拨号也可用同样流程。选择「停止拨测」可结束整通电话。

[查看 9903 播放权和打断链路](http://127.0.0.1:8080/mjsip-architecture/#live-client)


## 9904 模拟订单号查询

打开 [9904 订单拨测](http://127.0.0.1:8080/mjsip-call-test/?route=9904#call-heading)，点「开始拨号」。听完播报后，可按键输入 `907042#` 或 `2026111907042#`。`#` 确认、`*` 清空。也可逐位说「九零七零四二」或完整十三位。命中后会播报配送状态与预计时间。长度有误或查无记录时，网关会提示重输，同一通电话可继续查询。

浏览器在 WebRTC 媒体腿发送 DTMF `telephone-event`，FreeSWITCH 将按键桥接到网关的电话 RTP。Media Core 解码 DTMF；口述由腾讯 ASR 转成文本。模拟订单由网关本地匹配。

## 9905 MOSS 电话同传

打开[同传拨测页](http://127.0.0.1:8080/mjsip-call-test/?case=moss-interpret-zh-en#call-heading)，在 9905 下选择「输入语言」和「译出语言」，点「开始拨号」。默认中文译英语，可用「交换」切换方向。两项选择在通话中锁定，挂断后可更换。拨测页还提供固定方向的中译英和英译中样本，点击「运行案例」可自动播放对应输入并检查译音和字幕。挂断后网关会回收该通字幕缓存。

## 9910／9913／9914 OpenAI 对照拨测

启动 `18120` [语音网关](https://github.com/lovezhl456-sys/speech-compat-gateway) 后，可在同一拨测页选择 9910、9913、9914，分别与 9900、9903、9904 对照。9913 播放探针保留 `live-probe-compat` 路径，9903 保留 `live-probe`，两者与 9905 字幕代理均查询语音中控 HTTP 8088。云端请求按各自账号用量计费。

旧的分实例布局保留为回退方式。恢复此前的 Nginx 拨测代理配置，再用 `MJSIP_DIAL_LAYOUT=split ./start.command` 启动 FreeSWITCH 和独立回声实例，按需运行相应的 `start-*.command`，兼容路由可用 `./start-compat.command all --existing-compat` 恢复。

## 许可证

本仓库自有代码、文档和测试素材采用 [Apache License 2.0](LICENSE)。随附的 SIP.js 0.21.1 保留其 [MIT 许可证](site/vendor/SIP.js-LICENSE.md)。
