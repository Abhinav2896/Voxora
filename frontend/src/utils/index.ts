import type { Workspace, Appointment, ScheduleSlot } from "../types/index";
export const slots = ["10 AM – 12 PM", "12 PM – 2 PM", "2 PM – 4 PM", "4 PM – 6 PM"];
export const times = ["10:00-12:00", "12:00-14:00", "14:00-16:00", "16:00-18:00"];
const zone = "Asia/Kolkata";
const calendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone: zone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export function day(offset = 0, now = Date.now()) {
  const date = new Date(calendar.format(now) + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
export function untilMidnight(now = Date.now()) {
  return Date.parse(day(1, now) + "T00:00:00+05:30") - now;
}
export function dateLabel(date: string) {
  return new Date(date + "T12:00:00+05:30").toLocaleDateString("en-US", {
    timeZone: zone,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
export function clock(time: number) {
  return new Date(time).toLocaleTimeString("en-US", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
  });
}
export function timestamp(time: number) {
  const date = new Date(time).toLocaleDateString("en-US", {
    timeZone: zone,
    month: "short",
    day: "numeric",
  });
  return `${date}, ${clock(time)}`;
}
export function preferredLabel(value?: string) {
  return value && (slots[times.indexOf(value)] ?? value);
}
export const duration = (s: number) =>
  [Math.floor(s / 60), s % 60].map((i) => String(i).padStart(2, "0")).join(":");
export const initials = (s: string) =>
  s
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2);
export const customer = (w: Workspace, id: string) => w.customers.find((c) => c.id === id)!;
export const visit = (w: Workspace, id: string) => w.appointments.find((a) => a.id === id)!;
export const callable = (a: Appointment) => !["Cancelled", "Do Not Call"].includes(a.status);
export const pending = (w: Workspace) =>
  w.appointments.filter((a) => a.status === "Pending" || a.status === "No Answer");
export const active = (w: Workspace) => w.appointments.filter((a) => a.status !== "Cancelled");
export function grid(w: Workspace, date = w.date): ScheduleSlot[] {
  return w.technicians.flatMap((_, tech) =>
    slots.map((_, slot) => ({
      slot,
      tech,
      visit:
        date === w.date ? active(w).find((a) => a.tech === tech && a.slot === slot) : undefined,
    })),
  );
}
export function stats(w: Workspace) {
  const latest = new Map<string, Workspace["calls"][number]>();
  for (const call of w.calls) {
    const prior = latest.get(call.appointmentId);
    if (!prior || call.started > prior.started) latest.set(call.appointmentId, call);
  }
  const outcome = (a: Appointment) =>
    a.status === "Pending" && latest.get(a.id)?.decision?.outcome === "Disconnected"
      ? "Disconnected"
      : a.status;
  const count = (s: string) => w.appointments.filter((a) => outcome(a) === s).length;
  const neverAttempted = w.appointments.filter((a) => a.status === "Pending" && !latest.has(a.id)).length;
  const disconnected = count("Disconnected");
  const followUp = count("Pending") - neverAttempted;
  const remaining = count("Pending") + disconnected;
  const total = w.appointments.length;
  return {
    total,
    remaining,
    neverAttempted,
    disconnected,
    followUp,
    completed: total - remaining,
    confirmed: count("Confirmed"),
    review: w.handoffs.filter((h) => !h.resolved).length,
    pending: pending(w).length,
    count,
  };
}
