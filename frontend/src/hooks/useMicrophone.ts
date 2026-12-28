import { useState, useEffect, useRef, useCallback } from "react";
import { sampleAudio, type AudioLevelCallback } from "./useAudioPlayback";

const SPEECH_START_RMS = 0.025;
const SPEECH_CONTINUE_RMS = 0.016;
const SPEECH_MIN_MS = 180;
const SILENCE_SUBMIT_MS = 1500;

export default function useMicrophone(enabled: boolean, onLevel: AudioLevelCallback) {
  const [recording, set] = useState(false),
    [speaking, setSpeaking] = useState(false),
    [error, fail] = useState(""),
    [asking, ask] = useState(false);
  const cleanup = useRef<(submit?: boolean) => void>(() => {}),
    generation = useRef(0),
    pending = useRef(false);
  const stop = useCallback(
    (submit = false) => {
      generation.current++;
      pending.current = false;
      cleanup.current(submit);
      cleanup.current = () => {};
      set(false);
      setSpeaking(false);
      ask(false);
      onLevel(0);
    },
    [onLevel],
  );
  useEffect(() => {
    if (enabled) return () => stop();
  }, [enabled, stop]);
  const start = useCallback(
    async (deliver?: (blob: Blob) => void, autoSubmit = false) => {
      if (pending.current || recording || !enabled) return;
      pending.current = true;
      const id = ++generation.current;
      ask(true);
      fail("");
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const release = () => stream.getTracks().forEach((t) => t.stop());
        if (generation.current !== id) {
          release();
          return;
        }
        cleanup.current = release;
        const ctx = new AudioContext(),
          analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.72;
        if (ctx.state === "suspended") await ctx.resume();
        let frame = 0;
        let recorder: MediaRecorder | undefined;
        const chunks: Blob[] = [];
        let timer: ReturnType<typeof setTimeout> | undefined;
        let speechAccumMs = 0;
        let heardSpeech = false;
        let lastVoiceAt = 0;
        let lastTick = performance.now();
        let currentlySpeaking = false;
        cleanup.current = (submit) => {
          cancelAnimationFrame(frame);
          clearTimeout(timer);
          if (recorder && recorder.state !== "inactive") {
            const activeRecorder = recorder;
            if (submit && deliver) {
              stream.getAudioTracks().forEach((track) => {
                track.onended = null;
              });
              const actualMime = activeRecorder.mimeType;
              const releaseTimer = setTimeout(release, 500);
              activeRecorder.onstop = () => {
                clearTimeout(releaseTimer);
                release();
                if (generation.current !== id + 1) return;
                const audio = new Blob(chunks, { type: chunks[0]?.type || actualMime });
                if (audio.size) deliver(audio);
                else fail("No audio captured. Try again or use Text Mode.");
              };
            } else {
              activeRecorder.ondataavailable = null;
            }
            activeRecorder.stop();
            if (submit && deliver) {
              void ctx.close();
              return;
            }
          }
          stream.getAudioTracks().forEach((track) => {
            track.onended = null;
          });
          release();
          void ctx.close();
        };
        ctx.createMediaStreamSource(stream).connect(analyser);
        const timeData = new Float32Array(analyser.fftSize);
        const freqData = new Uint8Array(analyser.frequencyBinCount);
        function draw() {
          const now = performance.now();
          const dt = Math.min(100, now - lastTick);
          lastTick = now;
          const { rms, level, bands } = sampleAudio(analyser, timeData, freqData);
          const above = rms >= (currentlySpeaking ? SPEECH_CONTINUE_RMS : SPEECH_START_RMS);
          if (above) {
            speechAccumMs += dt;
            lastVoiceAt = now;
            if (speechAccumMs >= SPEECH_MIN_MS) heardSpeech = true;
            if (!currentlySpeaking) {
              currentlySpeaking = true;
              setSpeaking(true);
            }
            onLevel(level, bands);
          } else {
            if (currentlySpeaking && now - lastVoiceAt > 240) {
              currentlySpeaking = false;
              setSpeaking(false);
            }
            onLevel(0);
            if (autoSubmit && deliver && heardSpeech && now - lastVoiceAt >= SILENCE_SUBMIT_MS) {
              stop(true);
              return;
            }
          }
          frame = requestAnimationFrame(draw);
        }
        draw();
        if (deliver) {
          if (typeof MediaRecorder === "undefined") throw new Error("Unsupported recording");
          const mimeType = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"].find(
            (type) => MediaRecorder.isTypeSupported(type),
          );
          recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
          recorder.ondataavailable = (event) => {
            if (event.data.size) chunks.push(event.data);
          };
          recorder.start(250);
          timer = setTimeout(() => stop(heardSpeech || !autoSubmit), 29_000);
        }
        stream.getAudioTracks().forEach((track) => {
          track.onended = () => stop();
        });
        set(true);
        ask(false);
        pending.current = false;
      } catch {
        if (generation.current === id) {
          stop();
          fail("Microphone access denied or unavailable. Allow access or use Text Mode.");
        }
      }
    },
    [enabled, onLevel, recording, stop],
  );
  return { start, stop, recording, speaking, error, asking };
}
