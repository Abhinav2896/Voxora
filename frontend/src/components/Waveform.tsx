import type { Ref } from "react";

// Unevenly spaced peaks keep the same contour as the call changes state.
const bars = Array.from({ length: 65 }, (_, i) => {
  const peak = (x: number, spread: number) => Math.exp(-(((i - x) / spread) ** 2));
  const shape =
    0.22 * peak(9, 3) +
    0.52 * peak(19, 4) +
    peak(30, 4.5) +
    0.78 * peak(40, 3.2) +
    0.38 * peak(51, 4.5);
  const accent = [19, 39, 41].includes(i);
  const amplitude =
    shape * (accent ? 1 : 0.77 + 0.19 * Math.cos(i * 1.91) + 0.12 * Math.sin(i * 0.97));
  // Map center bars to lower/mid vocal bands and outer bars to upper harmonics.
  const band = Math.min(7, Math.floor((Math.abs(i - 32) / 33) * 8));
  return { accent, amplitude, band, delay: -(i * 0.16 + Math.sin(i * 0.58) * 0.33) };
});

export default function Waveform({ state, elementRef }: { state: string; elementRef: Ref<HTMLDivElement> }) {
  const reactive = state === "recording" || state === "speaking";
  return (
    <div ref={elementRef} aria-hidden className={`wave ${state}`}>
      {bars.map(({ accent, amplitude, band, delay }, i) => {
        const gain = reactive ? `var(--b${band}, var(--mic-gain, 0))` : "0";
        return (
          <i
            key={i}
            className={accent ? "peak" : ""}
            style={{
              height: `calc(4% + ${amplitude * 86}% * ${gain})`,
              animationDelay: `${delay}s`,
              opacity: accent ? 1 : Math.min(1, 0.45 + amplitude * 1.4),
            }}
          />
        );
      })}
    </div>
  );
}
