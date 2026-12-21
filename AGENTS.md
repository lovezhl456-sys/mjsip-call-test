# MjSIP 拨测站使用与开发指南

本仓提供浏览器拨测、启动脚本、交换机适配和播放探针。语音中控 JAR 与 [speech-compat-gateway](https://github.com/lovezhl456-sys/speech-compat-gateway) 单独提供。让 DeepSeek Flash 等助手排障时，带上交换机、分机、统一或分实例布局、最后一个成功事件，省去整份通话日志。

## 先在单仓验证

在仓库根使用 Bash、Python 3.12 和 Node.js 24。保留帮助参数，去掉它会进入真实启动流程。

~~~sh
./start-compat.command --help
python3 -m unittest discover -s tests -v
node --test tests/voice-probe.test.cjs
~~~

第一条只打印帮助，列出 9910、9913、9914 和 `--existing-compat`。后两条核对配置、启动参数、SDP 与浏览器播放事件。无需麦克风、云密钥或真实电话。通过这些命令不能证明真实音频已播放。

## 任务入口

| 任务 | 从这里跟进 | 最容易误判的地方 |
| --- | --- | --- |
| 排查号码走错线路 | [页面](site/app.js) → [FreeSWITCH](freeswitch.xml) 或 [RustPBX](rustpbx-config.py) → [分机表](dial/routes.py) → [统一启动](unified-gateway.py) | `switch=fs` 或 `switch=rustpbx` 选择交换机，`route` 选择分机。统一布局与分实例布局的端口不同 |
| 修复启动失败 | [启动路径](dial/paths.sh) · [配置读取](dial/settings.py) · [兼容分机](compat-routes.py) | 区分缺媒体 JAR、旧网关未初始化、配置字段错误。保留原有 `.command` 入口并跑[启动测试](tests/test_launch.py) |
| 接通却听不到 | [探针](site/probe.js) → [播放器](site/client-playout.js) → [音频处理器](site/client-playout-worklet.js) | 网关已发送、浏览器实际播放和用户听见是三个证据层次。被替代的委派不能完成新一轮，见[播放测试](tests/voice-probe.test.cjs) |
| RustPBX 建呼或 DTMF 异常 | [SDP 适配](sip-sdp-compat.py) → [SDP 回归](tests/test_sdp_compat.py) | 只处理能确定的冗余声明，保留电话侧有效的 DTMF 映射。不要推测未知端口 |

## 使用与联调

1. 已获授权的隔离环境先按 [README](README.md) 选 9901 回声，再对照 9900／9910、9903／9913 或 9904／9914。浏览器上的包数只覆盖浏览器与交换机这一段。切换交换机前先挂断，比较时固定分机和输入。
2. 新版拨测端从网关获取版本和超时。首版网关缺本地配置时需先初始化，再重试。新协议字段错误应明确失败，不能退回旧路径。两仓改动按[固定版本矩阵](.github/workflows/verify.yml)核对新旧组合与回退。
3. 拨号、录音、自动案例、改写导航和重载交换机都有实际副作用。排查配置时勿输出鉴权文件、号码、录音或原始 SDP。未做实拨时明确标明。

> 示例任务　9913 先后收到两个委派。旧委派的播放标记晚到，页面应判成功吗？请找出决定结果的事件和回归用例，先不启动语音服务。
