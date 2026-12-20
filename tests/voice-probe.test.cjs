const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const source = readFileSync(join(__dirname, "../site/probe.js"), "utf8");

function replay(timeline, heardMarkers = {}, timeoutMs = 35000) {
  const events = [];
  let now = 0;
  let next = 0;
  function advance(milliseconds) {
    now += milliseconds;
    while (next < timeline.length && timeline[next][0] <= now) {
      const [atMillis, kind, delegationId] = timeline[next++];
      events.push({ sequence: next, kind, delegationId, atMillis });
    }
  }
  const VoiceProbe = runInNewContext(source + "\nVoiceProbe;", {
    performance: { now: () => now },
    setTimeout(callback, delay) {
      advance(delay);
      callback();
    },
  });
  const probe = Object.create(VoiceProbe.prototype);
  probe.controller = new AbortController();
  probe.route = "9903";
  probe.steps = [{ title: "核对订单" }];
  probe.postAudio = async () => advance(200);
  probe.playout = {
    timeoutMs,
    events,
    agentMarkerAt(marker) {
      const heardAt = heardMarkers[marker.delegationId];
      return heardAt <= now && heardAt >= marker.atMillis ? heardAt : null;
    },
  };
  advance(0);
  return probe;
}

test("a second delegation replaces the first while waiting for its marker", async () => {
  const probe = replay([
    [100, "delegated", "first"],
    [245, "delegated", "replacement"],
    [290, "agent_marker", "replacement"],
    [335, "audio_sent", "replacement"],
  ], { replacement: 380 });
  const audio = await probe.playbackClientRound(0);
  assert.equal(audio.delegationId, "replacement");
  assert.equal(audio.heardAt, 380);
});

test("a single delegation still requires its browser playback marker", async () => {
  const probe = replay([
    [100, "delegated", "single"],
    [245, "agent_marker", "single"],
    [290, "audio_sent", "single"],
  ], { single: 335 });
  const audio = await probe.playbackClientRound(0);
  assert.equal(audio.delegationId, "single");
  assert.equal(audio.heardAt, 335);
});

test("playback from a superseded delegation cannot satisfy the new one", async () => {
  const probe = replay([
    [100, "delegated", "first"],
    [245, "delegated", "replacement"],
    [290, "agent_marker", "first"],
    [335, "audio_sent", "first"],
  ], { first: 380 });
  await assert.rejects(probe.playbackClientRound(0), /事件超时 · agent_marker/);
});

test("gateway playback events cannot substitute for the browser marker", async () => {
  const probe = replay([
    [100, "delegated", "first"],
    [245, "delegated", "replacement"],
    [290, "agent_marker", "replacement"],
    [335, "audio_sent", "replacement"],
  ]);
  await assert.rejects(probe.playbackClientRound(0), /浏览器未收到本轮 Agent 的播放边界/);
});

test("failure on the latest delegation still fails the round", async () => {
  const probe = replay([
    [100, "delegated", "first"],
    [245, "delegated", "replacement"],
    [290, "missing_transcript", "replacement"],
  ]);
  await assert.rejects(probe.playbackClientRound(0), /新委派缺少本轮转写/);
});

test("an explicitly selected interruption stays tied to its delegation", async () => {
  const probe = replay([
    [0, "delegated", "selected"],
    [45, "delegated", "other"],
    [90, "agent_marker", "other"],
    [135, "audio_sent", "other"],
  ], { other: 180 });
  await assert.rejects(probe.clientAudio(probe.playout.events[0]), /事件超时 · agent_marker/);
});

test("each playout controls its own browser playback deadline", async () => {
  const timeline = [[100, "delegated", "current"], [250, "agent_marker", "current"], [310, "audio_sent", "current"]];
  const markers = { current: 1500 };
  await assert.rejects(replay(timeline, markers, 300).playbackClientRound(0), /播放边界/);
  const heard = await replay(timeline, markers, 2000).playbackClientRound(0);
  assert.equal(heard.heardAt, 1500);
});
