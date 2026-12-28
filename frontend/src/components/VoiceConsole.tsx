import Image from "next/image";
import { BRAND } from "@/config/branding";
import { config } from "@/config/env";
import { useState, useRef, useCallback, useEffect } from "react";
import {
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Grid3X3,
  Phone,
  PhoneOff,
  PhoneMissed,
  Send,
  AudioLines,
  MessageSquareText,
  Square,
  PhoneOutgoing,
} from "lucide-react";
import { Button, Card } from "./common";
import Waveform from "./Waveform";
import useMicrophone from "@/hooks/useMicrophone";
import useAudioPlayback from "@/hooks/useAudioPlayback";
import type useCallSession from "@/hooks/useCallSession";
import type { Customer } from "@/types/index";
import { callable, duration } from "@/utils/index";
import { samples } from "@/mocks/scenarios";
export default function VoiceConsole({
  session: s,
  c,
}: {
  session: ReturnType<typeof useCallSession>;
  c: Customer;
}) {
  const { a, call, active, busy, run, pad, toggle } = s;
  const [voice, mode] = useState(config.mocks),
    [muted, mute] = useState(false),
    [speaker, sound] = useState(true),
    [text, type] = useState("");
  const ringing = call?.phase === "Ringing",
    connected = active && !ringing;
  const wave = useRef<HTMLDivElement>(null);
  const autoTurn = useRef<string>("");
  const setLevel = useCallback((level: number, bands?: number[]) => {
    const el = wave.current;
    if (!el) return;
    const clamped = Math.max(0, Math.min(1, level));
    el.style.setProperty("--mic-gain", String(clamped));
    for (let i = 0; i < 8; i++) {
      const val = clamped === 0 ? 0 : Math.max(clamped * 0.55, bands?.[i] ?? clamped);
      el.style.setProperty(`--b${i}`, String(Math.min(1, val)));
    }
  }, []);
  const audio = useAudioPlayback(call, voice && speaker, setLevel);
  const micEnabled = connected && voice && !muted && !busy && !audio.speaking;
  const mic = useMicrophone(micEnabled, setLevel);
  const lastAssistant = call?.messages
    .slice()
    .reverse()
    .find((m) => m.role === BRAND.name);
  const turnKey = call?.id && lastAssistant ? `${call.id}:${lastAssistant.time}` : "";

  // Auto-start hands-free listening in Voice Mode once Voxora finishes speaking in Details phase.
  useEffect(() => {
    if (!connected || !voice || call?.phase !== "Details") {
      autoTurn.current = "";
      return;
    }
    if (!micEnabled || mic.recording || mic.asking || mic.error || s.error) return;
    if (!turnKey || autoTurn.current === turnKey) return;
    autoTurn.current = turnKey;
    void mic.start(config.mocks ? undefined : s.deliver, !config.mocks);
  }, [connected, voice, call?.phase, micEnabled, mic, turnKey, s.deliver, s.error]);

  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (!active) {
      type("");
      mute(false);
    }
  }
  const state = busy
    ? "processing"
    : ringing
      ? "ringing"
      : !active
        ? "idle"
        : mic.recording && mic.speaking
          ? "recording"
          : audio.speaking
            ? config.mocks
              ? "speaking-synthetic"
              : "speaking"
            : "listening";
  const status = busy
    ? "Processing…"
    : ringing
      ? "Ringing…"
      : mic.recording && mic.speaking
        ? "Customer speaking"
        : mic.recording
          ? "Listening…"
          : audio.speaking
            ? "Assistant speaking"
            : connected
              ? "Connected"
              : call?.decision?.outcome || "Ready to call";
  const prompt = !active
    ? call?.decision?.reason ||
      (callable(a)
        ? "Start a simulated call to confirm tomorrow’s service visit."
        : "This appointment is not available for calls.")
    : ringing
      ? "Answer as the customer or simulate a missed call."
      : call?.phase === "Keypad" && call.messages.length === 2
        ? "Press 1 to confirm, 2 to cancel, or 3 to reschedule."
        : call?.messages.filter((m) => m.role === BRAND.name).at(-1)?.text;
  function send(value: string) {
    if (!busy && value.trim()) {
      void run({ kind: "message", value });
      type("");
    }
  }
  return (
    <Card className="console">
      <div className="modes">
        <button aria-pressed={voice} onClick={() => mode(true)}>
          <AudioLines />
          Voice Mode
        </button>
        <button aria-pressed={!voice} onClick={() => mode(false)}>
          <MessageSquareText />
          Text Mode
        </button>
      </div>
      <div className="voice-stage">
        <div className="assistant">
          <Image src={BRAND.logo} width={29} height={27} alt="" unoptimized />
          {BRAND.name} <span>Voice Assistant</span>
        </div>
        <Waveform state={state} elementRef={wave} />
        <div className="call-status" role="status">
          {status}
        </div>
        <p>
          {c.name} · {c.language}
        </p>
        <div className="session-meta">
          <div className="timer">{duration(s.seconds)}</div>
          <div className="agent-indicator">
            {call?.agents.find((s) => s.status === "Active")?.name ||
              (call?.decision ? "Session ended" : "Calling Agent")}
          </div>
        </div>
      </div>
      <p className="prompt">{prompt}</p>
      {(audio.error || s.error) && (
        <p className="error" role="alert">
          {s.error || audio.error}
        </p>
      )}
      {!active ? (
        <div className="stack items-center">
          <Button className="primary large" disabled={busy || !callable(a)} onClick={() => run()}>
            <PhoneOutgoing />
            Start Call
          </Button>
          {call?.decision && (
            <button className="link" onClick={() => s.show(true)}>
              View summary
            </button>
          )}
        </div>
      ) : ringing ? (
        <div className="stack items-center">
          <Button disabled={busy} className="primary" onClick={() => run({ kind: "answer" })}>
            <Phone />
            Answer Simulated Call
          </Button>
          <Button disabled={busy} onClick={() => run({ kind: "unanswered" })}>
            <PhoneMissed />
            Simulate No Answer
          </Button>
        </div>
      ) : null}
      {connected && (
        <>
          <div className="controls">
            {[
              {
                label: muted ? "Unmute" : "Mute",
                icon: muted ? MicOff : Mic,
                pressed: muted,
                click: () => mute(!muted),
              },
              {
                label: "Speaker",
                icon: speaker ? Volume2 : VolumeX,
                pressed: speaker,
                click: () => sound(!speaker),
              },
              { label: "Keypad", icon: Grid3X3, pressed: pad, click: () => toggle(!pad) },
            ].map(({ label, icon: Icon, pressed, click }) => (
              <button key={label} aria-pressed={pressed} onClick={click}>
                <span>
                  <Icon />
                </span>
                {label}
              </button>
            ))}
            <button disabled={busy} onClick={() => run({ kind: "end" })}>
              <span>
                <PhoneOff />
              </span>
              End Call
            </button>
          </div>
          <div className="response-area">
            {pad && (
              <div className="keypad">
                {"123456789*0#".split("").map((k) => (
                  <Button disabled={busy} key={k} onClick={() => run({ kind: "keypad", value: k })}>
                    {k}
                  </Button>
                ))}
              </div>
            )}
            {voice && call?.phase === "Details" ? (
              <div className="voice-input">
                <Button
                  disabled={busy || muted || mic.asking || audio.speaking}
                  onClick={() =>
                    mic.recording
                      ? mic.stop(true)
                      : void mic.start(config.mocks ? undefined : s.deliver, !config.mocks)
                  }
                >
                  {mic.recording ? (
                    <>
                      <Square />
                      Stop &amp; send
                    </>
                  ) : (
                    <>
                      <Mic />
                      {mic.asking ? "Allow microphone access" : "Start speaking"}
                    </>
                  )}
                </Button>
                <p>
                  {mic.error ||
                    (config.mocks
                      ? "Local microphone preview."
                      : mic.recording
                        ? "Speak freely — sends automatically when you pause, or click Stop & send."
                        : "Click Start speaking to reply in English, Hindi or Hinglish.")}
                </p>
                <button className="link" onClick={() => mode(false)}>
                  Use Text Mode
                </button>
                {config.mocks && <h3>Sample voice simulation</h3>}
                <div className="flex flex-wrap gap-2 justify-center">
                  {config.mocks &&
                    samples.map((t, i) => {
                      const sample = i === 0 ? `${c.appliance} is not working` : t;
                      return (
                        <Button key={t} disabled={busy} onClick={() => send(sample)}>
                          {sample}
                        </Button>
                      );
                    })}
                </div>
              </div>
            ) : !voice ? (
              <div className="message-input">
                <textarea
                  value={text}
                  onChange={(e) => type(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      send(text);
                    }
                  }}
                  aria-label="Customer response"
                  placeholder="Reply in English, Hindi or Hinglish…"
                />
                <Button
                  aria-label="Send message"
                  className="primary icon"
                  disabled={!text.trim() || busy}
                  onClick={() => send(text)}
                >
                  <Send />
                </Button>
              </div>
            ) : null}
          </div>
        </>
      )}
      {ringing && (
        <button
          className="link text-red-700 mx-auto"
          disabled={busy}
          onClick={() => run({ kind: "end" })}
        >
          End Call
        </button>
      )}
    </Card>
  );
}
