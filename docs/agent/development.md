# MjSIP 拨测站 · 开发与验证

## 单仓检查

使用 Python 3.12、Node.js 24 和 Bash，在项目根运行。测试用临时配置、进程替身和合成播放事件，无须接入麦克风或真实语音线路。

~~~sh
python3 -m unittest discover -s tests -v
node --test tests/voice-probe.test.cjs
~~~

Python 组覆盖启动器、线路表、配置拒绝和 SDP。Node 组覆盖委派替换、失败和实际播放标记。不得通过过滤掉失败用例掩盖问题。

## 示例改动 · 处理迟到的播放事件

从[播放用例](../../tests/voice-probe.test.cjs)读出判据，沿[自动探针](../../site/probe.js)追踪当前委派。保留至少三种情况。单次必须等到浏览器标记。第二次委派覆盖第一次后，旧标记不能结束新一轮。最新委派失败必须按失败处理。验证时加查单轮播放时限是否仍由当前播放器控制。

## 涉及客户端与网关的改动

先在 [test_launch.py](../../tests/test_launch.py)核对配置，再按[固定版本矩阵](../../.github/workflows/verify.yml)使用配套检出目录。旧网关缺首次配置时提示先初始化，已初始化时复用原值。新协议版本、类型或必填项错误必须拒绝，不能走旧路径兜底。

一份源码 ZIP 足以运行上面的单仓检查。完整的跨仓新旧组合需要矩阵指定的其他版本。实拨结论还需真实媒体与浏览器证据。

[查找源码](code-map.md) · [选择任务提示词](prompts.md)

[文档目录](README.md) · [项目约定](../../AGENTS.md) · [项目首页](../../README.md)
