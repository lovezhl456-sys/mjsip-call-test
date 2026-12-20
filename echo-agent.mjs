import { setTimeout as sleep } from "node:timers/promises";

const gateway = `http://127.0.0.1:${Number(process.argv[2] ?? 18088)}`;
const route = process.argv[3];
const sockets = new Map();

function attach(session) {
  const media = new URL(`/v1/sessions/${encodeURIComponent(session.id)}/media`, gateway);
  media.protocol = "ws:";
  const socket = new WebSocket(media);
  socket.binaryType = "arraybuffer";
  sockets.set(session.id, socket);
  let frames = 0;
  let voicedFrames = 0;
  socket.addEventListener("message", ({ data }) => {
    if (typeof data === "string") {
      const { type, reason, message } = JSON.parse(data);
      if (type === "error") console.error(session.id, reason ?? message);
      return;
    }
    const frame = Buffer.from(data);
    if (
      frame.length !== 348 || frame[0] !== 1 || frame[1] !== 1 ||
      frame[2] !== 1 || frame.readUInt32BE(20) !== 8000 ||
      frame.readUInt32BE(24) !== 320 || socket.readyState !== WebSocket.OPEN ||
      socket.bufferedAmount > 348 * 10
    ) return;
    for (let offset = 28; offset < frame.length; offset += 2) {
      if (Math.abs(frame.readInt16LE(offset)) >= 300) {
        voicedFrames++;
        break;
      }
    }
    frame[1] = 2;
    socket.send(frame);
    frames++;
  });
  socket.addEventListener("open", () => {
    console.log("接入", session.id, session.call_id, session.codec,
      `网关 RTP ${session.local_rtp_address} ↔ ${session.remote_rtp_address}`);
  });
  socket.addEventListener("close", () => {
    sockets.delete(session.id);
    console.log("断开", session.id, `回送帧=${frames} 有声帧=${voicedFrames}`);
  });
  socket.addEventListener("error", () => console.error("Agent WebSocket 连接错误", session.id));
}

let hadError = false;
for (;;) {
  try {
    const response = await fetch(`${gateway}/v1/sessions`, { signal: AbortSignal.timeout(1000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    for (const session of await response.json()) {
      if ((!route || session.called_number === route) && session.state === "active"
          && !session.media_client_attached && !sockets.has(session.id)) {
        attach(session);
      }
    }
    hadError = false;
  } catch (error) {
    if (!hadError) console.error("读取回声网关会话失败", error.message);
    hadError = true;
  }
  await sleep(200);
}
