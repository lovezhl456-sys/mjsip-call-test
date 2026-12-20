"use strict";

const CLIENT_PLAYOUT_TIMEOUT_MS = 35000;

class ClientPlayout {
  constructor(route) {
    this.route = route;
    this.id = `probe-${crypto.randomUUID().replaceAll("-", "")}`;
    this.endpoint = route === "9913" ? "live-probe-compat" : "live-probe";
    this.controller = new AbortController();
    this.events = [];
    this.cuts = new Map();
    this.markers = new Map();
    this.context = new AudioContext();
    this.ready = Promise.all([
      this.context.audioWorklet.addModule(new URL("client-playout-worklet.js", location.href)),
      this.context.resume(),
    ]);
  }

  attach(stream, onWait, onError) {
    // Chromium initializes remote WebRTC audio through a media element.
    this.receiver = new Audio();
    this.receiver.muted = true;
    this.receiver.srcObject = stream;
    void this.receiver.play().catch(onError);
    const source = this.context.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(this.context, "mjsip-client-playout", { outputChannelCount: [1] });
    this.destination = this.context.createMediaStreamDestination();
    this.node = node;
    source.connect(node).connect(this.destination);
    node.onprocessorerror = () => onError(new Error("9903 返听处理已中断，请重拨。"));
    node.port.onmessage = ({ data }) => {
      if (this.controller.signal.aborted) return;
      if (data.kind === "marker") {
        this.markers.set(data.code, Date.now());
        return;
      }
      const cut = this.cuts.get(data.sequence);
      if (!cut) return;
      if (data.kind === "blocked") {
        cut.blockedAt = Date.now();
        onWait(true);
      } else if (data.kind === "resumed") {
        cut.resumedAt = Date.now();
        if (data.sequence === this.cutSequence) onWait(false);
      }
    };
    void this.poll().catch(error => {
      if (!this.controller.signal.aborted) onError(error);
    });
    return this.destination.stream;
  }

  agentMarkerAt(event) {
    const heardAt = this.markers.get(8 + event.sequence % 8);
    return heardAt >= event.atMillis ? heardAt : null;
  }

  async poll() {
    const { signal } = this.controller;
    let cursor = 0;
    let unavailableSince = Date.now();
    while (!signal.aborted) {
      const response = await fetch(`./${this.endpoint}/${this.id}`, {
        cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
      }).catch(error => {
        if (signal.aborted) throw error;
        return null;
      });
      if (response?.ok) {
        unavailableSince = Date.now();
        for (const event of await response.json()) {
          if (event.sequence <= cursor) continue;
          cursor = event.sequence;
          this.events.push(event);
          if (this.events.length > 64) this.events.shift();
          if (event.kind === "interrupted") {
            this.cutSequence = event.sequence;
            const observedAt = Date.now();
            this.cuts.clear();
            this.cuts.set(event.sequence, { observedAt });
            this.node.port.postMessage({
              sequence: event.sequence, ageSeconds: Math.max(0, observedAt - event.atMillis) / 1000,
            });
          }
        }
      } else if (Date.now() - unavailableSince >= 2500) {
        throw new Error(`${this.route} 会话事件不可用，请检查网关和本地路由。`);
      }
      const active = this.cuts.get(this.cutSequence);
      if (active && !active.resumedAt && Date.now() - active.observedAt > CLIENT_PLAYOUT_TIMEOUT_MS) {
        throw new Error(`${this.route} 未收到新的播放边界，请重拨。`);
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }

  close() {
    this.controller.abort();
    this.node?.port.close();
    if (this.receiver) {
      this.receiver.pause();
      this.receiver.srcObject = null;
    }
    this.destination?.stream.getTracks().forEach(track => track.stop());
    void this.context.close().catch(() => {});
  }
}
