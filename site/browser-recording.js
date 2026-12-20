"use strict";

const browserRecordings = (() => {
  const get = name => document.getElementById(name);
  const options = get("record-browser-audio");
  const status = get("recording-status");
  const picker = get("recording-folder");
  const list = get("recording-list");
  const player = get("recording-player");
  const info = get("recording-info");
  const download = get("recording-download");
  const traceLink = get("recording-trace");
  const pendingPanel = get("recording-pending");
  const api = new URL("/api/browser-recordings", "http://127.0.0.1:9311");
  const failures = new Map();
  const dateTime = new Intl.DateTimeFormat("zh-CN", {dateStyle: "short", timeStyle: "medium"});
  const audioSuffix = /\.(webm|wav|m4a|mp4|mp3|ogg|oga|opus|flac|aac)$/i;
  let folder = "default", request = 0, choices = [], selectedUrl, active, saves = 0;

  function statusFor(recorder, message) {
    if (active === recorder) status.textContent = message;
  }

  function clipUrl(id) {
    return new URL(encodeURIComponent(id), api.href + "/");
  }

  function openDashboard(event) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const dashboard = window.open(event.currentTarget.href, "_blank", "popup,width=1200,height=850");
    if (dashboard) {
      dashboard.opener = null;
      event.preventDefault();
    }
  }

  get("open-chain-monitor").addEventListener("click", openDashboard);
  traceLink.addEventListener("click", openDashboard);

  function selectRecording() {
    const item = choices.find(entry => entry.id === list.value);
    if (selectedUrl) URL.revokeObjectURL(selectedUrl);
    selectedUrl = item?.file ? URL.createObjectURL(item.file) : null;
    player.hidden = !item;
    download.hidden = !item;
    traceLink.hidden = !item?.has_trace;
    traceLink.removeAttribute("href");
    if (!item) {
      player.removeAttribute("src");
      player.load();
      info.textContent = "";
      return;
    }
    player.src = selectedUrl || clipUrl(item.id).href;
    const parts = [item.filename];
    if (item.duration_ms != null) parts.push((item.duration_ms / 1000).toFixed(1) + " 秒");
    if (!item.file && !item.has_trace) parts.push("该通暂无链路打点");
    info.textContent = parts.join(" · ");
    const url = clipUrl(item.id);
    url.searchParams.set("download", "1");
    download.href = selectedUrl || url.href;
    download.download = item.filename;
    if (item.has_trace) {
      const target = new URL("/voice-latency/", location.href);
      target.searchParams.set("trace", item.id);
      traceLink.href = target.href;
    }
  }

  player.addEventListener("error", () => {
    if (!player.hidden) info.textContent = "无法播放此文件，请用下载链接打开原文件。";
  });
  list.addEventListener("change", selectRecording);

  function showRecordings(items, preferred) {
    const previous = preferred || list.value;
    choices = items;
    list.replaceChildren(...items.map(item => new Option(item.file
      ? item.label : dateTime.format(new Date(item.started_at)) + " · " + item.route, item.id)));
    list.disabled = !items.length;
    if (!items.length) list.add(new Option("暂无录音", ""));
    if (items.some(item => item.id === previous)) list.value = previous;
    selectRecording();
  }

  async function loadDefault(preferred) {
    folder = "default";
    const ticket = ++request;
    get("recordings-folder-name").textContent = "默认录音文件夹";
    get("recordings-library-status").textContent = "正在读取录音…";
    try {
      const response = await fetch(api, {cache: "no-store", signal: AbortSignal.timeout(5000)});
      if (!response.ok) throw Error();
      const result = await response.json();
      if (ticket !== request) return;
      showRecordings(result.recordings.map(item => ({...item, id: item.trace_id})), preferred);
      get("recordings-library-status").textContent = result.recordings.length
        ? result.recordings.length + " 通录音" : "勾选「录制浏览器返听」后拨测，挂断后会显示在这里。";
    } catch {
      if (ticket !== request) return;
      showRecordings([]);
      get("recordings-library-status").textContent = "本机录音服务暂不可用，可打开其他文件夹试听。";
    }
  }

  get("use-default-recordings").addEventListener("click", () => void loadDefault());
  get("choose-recording-folder").addEventListener("click", () => picker.click());
  picker.addEventListener("change", () => {
    const files = [...picker.files];
    if (!files.length) return;
    ++request;
    folder = "chosen";
    const root = files[0].webkitRelativePath.split("/")[0];
    get("recordings-folder-name").textContent = root || "所选文件夹";
    const entries = files.filter(file => audioSuffix.test(file.name)).map((file, index) => ({
      file, id: "file-" + index, filename: file.name,
      label: file.webkitRelativePath.split("/").slice(1).join("/") || file.name,
    })).sort((a, b) => a.label.localeCompare(b.label, "zh-CN", {numeric: true}));
    showRecordings(entries);
    get("recordings-library-status").textContent = entries.length
      ? entries.length + " 个音频文件" : "所选文件夹没有支持的音频文件。";
    picker.value = "";
  });

  function renderFailures() {
    pendingPanel.replaceChildren(...[...failures.values()].map(entry => {
      const row = document.createElement("div");
      row.className = "recording-recovery";
      const description = document.createElement("span");
      description.textContent = entry.recorder.route + " · 保存失败";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "重试保存";
      retry.onclick = () => void save(entry);
      const file = document.createElement("a");
      file.href = entry.url;
      file.download = entry.filename;
      file.textContent = "下载录音";
      row.append(description, retry, file);
      return row;
    }));
  }

  async function save(entry) {
    if (entry.saving) return;
    entry.saving = true;
    const {recorder, blob, started, duration} = entry;
    saves++;
    statusFor(recorder, "正在保存录音…");
    const target = clipUrl(recorder.id);
    target.search = new URLSearchParams({
      route: recorder.route, started_at: started, duration_ms: String(duration),
    });
    try {
      const response = await fetch(target, {method: "POST", body: blob, signal: AbortSignal.timeout(30000)});
      if (!response.ok) throw Error();
      if (entry.url) URL.revokeObjectURL(entry.url);
      failures.delete(recorder.id);
      statusFor(recorder, entry.partial ? "已保存中断前的录音。" : "录音已保存到默认文件夹。");
      if (folder === "default") void loadDefault(recorder.id);
    } catch {
      entry.url ||= URL.createObjectURL(blob);
      failures.set(recorder.id, entry);
      statusFor(recorder, "录音尚未保存，请重试或下载。");
    } finally {
      entry.saving = false;
      saves--;
      renderFailures();
    }
  }

  class PlayoutRecorder {
    constructor(route) {
      this.route = route;
      this.id = "probe-" + crypto.randomUUID().replaceAll("-", "");
      this.chunks = [];
      this.context = new AudioContext();
      // Resume inside the same user gesture as dialing or running the case.
      this.ready = this.context.resume().then(() => true, () => false);
    }

    setVolume(value) {
      this.volume = value;
      if (this.gain) this.gain.gain.value = value;
    }

    async attach(stream, volume) {
      if (this.closed || this.recorder || this.starting || !stream.getAudioTracks().length) return;
      this.setVolume(volume);
      this.starting = true;
      try {
        if (!await this.ready) throw Error();
        if (this.closed) return;
        const source = this.context.createMediaStreamSource(stream);
        this.gain = this.context.createGain();
        this.setVolume(this.volume);
        const destination = this.context.createMediaStreamDestination();
        source.connect(this.gain).connect(destination);
        const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"]
          .find(type => MediaRecorder.isTypeSupported(type));
        this.recorder = new MediaRecorder(destination.stream, mimeType ? {mimeType} : {});
        this.recorder.ondataavailable = event => {
          if (event.data.size) this.chunks.push(event.data);
        };
        this.recorder.onstop = () => this.complete();
        this.recorder.onerror = () => {
          this.codecError = true;
          this.stop();
        };
        this.startTime = new Date().toISOString();
        this.startTick = performance.now();
        this.recorder.start(1000);
        statusFor(this, "正在录制浏览器返听，挂断后自动保存。");
      } catch {
        this.closed = true;
        void this.context.close().catch(() => {});
        statusFor(this, "浏览器无法启动录音。");
      }
    }

    stop() {
      if (this.closed) return;
      this.closed = true;
      this.stopTick = performance.now();
      if (this.recorder?.state === "recording") {
        statusFor(this, "正在结束录音…");
        this.recorder.stop();
      } else if (!this.recorder) {
        statusFor(this, "本次未接收到可录制的浏览器返听。");
        void this.context.close().catch(() => {});
      }
    }

    complete() {
      this.finalized = true;
      void this.context.close().catch(() => {});
      const type = this.recorder.mimeType || this.chunks[0]?.type || "audio/webm";
      const blob = new Blob(this.chunks, {type});
      this.chunks = [];
      if (!blob.size) {
        statusFor(this, this.codecError ? "浏览器录音中断，未生成音频。" : "本次未生成录音。");
        return;
      }
      const extension = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
      const stamp = this.startTime.slice(0, 19).replace(/[-:]/g, "");
      void save({recorder: this, blob, started: this.startTime,
        duration: Math.max(1, Math.round((this.stopTick ?? performance.now()) - this.startTick)),
        filename: stamp + "-" + this.route + "." + extension, partial: this.codecError});
    }
  }

  void loadDefault();
  window.addEventListener("beforeunload", event => {
    if ((active?.recorder && !active.finalized) || saves > 0 || failures.size) {
      event.preventDefault();
      event.returnValue = "";
    }
  });

  return {
    begin(route) {
      if (!options.checked) {
        active = null;
        status.textContent = "";
        return null;
      }
      try {
        if (typeof MediaRecorder === "undefined") throw Error();
        active = new PlayoutRecorder(route);
        statusFor(active, "已选择录音，等待浏览器返听。");
        return active;
      } catch {
        active = null;
        status.textContent = "此浏览器无法录制返听。";
        return null;
      }
    },
  };
})();
