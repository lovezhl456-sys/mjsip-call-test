# MjSIP 拨测站 · 源码地图

一次呼叫中 `switch` 决定交换机，`route` 或预设案例决定目标分机。先区分统一中控与分实例布局，再看当前分机取到的配置。`MJSIP_GATEWAY_JAR` 指向媒体 JAR，`SPEECH_COMPAT_DIR` 指向语音网关配置目录，二者不能互换。

自动案例从 [probe-cases.js](../../site/probe-cases.js) 开始。排查 9913 无声时先核对委派标识和当前播放标记，再看音频数据。网关的完成事件无法单独说明浏览器已播放。

## 从问题定位文件

| 任务 | 从这里跟进 | 最容易误判的地方 |
| --- | --- | --- |
| 排查号码走错线路 | [页面](../../site/app.js) → [FreeSWITCH](../../freeswitch.xml) 或 [RustPBX](../../rustpbx-config.py) → [分机表](../../dial/routes.py) → [统一启动](../../unified-gateway.py) | `switch=fs` 或 `switch=rustpbx` 选择交换机，`route` 选择分机。统一布局与分实例布局的端口不同 |
| 修复启动失败 | [启动路径](../../dial/paths.sh) · [配置读取](../../dial/settings.py) · [兼容分机](../../compat-routes.py) | 区分缺媒体 JAR、旧网关未初始化、配置字段错误。保留原有 `.command` 入口并跑[启动测试](../../tests/test_launch.py) |
| 接通却听不到 | [探针](../../site/probe.js) → [播放器](../../site/client-playout.js) → [音频处理器](../../site/client-playout-worklet.js) | 网关已发送、浏览器实际播放和用户听见是三个证据层次。被替代的委派不能完成新一轮，见[播放测试](../../tests/voice-probe.test.cjs) |
| RustPBX 建呼或 DTMF 异常 | [SDP 适配](../../sip-sdp-compat.py) → [SDP 回归](../../tests/test_sdp_compat.py) | 只处理能确定的冗余声明，保留电话侧有效的 DTMF 映射。不要推测未知端口 |

保留现有启动脚本、分机号和 URL 参数。实际拨号、麦克风、录音、网络重载和云端请求仅限明确获准的环境。避免输出号码、原始 SDP 或凭据。

[上手示例](usage.md) · [开发与验证](development.md)

[文档目录](README.md) · [项目约定](../../AGENTS.md) · [项目首页](../../README.md)
