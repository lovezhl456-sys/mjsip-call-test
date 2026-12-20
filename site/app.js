"use strict";

const byId = (id) => document.getElementById(id);
const label = (id, text) => { byId(id).textContent = text; };
const remote = byId("remote");
const volume = byId("volume");
const theme = byId("theme");
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
const themeKey = "local-nav-theme";
const volumeKey = "mjsip-call-test-playback-volume";

function applyTheme() {
  const saved = localStorage.getItem(themeKey);
  theme.value = ["light", "dark"].includes(saved) ? saved : "system";
  document.documentElement.dataset.theme = theme.value === "system"
    ? (systemTheme.matches ? "dark" : "light")
    : theme.value;
}
theme.addEventListener("change", () => {
  if (theme.value === "system") localStorage.removeItem(themeKey);
  else localStorage.setItem(themeKey, theme.value);
  applyTheme();
});
systemTheme.addEventListener("change", applyTheme);
window.addEventListener("storage", applyTheme);
applyTheme();

function applyVolume() {
  const percent = volume.valueAsNumber;
  remote.volume = percent / 100;
  const text = `${percent}%`;
  label("volume-value", text);
  volume.setAttribute("aria-valuetext", text);
}

try {
  const saved = localStorage.getItem(volumeKey);
  if (saved !== null) volume.value = saved;
} catch {
  // The slider still works when the browser blocks persistent storage.
}
applyVolume();
volume.addEventListener("input", applyVolume);
volume.addEventListener("change", () => {
  try {
    localStorage.setItem(volumeKey, volume.value);
  } catch {
    // Keep the selected volume for the current page.
  }
});

let call = null;
remote.addEventListener("volumechange", () => call?.recording?.setVolume(remote.muted ? 0 : remote.volume));
const sipSwitch = byId("sip-switch");
const switches = {
  fs: { name: "FreeSWITCH", path: "sip" },
  rustpbx: { name: "RustPBX", path: "sip-rustpbx", register: true },
};
sipSwitch.value = new URLSearchParams(location.search).get("switch") === "rustpbx" ? "rustpbx" : "fs";

function updateSwitchLink() {
  const url = new URL("/mjsip-architecture/#browser", location.href);
  url.searchParams.set("switch", sipSwitch.value);
  byId("architecture-link").href = url.href;
  label("media-leg", `浏览器 ↔ ${switches[sipSwitch.value].name}`);
}

updateSwitchLink();
sipSwitch.addEventListener("change", () => {
  const url = new URL(location.href);
  url.searchParams.set("switch", sipSwitch.value);
  history.replaceState(null, "", url);
  updateSwitchLink();
});

const languagePicker = byId("translation-languages");
const translationSource = byId("translation-source");
const translationTarget = byId("translation-target");
for (const select of [translationSource, translationTarget]) {
  select.replaceChildren(...[...TRANSLATION_LANGUAGES].map(([code, name]) => new Option(name, code)));
}

function setTranslationPair(source, target) {
  translationSource.value = source;
  translationTarget.value = target;
  syncTranslationPair();
}

function syncTranslationPair() {
  const source = translationSource.value;
  if (translationTarget.value === source) translationTarget.value = source === "zh" ? "en" : "zh";
  for (const option of translationTarget.options) option.disabled = option.value === source;
}

setTranslationPair("zh", "en");
translationSource.addEventListener("change", syncTranslationPair);
byId("translation-swap").addEventListener("click", () =>
  setTranslationPair(translationTarget.value, translationSource.value));
byId("routes").addEventListener("change", controls);

function controls() {
  const route = document.querySelector('input[name="route"]:checked').value;
  languagePicker.hidden = route !== "9905";
  languagePicker.disabled = Boolean(call);
  const established = call?.session?.state === SIP.SessionState.Established;
  byId("order-panel").hidden = !isOrderRoute(route);
  if (isOrderRoute(route)) label("order-heading", `${route} 订单号查询`);
  byId("order-keypad").disabled = !isOrderRoute(call?.route) || !established || Boolean(call.ending);
  byId("routes").disabled = Boolean(call);
  sipSwitch.disabled = Boolean(call);
  byId("dial").disabled = Boolean(call);
  byId("hangup").disabled = !call || call.ending;
  byId("mute").disabled = !established || Boolean(call?.probe) || call.ending;
  byId("run-probe").disabled = Boolean(call);
  byId("record-browser-audio").disabled = Boolean(call);
  byId("probe-case").disabled = Boolean(call);
  byId("stop-probe").hidden = !call?.probe;
  byId("stop-probe").disabled = Boolean(call?.ending);
  label("hangup", established ? "挂断" : "取消");
}

function finish(current, state, message) {
  if (call !== current) return;
  call = null;
  current.recording?.stop();
  clearTimeout(current.dialTimer);
  clearTimeout(current.cleanupTimer);
  clearInterval(current.statsTimer);
  current.probe?.close(message);
  current.livePlayout?.close();
  current.translation?.close();
  if (isOrderRoute(current.route)) label("order-status", "通话已结束，重新接通后可使用键盘。");
  current.mic?.getTracks().forEach((track) => track.stop());
  remote.srcObject = null;
  byId("play").hidden = true;
  byId("mute").setAttribute("aria-pressed", "false");
  label("mute", "麦克风静音");
  label("call", state);
  label("rtc", "未连接");
  label("audio-status", "媒体已释放");
  label("socket", "未连接");
  label("message", message);
  controls();
  current.ua?.stop().catch(() => {});
}

async function playRemote(current) {
  if (call !== current || !remote.srcObject) return;
  try {
    await remote.play();
    if (call === current) {
      byId("play").hidden = true;
      void current.recording?.attach(remote.srcObject, remote.muted ? 0 : remote.volume);
    }
  } catch {
    if (call === current) byId("play").hidden = false;
  }
}

function monitor(current) {
  const pc = current.session.sessionDescriptionHandler.peerConnection;
  const stream = new MediaStream(pc.getReceivers().map(({ track }) => track).filter(Boolean));
  const playout = current.livePlayout;
  const output = playout ? playout.attach(stream, waiting => {
    if (call === current && !current.ending) {
      label("message", waiting ? "旧播报已停，等待新回复。"
        : "已切换到新的播放位置。");
    }
  }, error => end(current, "返听中断", error.message)) : stream;
  remote.srcObject = output;
  pc.addEventListener("track", ({ track }) => {
    if (call !== current) return;
    if (!stream.getTracks().includes(track)) stream.addTrack(track);
    void playRemote(current);
  });
  void playRemote(current);
  const stateText = {
    new: "等待媒体", connecting: "正在连接", connected: "已连接",
    disconnected: "连接中断", failed: "连接失败", closed: "已关闭",
  };
  const updateState = () => {
    if (call === current) label("rtc", stateText[pc.connectionState] ?? pc.connectionState);
  };
  updateState();
  pc.addEventListener("connectionstatechange", updateState);
  current.statsTimer = setInterval(async () => {
    try {
      const stats = [...(await pc.getStats()).values()];
      if (call !== current) return;
      const tx = stats.find((item) => item.type === "outbound-rtp" && item.kind === "audio");
      const rx = stats.find((item) => item.type === "inbound-rtp" && item.kind === "audio");
      label("sent", tx?.packetsSent ?? "—");
      label("received", rx?.packetsReceived ?? "—");
      label("lost", rx?.packetsLost ?? "—");
      label("jitter", rx?.jitter == null ? "—" : `${(rx.jitter * 1000).toFixed(1)} ms`);
      const sent = (tx?.packetsSent ?? 0) > 0;
      const received = (rx?.packetsReceived ?? 0) > 0;
      label("audio-status", sent && received ? "已收发媒体包" : sent ? "已发送，等待接收" : received ? "已接收，等待发送" : "等待媒体");
    } catch {
      if (call === current) label("audio-status", "暂时无法读取媒体统计");
    }
  }, 500);

  if (current.probe) {
    current.probe.playout = playout;
    current.probe.translation = current.translation;
    current.probe.run(pc, output).then(
      () => end(current, "拨测完成", "案例已运行完毕，可以查看下方结果。"),
      (error) => {
        if (call === current && !current.ending) end(current, "拨测未完成", error.message);
      },
    );
  }
}

function end(current, outcome, message) {
  if (call !== current || current.ending) return;
  current.ending = { outcome, message };
  if (current.probe && !current.probe.finished) {
    current.probe.close(message, outcome === "拨测未完成" ? "未通过" : "已中止");
  }
  controls();
  clearTimeout(current.dialTimer);
  label("call", "正在结束");
  const session = current.session;
  if (!session || session.state === SIP.SessionState.Initial) {
    finish(current, outcome, message);
    return;
  }
  current.cleanupTimer = setTimeout(() => finish(current, outcome, message), 4000);
  let request;
  if (session.state === SIP.SessionState.Established) request = session.bye();
  if (session.state === SIP.SessionState.Establishing) request = session.cancel();
  request?.catch(() => finish(current, outcome, message));
}

async function registerBrowser(current) {
  label("socket", "正在注册");
  const registerer = new SIP.Registerer(current.ua);
  let timer;
  try {
    await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("注册超时")), 5000);
      registerer.register({
        requestDelegate: {
          onAccept: resolve,
          onReject: response => reject(new Error(`SIP ${response.message.statusCode}`)),
        },
      }).catch(reject);
    });
  } finally {
    clearTimeout(timer);
  }
}

async function dial(probe = null) {
  if (call) return;
  if (!window.SIP || !navigator.mediaDevices?.getUserMedia) {
    const message = "无法使用 SIP 或麦克风，请从本机 8080 导航重新打开页面。";
    label("message", message);
    probe?.close(message);
    return;
  }
  const route = document.querySelector('input[name="route"]:checked').value;
  const current = { route, probe, ending: null, switch: switches[sipSwitch.value] };
  current.recording = browserRecordings.begin(route);
  call = current;
  if (isOrderRoute(route)) {
    current.orderDigits = 0;
    label("order-status", `等待 ${route} 接通。`);
  }
  byId("translation-panel").hidden = route !== "9905";
  if (route === "9905") {
    if (probe?.scenario.languages) setTranslationPair(...probe.scenario.languages);
    current.translation = new TranslationCaptions(translationSource.value, translationTarget.value);
  }
  controls();
  for (const id of ["sent", "received", "lost", "jitter"]) label(id, "—");
  label("rtc", "未连接");
  label("audio-status", "等待媒体");
  label("call", probe ? "准备自动拨测" : "等待麦克风");
  label("message", probe ? "正在准备测试音频。如有权限提示，请允许麦克风。" : "请允许浏览器访问麦克风。");
  try {
    if (isClientRoute(route)) {
      current.livePlayout = new ClientPlayout(route);
      await current.livePlayout.ready;
    }
  } catch {
    finish(current, "拨号失败", `无法启动 ${route} 返听处理，请刷新页面或使用支持 AudioWorklet 的浏览器。`);
    return;
  }
  if (call !== current) return;
  try {
    const mic = probe
      ? await probe.prepare()
      : await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true }, video: false });
    if (call !== current) {
      mic.getTracks().forEach((track) => track.stop());
      return;
    }
    current.mic = mic;
  } catch (error) {
    finish(current, "拨号失败", error.name === "NotAllowedError"
      ? "麦克风权限被拒绝。请在浏览器的站点权限中允许麦克风。"
      : probe ? "无法准备测试音频，请刷新页面后重试。" : "无法打开麦克风，请检查输入设备。");
    return;
  }

  label("socket", "正在连接");
  label("call", "准备拨号");
  try {
    const host = "127.0.0.1";
    const ws = new URL(current.switch.path, location.href);
    ws.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const ua = new SIP.UserAgent({
      uri: SIP.UserAgent.makeURI(`sip:browser@${host}`),
      ...(current.switch.register && {
        authorizationUsername: "browser",
        authorizationPassword: "mjsip-local-test",
      }),
      logLevel: "warn",
      logConfiguration: false,
      transportOptions: { server: ws.href, connectionTimeout: 4, traceSip: false },
      delegate: {
        onDisconnect: () => finish(current, "连接中断", `${current.switch.name} 的 SIP WebSocket 已断开，请检查该入口是否运行。`),
        onInvite: (invitation) => invitation.reject().catch(() => {}),
      },
      sessionDescriptionHandlerFactory: SIP.Web.defaultSessionDescriptionHandlerFactory(() => Promise.resolve(current.mic)),
      sessionDescriptionHandlerFactoryOptions: {
        iceGatheringTimeout: 1800,
        peerConnectionConfiguration: { iceServers: [] },
      },
    });
    current.ua = ua;
    await ua.start();
    if (call !== current) {
      await ua.stop();
      return;
    }
    if (current.switch.register) {
      try {
        await registerBrowser(current);
      } catch (error) {
        finish(current, "注册失败", `RustPBX 注册失败（${error.message}）。`);
        return;
      }
      if (call !== current) return;
    }
    label("socket", current.switch.register ? "已注册" : "已连接");
    label("call", `正在拨打 ${route}`);
    label("message", "等待网关应答。");
    const extraHeaders = [];
    if (current.translation) {
      const { id, source, target } = current.translation;
      extraHeaders.push("X-Mjsip-Probe: " + id, "X-Mjsip-Translation: " + source + "," + target);
      if (current.recording) current.recording.id = id;
    } else if (current.livePlayout) {
      extraHeaders.push("X-Mjsip-Probe: " + current.livePlayout.id);
      if (current.recording) current.recording.id = current.livePlayout.id;
    } else if (current.recording) {
      extraHeaders.push("X-Mjsip-Probe: " + current.recording.id);
    }
    const session = new SIP.Inviter(ua, SIP.UserAgent.makeURI(`sip:${route}@${host}`), {
      sessionDescriptionHandlerOptions: { constraints: { audio: true, video: false } },
      extraHeaders,
    });
    current.session = session;
    session.stateChange.addListener((state) => {
      if (call !== current) return;
      if (state === SIP.SessionState.Established) {
        clearTimeout(current.dialTimer);
        current.translation?.start();
        if (isOrderRoute(route)) label("order-status", "听完说明后按键，或直接说出订单号。");
        label("call", `已接通 ${route}`);
        label("message", probe
          ? `正在自动拨测 ${route}，可在下方查看当前台词和返听。`
          : route === "9901" ? "现在说一句话，听听返回的声音。"
            : current.translation ? "请说" + current.translation.sourceName + "，电话会播放"
              + current.translation.targetName + "译音。" : "现在可以和业务网关通话。");
        controls();
        try {
          monitor(current);
        } catch (error) {
          end(current, "返听中断", error.message);
        }
      }
      if (state === SIP.SessionState.Terminated) {
        // SIP.js may publish Terminated before the rejection delegate runs.
        setTimeout(() => {
          const result = current.ending ?? current.rejection;
          finish(current, result?.outcome ?? "通话结束", result?.message ?? "对端已结束通话，可以重新拨号。");
        }, 0);
      }
    });
    current.dialTimer = setTimeout(() => end(current, "拨号超时", "目标网关未应答，请检查 SIP 端口和网关状态。"), 20000);
    await session.invite({
      requestDelegate: {
        onProgress: ({ message }) => {
          if (call === current && !current.ending) {
            label("message", `SIP ${message.statusCode}，等待最终应答。`);
          }
        },
        onReject: ({ message }) => {
          current.rejection = {
            outcome: `拨号失败 · SIP ${message.statusCode}`,
            message: message.statusCode === 488
              ? `媒体协商失败，请检查麦克风权限和 ${current.switch.name} 的 SDP 日志。`
              : `目标 ${route} 未接通，请检查网关是否在线和端口设置。`,
          };
        },
      },
    });
  } catch (error) {
    console.warn("拨号失败", error);
    finish(current, "拨号失败", current.session
      ? "无法建立 SIP 通话，请检查拨测服务与浏览器控制台。"
      : `无法连接 ${current.switch.name}，请先运行对应的启动脚本。`);
  }
}

byId("dial").addEventListener("click", () => void dial());
const casePicker = byId("probe-case");
casePicker.replaceChildren(...probeCases.map(scenario =>
  new Option(`${scenario.route} · ${scenario.title}`, scenario.id)));
const linkedScenario = probeCases.find(scenario => scenario.id === new URLSearchParams(location.search).get("case"));
if (linkedScenario) {
  casePicker.value = linkedScenario.id;
  document.querySelector('input[name="route"][value="' + linkedScenario.route + '"]').checked = true;
  if (linkedScenario.languages) setTranslationPair(...linkedScenario.languages);
} else {
  const route = new URLSearchParams(location.search).get("route");
  const target = [...document.querySelectorAll('input[name="route"]')].find(input => input.value === route);
  if (target) target.checked = true;
}
const selectedCase = () => probeCases.find(scenario => scenario.id === casePicker.value);
function previewProbe() {
  const scenario = selectedCase();
  label("probe-description", `${scenario.rounds.length} 轮。${scenario.description}`);
  label("probe-status", "等待开始");
  renderProbeRounds(scenario);
}
casePicker.addEventListener("change", previewProbe);
previewProbe();
controls();
byId("run-probe").addEventListener("click", () => {
  if (call) return;
  const scenario = selectedCase();
  document.querySelector(`input[name="route"][value="${scenario.route}"]`).checked = true;
  void dial(new VoiceProbe(scenario));
});
function stopCall() {
  if (!call) return;
  if (call.probe) {
    end(call, "拨测已停止", "已停止发送测试音频。");
    return;
  }
  const established = call.session?.state === SIP.SessionState.Established;
  end(call, established ? "已挂断" : "已取消", "可以重新拨号。");
}
byId("hangup").addEventListener("click", stopCall);
byId("stop-probe").addEventListener("click", stopCall);
function sendOrderTone(tone) {
  if (byId("order-keypad").disabled) return;
  const pc = call.session.sessionDescriptionHandler?.peerConnection;
  const dtmf = pc?.getSenders().find(sender => sender.dtmf?.canInsertDTMF)?.dtmf;
  if (!dtmf) {
    label("order-status", "DTMF 媒体还未就绪，请稍后再试。");
    return;
  }
  try {
    dtmf.insertDTMF(dtmf.toneBuffer + tone, 145, 75);
  } catch {
    label("order-status", "按键未发送，请确认通话仍接通。");
    return;
  }
  if (tone === "#" || tone === "*") {
    call.orderDigits = 0;
    label("order-status", tone === "#" ? "已发送井号，等待查询播报。" : "已发送星号，清空输入。");
  } else {
    call.orderDigits++;
    label("order-status", `已输入 ${call.orderDigits} 位，按井号确认。`);
  }
}
byId("order-keypad").addEventListener("click", event => {
  const button = event.target.closest("button[data-tone]");
  if (button) sendOrderTone(button.dataset.tone);
});
byId("order-keypad").addEventListener("keydown", event => {
  if (/^[0-9*#]$/.test(event.key) && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    sendOrderTone(event.key);
  }
});
byId("mute").addEventListener("click", () => {
  if (!call?.mic) return;
  const muted = byId("mute").getAttribute("aria-pressed") === "false";
  call.mic.getAudioTracks().forEach((track) => { track.enabled = !muted; });
  byId("mute").setAttribute("aria-pressed", String(muted));
  label("mute", muted ? "取消静音" : "麦克风静音");
});
byId("play").addEventListener("click", () => void playRemote(call));
window.addEventListener("pagehide", () => {
  if (!call) return;
  call.mic?.getTracks().forEach((track) => track.stop());
  end(call, "已结束", "页面已离开。");
});
