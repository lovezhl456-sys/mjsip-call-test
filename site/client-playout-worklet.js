"use strict";

class ClientPlayoutProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // One analysis window gives us a chance to remove the boundary tone before playing it.
    this.input = new Float32Array(Math.round(sampleRate / 50));
    this.output = new Float32Array(this.input.length);
    this.position = 0;
    this.coefficients = new Float64Array([900, 1050, 1200, 1350, 1750, 1900, 2050, 2200]
      .map(frequency => 2 * Math.cos(2 * Math.PI * frequency / sampleRate)));
    this.seen = new Float64Array(16).fill(-Infinity);
    this.lastCode = -1;
    this.markerRun = 0;
    this.cut = null;
    this.port.onmessage = ({ data }) => {
      const key = data.sequence % 8;
      if (this.seen[key] >= currentTime - data.ageSeconds - 0.08) {
        this.cut = null;
        this.port.postMessage({ sequence: data.sequence, kind: "resumed" });
        return;
      }
      this.cut = { sequence: data.sequence, key };
      this.port.postMessage({ sequence: data.sequence, kind: "blocked" });
    };
  }

  frequency(from, end, energy) {
    for (let i = from; i < end; i++) {
      const coefficient = this.coefficients[i];
      let previous = 0;
      let before = 0;
      for (const sample of this.input) {
        const next = sample + coefficient * previous - before;
        before = previous;
        previous = next;
      }
      const power = previous * previous + before * before - coefficient * previous * before;
      if (2 * power > 0.28 * energy * this.input.length) return i;
    }
    return -1;
  }

  classify() {
    let energy = 0;
    for (const sample of this.input) energy += sample * sample;
    if (energy < 0.001 * this.input.length) return -1;
    const low = this.frequency(0, 4, energy);
    if (low < 0) return -1;
    const high = this.frequency(4, 8, energy);
    return high < 0 ? -1 : (high - 4) * 4 + low;
  }

  completeWindow() {
    const code = this.classify();
    const markerEnded = this.markerRun >= 2 && code !== this.lastCode;
    if (markerEnded) {
      this.seen[this.lastCode] = currentTime;
      this.port.postMessage({ kind: "marker", code: this.lastCode });
      if (this.cut?.key === this.lastCode) {
        this.port.postMessage({ sequence: this.cut.sequence, kind: "resumed" });
        this.cut = null;
      }
    }
    if (code >= 0 || markerEnded || this.cut) {
      this.output.fill(0);
    } else {
      this.output.set(this.input);
    }
    this.markerRun = code < 0 ? 0 : code === this.lastCode ? this.markerRun + 1 : 1;
    this.lastCode = code;
  }

  process(inputs, outputs) {
    const input = inputs[0]?.[0];
    const output = outputs[0][0];
    for (let i = 0; i < output.length; i++) {
      output[i] = this.cut ? 0 : this.output[this.position];
      this.input[this.position++] = input?.[i] ?? 0;
      if (this.position === this.input.length) {
        this.completeWindow();
        this.position = 0;
      }
    }
    return true;
  }
}

registerProcessor("mjsip-client-playout", ClientPlayoutProcessor);
