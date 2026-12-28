import { BRAND } from "../config/branding";
import { config } from "../config/env";
import { requestSpeech } from "../services/voiceService";
import { useEffect, useState } from "react";
import type { CallSession } from "../types/index";

export type AudioLevelCallback = (level: number, bands?: number[]) => void;

export function sampleAudio(analyser: AnalyserNode, timeData: Float32Array<ArrayBuffer>, freqData: Uint8Array<ArrayBuffer>) {
  analyser.getFloatTimeDomainData(timeData);
  const rms = Math.sqrt(timeData.reduce((total, v) => total + v * v, 0) / timeData.length);
  const level = Math.min(1, rms * 8.5);
  analyser.getByteFrequencyData(freqData);
  const bands: number[] = [];
  // Voice energy is concentrated in the lower 48 bins of a 128-bin FFT (0–~8 kHz).
  const usable = Math.min(48, freqData.length);
  const step = Math.max(1, Math.floor(usable / 8));
  for (let b = 0; b < 8; b++) {
    let sum = 0;
    for (let k = 0; k < step; k++) sum += freqData[b * step + k] ?? 0;
    const energy = sum / (step * 255);
    bands.push(Math.min(1, energy * 1.45));
  }
  return { rms, level, bands };
}

export default function useAudioPlayback(
  call: CallSession | undefined,
  enabled: boolean,
  onLevel?: AudioLevelCallback,
) {
  const [doneKey, setDoneKey] = useState("");
  const [error, fail] = useState("");
  const last = call?.messages
    .slice()
    .reverse()
    .find((message) => message.role === BRAND.name);
  const callId = call?.id;
  const lastText = last?.text;
  const lastTime = last?.time;
  const messageKey = callId && lastText ? `${callId}:${lastTime}` : "";

  useEffect(() => {
    if (!enabled || !lastText || !callId || !messageKey) return;
    let active = true;
    const abort = new AbortController();
    let objectUrl: string | undefined;
    let player: HTMLAudioElement | undefined;
    let ctx: AudioContext | undefined;
    let frame = 0;
    const stopMeter = () => {
      cancelAnimationFrame(frame);
      onLevel?.(0);
    };
    const finish = () => {
      if (!active) return;
      stopMeter();
      setDoneKey(messageKey);
    };
    const unavailable = () => {
      if (!active) return;
      stopMeter();
      setDoneKey(messageKey);
      fail("Audio playback unavailable. Follow the live transcript.");
    };
    if (config.mocks) {
      if (window.speechSynthesis) {
        const speech = new SpeechSynthesisUtterance(lastText);
        speech.lang = "en-IN";
        speech.onend = finish;
        speech.onerror = unavailable;
        window.speechSynthesis.speak(speech);
      } else {
        unavailable();
      }
    } else {
      void Promise.resolve()
        .then(async () => {
          if (!active) return;
          const blob = await requestSpeech(callId, abort.signal);
          if (!active) return;
          if (!blob) {
            finish();
            return;
          }
          objectUrl = URL.createObjectURL(blob);
          player = new Audio(objectUrl);
          player.onended = finish;
          player.onerror = unavailable;
          if (onLevel) {
            try {
              ctx = new AudioContext();
              const analyser = ctx.createAnalyser();
              analyser.fftSize = 256;
              analyser.smoothingTimeConstant = 0.72;
              const source = ctx.createMediaElementSource(player);
              source.connect(analyser);
              analyser.connect(ctx.destination);
              if (ctx.state === "suspended") await ctx.resume();
              const timeData = new Float32Array(analyser.fftSize);
              const freqData = new Uint8Array(analyser.frequencyBinCount);
              const draw = () => {
                if (!active || !player || player.paused || player.ended) return;
                const { level, bands } = sampleAudio(analyser, timeData, freqData);
                onLevel(level, bands);
                frame = requestAnimationFrame(draw);
              };
              player.onplay = () => {
                if (active) draw();
              };
            } catch {
              /* Fallback: still play the audio even if Web Audio metering is unavailable. */
              void ctx?.close();
              ctx = undefined;
            }
          }
          await player.play();
        })
        .catch(unavailable);
    }
    return () => {
      active = false;
      abort.abort();
      cancelAnimationFrame(frame);
      onLevel?.(0);
      player?.pause();
      void ctx?.close();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (config.mocks) window.speechSynthesis?.cancel();
      fail("");
    };
  }, [callId, lastText, lastTime, messageKey, enabled, onLevel]);

  const speaking = enabled && !!messageKey && doneKey !== messageKey;
  return { speaking, error: enabled ? error : "" };
}
