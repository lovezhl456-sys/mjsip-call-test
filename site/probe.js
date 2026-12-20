"use strict";

const CLIENT_PROBE_EVENT_TIMEOUT_MS = 40000;

function renderProbeRounds(scenario) {
  const rows = scenario.rounds.map(({ title, text }, index) => {
    const row = document.createElement("li");
    row.className = "probe-round";
    const header = document.createElement("div");
    header.className = "probe-round-heading";
    const heading = document.createElement("strong");
    heading.textContent = `${index + 1}. ${title}`;
    const status = document.createElement("span");
    status.textContent = "待执行";
    const sentence = document.createElement("p");
    sentence.textContent = text;
    const progress = document.createElement("progress");
    progress.setAttribute("aria-label", `第 ${index + 1} 轮音频发送进度`);
    progress.max = 1;
    progress.value = 0;
    progress.hidden = true;
    header.append(heading, status);
    row.append(header, sentence, progress);
    return { row, title, status, progress };
  });
  document.getElementById("probe-rounds").replaceChildren(...rows.map(({ row }) => row));
  return rows;
}

class VoiceProbe {
  constructor(scenario) {
    this.scenario = scenario;
    this.route = scenario.route;
    this.client = isClientRoute(this.route);
    this.live = this.route === "9902" || this.client;
    this.steps = renderProbeRounds(scenario);
    this.controller = new AbortController();
    this.voiceTimes = [];
    this.frequencySamples = [];
    this.downlink = 0;
    this.finished = false;
    this.status = document.getElementById("probe-status");
    this.uplinkMeter = document.getElementById("probe-sent-level");
    this.downlinkMeter = document.getElementById("probe-received-level");
    this.status.textContent = "准备测试音频和浏览器媒体";
  }

  async prepare() {
    this.context = new AudioContext();
    await this.context.resume();
    // An approved capture permission lets Chrome use local ICE addresses with Sofia.
    // The SIP sender gets the synthetic stream created below.
    let granted = false;
    try {
      granted = (await navigator.permissions.query({ name: "microphone" })).state === "granted";
    } catch {}
    this.controller.signal.throwIfAborted();
    if (!granted) {
      const permissionStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      permissionStream.getTracks().forEach((track) => track.stop());
    }
    this.controller.signal.throwIfAborted();
    const signal = this.controller.signal;
    const loadSample = async (name) => {
      const response = await fetch(`samples/${name}.wav`, { signal });
      if (!response.ok) throw new Error("测试音频未加载，请刷新页面重试。");
      return this.context.decodeAudioData(await response.arrayBuffer());
    };
    const [buffers, filler] = await Promise.all([
      Promise.all(this.scenario.rounds.map(({ sample, tone }) =>
        sample ? loadSample(sample) : this.createTone(tone))),
      this.scenario.filler ? loadSample(this.scenario.filler) : null,
    ]);
    this.buffers = buffers;
    this.fillerBuffer = filler;
    signal.throwIfAborted();
    this.destination = this.context.createMediaStreamDestination();
    const silence = this.context.createConstantSource();
    silence.offset.value = 0;
    silence.connect(this.destination);
    silence.start();
    this.status.textContent = `正在拨打 ${this.route}`;
    return this.destination.stream;
  }

  createTone(frequency) {
    const rate = this.context.sampleRate;
    const length = Math.round(rate * .9);
    const buffer = this.context.createBuffer(1, length, rate);
    const samples = buffer.getChannelData(0);
    const ramp = rate * .03;
    for (let i = 0; i < length; i++) {
      const gain = Math.min(1, i / ramp, (length - 1 - i) / ramp) * .20;
      samples[i] = gain * Math.sin(2 * Math.PI * frequency * i / rate);
    }
    return buffer;
  }

  getAnalyser(stream, fftSize = 1024) {
    const analyser = this.context.createAnalyser();
    analyser.fftSize = fftSize;
    this.context.createMediaStreamSource(stream).connect(analyser);
    const waveform = new Float32Array(analyser.fftSize);
    const level = () => {
      analyser.getFloatTimeDomainData(waveform);
      let total = 0;
      for (const sample of waveform) total += sample * sample;
      return Math.sqrt(total / waveform.length);
    };
    return { analyser, level };
  }

  monitorTone(analyser) {
    analyser.smoothingTimeConstant = 0;
    const spectrum = new Float32Array(analyser.frequencyBinCount);
    this.hzPerBin = this.context.sampleRate / analyser.fftSize;
    const first = Math.ceil(250 / this.hzPerBin);
    const last = Math.floor(1500 / this.hzPerBin);
    return (time) => {
      analyser.getFloatFrequencyData(spectrum);
      let peak = first;
      for (let bin = first + 1; bin <= last; bin++) {
        if (spectrum[bin] > spectrum[peak]) peak = bin;
      }
      this.frequencySamples.push({ time, hz: peak * this.hzPerBin });
    };
  }

  async completeToneRound(index) {
    const expected = this.scenario.rounds[index].tone;
    const started = await this.postAudio(index, `正在发送 ${expected} Hz 参考音`);
    const tolerance = Math.max(30, this.hzPerBin * 1.5);
    const matching = await this.waitFor(() => {
      const samples = this.frequencySamples.filter(({ time, hz }) => time >= started
        && Math.abs(expected - hz) <= tolerance);
      return samples.length >= 8 ? samples : null;
    }, 5000, `未匹配到 ${expected} Hz 返听，请检查 9901 回声链路。`);
    const mean = matching.reduce((sum, { hz }) => sum + hz, 0) / matching.length;
    await this.waitForQuiet(started, 400, 4500);
    this.steps[index].status.textContent = `频率匹配 · 约 ${Math.round(mean)} Hz`;
  }

  async waitFor(check, timeout, message) {
    const deadline = performance.now() + timeout;
    for (;;) {
      this.controller.signal.throwIfAborted();
      const result = check();
      if (result) return result;
      if (performance.now() >= deadline) throw new Error(message);
      await new Promise((resolve) => setTimeout(resolve, 45));
    }
  }

  async postAudio(index, message, buffer = this.buffers[index]) {
    this.controller.signal.throwIfAborted();
    const step = this.steps[index];
    this.active?.row.removeAttribute("aria-current");
    this.active = step;
    step.row.setAttribute("aria-current", "true");
    step.status.textContent = "正在发送";
    step.progress.hidden = false;
    this.status.textContent = message;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.destination);
    const start = this.context.currentTime;
    const startedAt = performance.now();
    if (this.client) {
      const mark = buffer === this.fillerBuffer ? "filler" : `round-${index + 1}`;
      performance.mark(`mjsip-${this.route}-${mark}`);
    }
    this.cue = { start, duration: source.buffer.duration, progress: step.progress };
    source.start();
    const duration = source.buffer.duration;
    await this.waitFor(() => this.context.currentTime >= start + duration,
      duration * 1000 + 4500, "测试音频发送超时。");
    step.progress.value = 1;
    step.status.textContent = "等待返听";
    this.status.textContent = `第 ${index + 1} 轮已发送，等待有声回复`;
    this.cue = null;
    return startedAt;
  }

  lastVoice() {
    return this.voiceTimes.at(-1) ?? 0;
  }

  async waitForVoice(after) {
    await this.waitFor(() => this.voiceTimes.filter((time) => time >= after).length >= 7,
      12500, this.route === "9905" ? "未收到译音，请检查 9905 MOSS 同传网关。"
        : this.live ? `未收到有声回复，请检查 ${this.route} 和 OpenAI Live 网关。`
        : this.route === "9901" ? "未收到有声回声，请检查 9901 网关与回声 Agent。"
          : `未收到有声回复，请检查 ${this.route} 的识别与播报链路。`);
    return this.voiceTimes.find((time) => time >= after);
  }

  async waitForQuiet(after, gap, timeout) {
    await this.waitFor(() => performance.now() - Math.max(after, this.lastVoice()) >= gap,
      timeout, "未检测到返听停声。");
    return this.lastVoice();
  }

  async waitForLiveSpeech(after, minimumSamples = 24) {
    let first = 0;
    let last = 0;
    let count = 0;
    let cursor = 0;
    await this.waitFor(() => {
      while (cursor < this.voiceTimes.length) {
        const time = this.voiceTimes[cursor++];
        if (time < after) continue;
        if (time - last > 700 || count === 0) {
          first = time;
          count = 0;
        }
        last = time;
        if (++count >= minimumSamples) return true;
      }
      return false;
    }, 35000, "未检测到持续的 GPT-Live-1 回复，请听返音核对。");
    return first;
  }

  async completeRound(index) {
    const start = await this.postAudio(index, `第 ${index + 1} 轮正在读：${this.steps[index].title}`);
    const lastRound = index === this.steps.length - 1;
    const heard = this.live ? await this.waitForLiveSpeech(performance.now() - 180, lastRound ? 15 : 24)
      : await this.waitForVoice(start);
    this.steps[index].status.textContent = "正在返听";
    this.status.textContent = `第 ${index + 1} 轮已收到有声回复`;
    // Live can say a short acknowledgement before the Agent has a result.
    const quiet = this.live ? (lastRound ? 12000 : 2300) : 950;
    if (this.live && lastRound) this.status.textContent = `第 ${index + 1} 轮已收到有声回复，继续等待后续语音`;
    await this.waitForQuiet(heard, quiet, this.live ? 42000 : 15000);
    this.steps[index].status.textContent = "有声返听";
  }

  clientFailure(after, id) {
    const failure = this.playout.events.find(item => item.sequence > after
      && ["failed", "missing_transcript"].includes(item.kind) && (!id || item.delegationId === id));
    if (failure) {
      throw new Error(failure.kind === "missing_transcript"
        ? "新委派缺少本轮转写，请重试。" : "Agent 本轮处理失败，请检查网关日志。");
    }
  }

  async clientEvent(kind, after, id = null) {
    return this.waitFor(() => {
      const event = this.playout.events.find(item => item.sequence > after && item.kind === kind
        && (!id || item.delegationId === id));
      if (event) return event;
      this.clientFailure(after, id);
      return false;
    }, CLIENT_PROBE_EVENT_TIMEOUT_MS, `等待 ${this.route} 事件超时 · ${kind}`);
  }

  async playbackClientRound(index) {
    const after = this.playout.events.at(-1)?.sequence ?? 0;
    await this.postAudio(index, `第 ${index + 1} 轮正在读：${this.steps[index].title}`);
    return this.latestClientAudio(after);
  }

  async latestClientAudio(after) {
    let stage;
    let delegationId;
    let deadline;
    const wait = (kind, id) => {
      const browserPlayout = kind === "browser_playout";
      const timeout = browserPlayout ? CLIENT_PLAYOUT_TIMEOUT_MS : CLIENT_PROBE_EVENT_TIMEOUT_MS;
      if (kind !== stage || id !== delegationId) {
        stage = kind;
        delegationId = id;
        deadline = performance.now() + timeout;
      }
      if (performance.now() >= deadline) {
        throw new Error(browserPlayout ? "浏览器未收到本轮 Agent 的播放边界。"
          : `等待 ${this.route} 事件超时 · ${kind}`);
      }
      return false;
    };
    return this.waitFor(() => {
      const events = this.playout.events;
      const delegated = events.findLast(event => event.sequence > after && event.kind === "delegated");
      if (!delegated) {
        this.clientFailure(after, null);
        return wait("delegated", null);
      }
      const id = delegated.delegationId;
      const marker = events.find(event => event.sequence > delegated.sequence
        && event.delegationId === id && event.kind === "agent_marker");
      const sent = marker && events.find(event => event.sequence > marker.sequence
        && event.delegationId === id && event.kind === "audio_sent");
      const heardAt = sent && this.playout.agentMarkerAt(marker);
      if (heardAt) return { ...sent, heardAt };
      this.clientFailure(delegated.sequence, id);
      return wait(!marker ? "agent_marker" : !sent ? "audio_sent" : "browser_playout", id);
    }, CLIENT_PROBE_EVENT_TIMEOUT_MS * 3 + CLIENT_PLAYOUT_TIMEOUT_MS,
    `等待 ${this.route} 本轮 Agent 的有声返听超时。`);
  }

  async clientAudio(delegated) {
    const marker = await this.clientEvent("agent_marker", delegated.sequence, delegated.delegationId);
    const sent = await this.clientEvent("audio_sent", marker.sequence, delegated.delegationId);
    const heardAt = await this.waitFor(() => this.playout.agentMarkerAt(marker),
      CLIENT_PLAYOUT_TIMEOUT_MS, "浏览器未收到本轮 Agent 的播放边界。");
    return { ...sent, heardAt };
  }

  clientBrowserTime(event) {
    return event.atMillis - performance.timeOrigin;
  }

  async completeClientRound(index) {
    const audio = await this.playbackClientRound(index);
    await this.finishClientRound(index, audio);
  }

  async finishClientRound(index, audio) {
    const heard = await this.waitForLiveSpeech(audio.heardAt - performance.timeOrigin, 10);
    const complete = await this.clientEvent("completed", audio.sequence, audio.delegationId);
    await this.waitForQuiet(Math.max(heard, this.clientBrowserTime(complete)), 1500, 30000);
    this.steps[index].status.textContent = "已核对 Agent 事件与有声返听";
  }

  async runClient() {
    await this.completeClientRound(0);
    const list = await this.playbackClientRound(1);
    await this.waitForLiveSpeech(list.heardAt - performance.timeOrigin, 16);
    await this.postAudio(2, "在长清单返听中发送语气词「嗯」", this.fillerBuffer);
    await this.waitForLiveSpeech(performance.now() + 1300, 12);
    if (this.playout.events.some(event => event.sequence > list.sequence && event.kind === "delegated")) {
      throw new Error("语气词后检测到新委派，拨测中止。");
    }

    const after = this.playout.events.at(-1)?.sequence ?? list.sequence;
    const [delegated] = await Promise.all([
      this.clientEvent("delegated", after),
      this.postAudio(2, "正在插话改约"),
    ]);
    const cut = await this.clientEvent("interrupted", delegated.sequence, list.delegationId);
    const boundary = await this.waitFor(() => {
      const observation = this.playout.cuts.get(cut.sequence);
      return observation?.resumedAt ? observation : null;
    }, CLIENT_PLAYOUT_TIMEOUT_MS, "浏览器未收到改约后的播放边界。");
    this.steps[1].status.textContent = boundary.blockedAt
      ? `旧 Agent 已取消 · ${Math.max(0, boundary.blockedAt - cut.atMillis)} ms 启用静音`
      : "旧 Agent 已取消 · 浏览器已收到新播放边界";
    const audio = await this.clientAudio(delegated);
    await this.finishClientRound(2, audio);
    await this.completeClientRound(3);
  }

  async interruptLive() {
    await this.postAudio(1, "第 2 轮正在请求长清单");
    await this.waitForLiveSpeech(performance.now() - 180, 26);
    await this.waitFor(() => this.downlink >= .015,
      5000, "未找到可插话的清单播报片段。");
    const started = performance.now();
    const speaking = this.postAudio(2, "正在插话改约");
    const stop = this.waitForQuiet(started, 350, 8000).catch((error) => {
      this.controller.signal.throwIfAborted();
      if (error.message !== "未检测到返听停声。") throw error;
      return null;
    });
    const [oldVoice] = await Promise.all([stop, speaking]);
    if (oldVoice === null) {
      this.steps[1].status.textContent = "未检测到停声间隙";
    } else {
      const elapsed = (Math.max(0, oldVoice - started) / 1000).toFixed(2);
      this.steps[1].status.textContent = `检测到停声间隙 · 约 ${elapsed} 秒`;
    }
    const heard = await this.waitForLiveSpeech(performance.now() - 180, 24);
    this.steps[2].status.textContent = "有声回复 · 核对改约内容";
    await this.waitForQuiet(heard, 2800, 33000);
  }

  async run(connection, remoteStream) {
    this.status.textContent = "SIP 已接通，等待 WebRTC 媒体";
    await this.waitFor(() => connection.connectionState === "connected" && remoteStream.getAudioTracks().length,
      11000, "WebRTC 媒体未接通。");

    const flow = this.scenario.flow;
    const uplink = this.getAnalyser(this.destination.stream);
    const downlink = this.getAnalyser(remoteStream, flow === "tone" ? 2048 : 1024);
    const recordFrequency = flow === "tone" ? this.monitorTone(downlink.analyser) : null;
    this.timer = setInterval(() => {
      this.downlink = downlink.level();
      this.uplinkMeter.value = uplink.level();
      this.downlinkMeter.value = this.downlink;
      if (this.downlink >= .015) {
        const time = performance.now();
        this.voiceTimes.push(time);
        recordFrequency?.(time);
      }
      if (this.cue) {
        const { start, duration, progress } = this.cue;
        progress.value = (this.context.currentTime - start) / duration;
      }
    }, 40);

    if (flow === "client-interrupt") {
      await this.runClient();
    } else if (flow === "live-interrupt") {
      await this.completeRound(0);
      await this.interruptLive();
      await this.completeRound(3);
    } else if (flow === "cascade-interrupt") {
      await this.runCascadeInterrupt();
    } else {
      for (const index of this.steps.keys()) {
        if (flow === "tone") await this.completeToneRound(index);
        else if (this.client) await this.completeClientRound(index);
        else await this.completeRound(index);
      }
    }
    if (this.translation) {
      await this.waitFor(() => this.translation.hasFinalPair(), 12000, "未收到成对的最终原文和译文。");
    }
    this.finished = true;
    const result = this.translation ? "已收到双语字幕和译音，请核对时间与编号"
      : flow === "tone" ? "三轮频率均匹配" : this.client ? "已核对 Agent 播报事件与有声返听"
      : flow === "cascade-interrupt" ? "检测到返听和插话后的停声间隙" : "各轮已收到有声回复";
    this.summary = `${this.scenario.title}完成，${result}。`;
    this.status.textContent = `${this.summary} 正在挂断。`;
  }

  async runCascadeInterrupt() {
    await this.completeRound(0);
    const longStart = await this.postAudio(1, "第 2 轮正在读：朗读商品清单");
    const longReply = await this.waitForVoice(longStart);
    this.steps[1].status.textContent = "返回长回复";
    this.status.textContent = "正在返听长回复，准备插话";
    await this.waitFor(() => performance.now() - longReply >= 650 && this.downlink >= .024,
      4500, "未找到可插话的有声片段。");

    const interruptedAt = performance.now();
    const sent = this.postAudio(2, "插话中：正在读新的送货时间和地址");
    const cut = this.waitForQuiet(interruptedAt, 550, 3500).then((time) => {
      const elapsed = Math.max(0, time - interruptedAt) / 1000;
      this.steps[1].status.textContent = `检测到停声间隙 · 约 ${elapsed.toFixed(2)} 秒`;
      return time;
    });
    const [, lastOldVoice] = await Promise.all([sent, cut]);
    if (this.voiceTimes.some((time) => time > Math.max(interruptedAt, lastOldVoice) + 550)) {
      throw new Error("插话发送期间，停声后又检测到返听。");
    }
    const heardNew = await this.waitForVoice(performance.now());
    this.steps[2].status.textContent = "收到改约返听";
    this.status.textContent = "插话后已听到新回复";
    await this.waitForQuiet(heardNew, 950, 14000);

    await this.completeRound(3);
  }

  close(message, stepStatus = "已中止") {
    if (this.controller.signal.aborted) return;
    this.controller.abort();
    clearInterval(this.timer);
    this.uplinkMeter.value = 0;
    this.downlinkMeter.value = 0;
    this.active?.row.removeAttribute("aria-current");
    this.context?.close().catch(() => {});
    if (this.finished) {
      this.status.textContent = `${this.summary} 通话已结束。`;
    } else {
      this.status.textContent = message;
      if (this.active) this.active.status.textContent = stepStatus;
    }
  }
}
