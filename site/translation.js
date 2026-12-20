"use strict";

const TRANSLATION_LANGUAGES = new Map([
  ["zh", "中文"], ["en", "英语"], ["ja", "日语"], ["ko", "韩语"],
  ["de", "德语"], ["fr", "法语"], ["es", "西班牙语"], ["ru", "俄语"],
  ["it", "意大利语"], ["pt", "葡萄牙语"], ["tr", "土耳其语"], ["el", "希腊语"],
  ["id", "印尼语"], ["ms", "马来语"],
]);

class TranslationCaptions {
  constructor(source, target) {
    this.source = source;
    this.target = target;
    this.sourceName = TRANSLATION_LANGUAGES.get(source);
    this.targetName = TRANSLATION_LANGUAGES.get(target);
    document.getElementById("translation-heading").textContent =
      this.sourceName + " → " + this.targetName + "字幕";
    this.id = "probe-" + crypto.randomUUID().replaceAll("-", "");
    this.list = document.getElementById("translation-captions");
    this.status = document.getElementById("translation-status");
    this.list.replaceChildren();
    this.status.textContent = "等待通话接通";
    this.controller = new AbortController();
    this.captions = [];
  }

  start() {
    this.status.textContent = this.hint();
    void this.refresh();
  }

  hint() {
    return "请说" + this.sourceName + "，字幕会随通话更新。";
  }

  async refresh() {
    const signal = this.controller.signal;
    try {
      const response = await fetch("translation/" + this.id, { signal, cache: "no-store" });
      if (!response.ok) throw new Error("字幕服务不可用");
      const captions = await response.json();
      if (signal.aborted) return;
      if (JSON.stringify(captions) !== JSON.stringify(this.captions)) {
        this.captions = captions;
        this.render();
      }
      this.status.textContent = captions.length ? "实时字幕" : this.hint();
    } catch {
      if (!signal.aborted) this.status.textContent = "正在重试字幕连接…";
    } finally {
      if (!signal.aborted) this.timer = setTimeout(() => void this.refresh(), 350);
    }
  }

  hasFinalPair() {
    const sources = new Set(this.captions.filter(caption => caption.kind === "source" && caption.complete)
      .map(caption => caption.sourceTurn));
    return this.captions.some(caption => caption.kind === "translation" && caption.complete
      && sources.has(caption.sourceTurn));
  }

  render() {
    const turns = new Map();
    for (const caption of this.captions) {
      const turn = caption.sourceTurn || caption.runId;
      if (!turns.has(turn)) turns.set(turn, { source: [], translation: [] });
      turns.get(turn)[caption.kind]?.push(caption);
    }
    this.list.replaceChildren(...[...turns.values()].slice(-8).reverse().map(turn => {
      const row = document.createElement("li");
      row.className = "translation-turn";
      for (const [kind, label, lang] of [
        ["source", "原文 · " + this.sourceName, this.source],
        ["translation", "译文 · " + this.targetName, this.target],
      ]) {
        const column = document.createElement("div");
        const heading = document.createElement("strong");
        heading.textContent = label;
        column.append(heading);
        for (const caption of turn[kind]) {
          const paragraph = document.createElement("p");
          paragraph.lang = lang;
          paragraph.dataset.partial = String(!caption.complete);
          paragraph.textContent = caption.text;
          column.append(paragraph);
        }
        row.append(column);
      }
      return row;
    }));
  }

  close() {
    this.controller.abort();
    clearTimeout(this.timer);
    this.status.textContent = this.captions.length ? "本次通话字幕" : "本次通话暂无字幕";
  }
}
