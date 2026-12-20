# 双入口拨测任务

## 环境与规范

- [x] T001 用 Spec Kit 1.2.5 Codex 技能建立规范和设计，见 `spec.md`、`plan.md` 和 `contracts/entry.md`。
- [x] T002 固定 RustPBX 0.5.0 构建、原中控制品及音源，记录环境和证据至 `results.md`。

## US1 · 独立 9901 回声

- [x] T003 [US1] 增加本机独立 RustPBX 启动和 SIP 中继配置，涉及 `start-rustpbx.command`、`rustpbx-config.py` 和 `sip-sdp-compat.py`。
- [x] T004 [US1] 在 Chrome 核对注册、短音有声、BYE、会话和名额回收，写入 `results.md`。

## US2 · 带载

- [x] T005 [US2] 搭建隔离中控和两个开关，确认两套媒体协商及抓包、录音取证，记录至 `results.md`。
- [x] T006 [US2] 执行并比较同编码和转码的四组 300 秒、1+99、20 CPS 工况，写入 `results.md`。

## US3 · 条件业务

- [x] T007 [US3] 依据 T006 的实测决定并验收 DTMF、打断、字幕及真实云端时延，记录至 `results.md`。

## US4 · 页面

- [x] T008 [US4] 实现 WebSocket 发布及拨测入口切换，覆盖 `nginx.conf`、`site/index.html` 和 `site/app.js`。
- [x] T009 [US4] 更新架构页链路和双向链接，覆盖 `../mjsip-media-gateway-architecture/site/`。
- [x] T010 [US4] 核对两页桌面、移动、深色、错误及切换行为，写入 `results.md`。

T003 和 T008 共同支撑 T004，T004 完成后进入 T005/T006。T007 依赖 T006，架构页面可在负载测试期间完成。
