import { config } from "@/config/env";
import type { SessionResult } from "@/types/index";

export function streamUrl(id: string) {
  return `${config.ws.replace(/\/$/, "")}/api/v1/calls/${encodeURIComponent(id)}/stream`;
}

type VoiceControl =
  | { type: "speak" }
  | { type: "utterance.start"; mime: string; command_id: string };

function exchange<T>(
  id: string,
  control: VoiceControl,
  signal: AbortSignal,
  handle: (kind: string, payload: unknown, audio: Blob | undefined) => { value: T } | undefined,
  recording?: ArrayBuffer,
) {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const socket = new WebSocket(streamUrl(id));
    let sequence = 0;
    let bytes: Blob | undefined;
    let done = false;
    const abort = () => finish(signal.reason);
    const timer = window.setTimeout(() => finish(new Error("Voice connection timed out.")), 90_000);
    function finish(error: unknown, result?: { value: T }) {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      socket.close();
      if (result) resolve(result.value);
      else reject(error);
    }
    signal.addEventListener("abort", abort, { once: true });
    socket.onopen = () => {
      socket.send(JSON.stringify(control));
      if (recording) {
        socket.send(recording);
        socket.send(JSON.stringify({ type: "utterance.end" }));
      }
    };
    socket.onmessage = ({ data }) => {
      if (data instanceof Blob) {
        bytes = data;
        return;
      }
      try {
        const event = JSON.parse(data);
        if (event.call_id !== id || event.sequence !== sequence + 1)
          throw new Error("Voice events out of order.");
        sequence = event.sequence;
        if (event.type === "error")
          throw new Error(event.payload.message || "Voice request failed.");
        const result = handle(event.type, event.payload, bytes);
        if (result) finish(undefined, result);
      } catch (error) {
        finish(error);
      }
    };
    socket.onerror = () => finish(new Error("Voice connection unavailable. Use Text Mode."));
    socket.onclose = () =>
      finish(new Error("Voice connection closed. Check the transcript before retrying."));
  });
}

export async function submitUtterance(id: string, recording: Blob, signal: AbortSignal) {
  return exchange<SessionResult>(
    id,
    { type: "utterance.start", mime: recording.type, command_id: crypto.randomUUID() },
    signal,
    (type, payload) =>
      type === "call.updated" || type === "call.completed"
        ? { value: payload as SessionResult }
        : undefined,
    await recording.arrayBuffer(),
  );
}

export function requestSpeech(id: string, signal: AbortSignal) {
  return exchange<Blob | undefined>(id, { type: "speak" }, signal, (type, _, audio) =>
    type === "audio.end" ? { value: audio && new Blob([audio], { type: "audio/wav" }) } : undefined,
  );
}
