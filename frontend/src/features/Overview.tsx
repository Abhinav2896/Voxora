"use client";

import {
  ArrowRight,
  CalendarDays,
  CalendarCheck,
  Clock3,
  Headset,
  PhoneOutgoing,
  Radio,
  ChevronRight,
  Users,
  Check,
  CalendarClock,
  PhoneMissed,
  X,
  UserRoundCheck,
} from "lucide-react";
import { useStore } from "@/store/Workspace";
import { active, customer, stats, grid, slots, visit, timestamp } from "@/utils/index";
import {
  Avatar,
  Badge,
  Button,
  CallButton,
  Card,
  Empty,
  Heading,
  Photo,
  Table,
} from "@/components/common";
function Metrics() {
  const { w } = useStore(),
    s = stats(w);
  const cards = [
    {
      label: "Total Appointments",
      v: s.total,
      icon: CalendarDays,
      note: `${active(w).length} scheduled for tomorrow`,
    },
    {
      label: "Confirmed Visits",
      v: s.confirmed,
      icon: CalendarCheck,
      note: `${Math.round((s.confirmed / Math.max(1, s.total)) * 100)}% of total appointments`,
    },
    {
      label: "Pending Confirmation",
      v: s.pending,
      icon: Clock3,
      note: `${s.neverAttempted} not called · ${s.count("No Answer")} no answer${s.disconnected ? ` · ${s.disconnected} disconnected` : ""}${s.followUp ? ` · ${s.followUp} follow-up` : ""}`,
    },
    {
      label: "Human Review",
      v: s.review,
      icon: Headset,
      note: s.review ? "Requires attention" : "No open cases",
    },
  ];
  return (
    <div className="metrics">
      {cards.map(({ label, v, icon: Icon, note }) => (
        <Card key={label}>
          <div className="metric-label">{label}</div>
          <span className="metric-icon">
            <Icon />
          </span>
          <strong>{v}</strong>
          <p>{note}</p>
        </Card>
      ))}
    </div>
  );
}
function Progress() {
  const { w } = useStore(),
    s = stats(w);
  const parts = [
    ["Confirmed", "#1b7962"],
    ["Rescheduled", "#7299c5"],
    ["Cancelled", "#d88378"],
    ["No Answer", "#d3ad68"],
    ["Human Review", "#ab8374"],
    ["Do Not Call", "#746d69"],
    ["Disconnected", "#d3ad68"],
    ["Pending", "#e9ebe5"],
  ].filter(([k]) => !["Do Not Call", "Disconnected"].includes(k) || s.count(k));
  return (
    <Card
      className="progress"
      title={
        <>
          <Radio />
          Campaign Progress
        </>
      }
      action={
        <div className="completion">
          <b>
            {s.completed} of {s.total}
          </b>{" "}
          calls completed <span>{Math.round((100 * s.completed) / Math.max(1, s.total))}%</span> {s.remaining}{" "}
          remaining
        </div>
      }
    >
      <div className="bar">
        {parts.map(
          ([k, color]) =>
            s.count(k) > 0 && (
              <div
                key={k}
                title={`${k}: ${s.count(k)}`}
                style={{ backgroundColor: color, flex: s.count(k) }}
                className={k}
              />
            ),
        )}
      </div>
      <div className="legend">
        {parts.map(([k, color]) => (
          <span key={k}>
            <i style={{ backgroundColor: color }} />
            {k === "Pending"
              ? "Remaining"
              : k === "No Answer"
                ? "No answer"
                : k === "Human Review"
                  ? "Human review"
                  : k}{" "}
            <b>{s.count(k)}</b>
          </span>
        ))}
      </div>
    </Card>
  );
}
function AppointmentsPreview() {
  const { w, go, open } = useStore();
  const rows = active(w).sort((a, b) => a.slot - b.slot);
  return (
    <Card
      className="preview"
      title={
        <>
          Tomorrow’s Appointments <span className="count">{rows.length}</span>
        </>
      }
      action={
        <button
          className="link"
          aria-label="View all appointments"
          onClick={() => go("Appointments")}
        >
          View all <ArrowRight />
        </button>
      }
    >
      {rows.length ? (
        <Table heads={["Customer", "Appliance", "Time slot", "Technician", "Status", "Call"]}>
          {rows.slice(0, 8).map((a) => {
            const c = customer(w, a.customerId),
              [first, last] = w.technicians[a.tech].name.split(" ");
            return (
              <tr key={a.id}>
                <td>
                  <button
                    className="person"
                    onClick={() => open({ type: "appointment", id: a.id })}
                  >
                    <Avatar c={c} />
                    <span>
                      {c.name}
                      <small>
                        {c.locality}, {c.city}
                      </small>
                    </span>
                  </button>
                </td>
                <td>{c.appliance}</td>
                <td>{slots[a.slot]}</td>
                <td>
                  {first} {last[0]}.
                </td>
                <td>
                  <Badge s={a.status} />
                </td>
                <td>
                  <CallButton a={a} />
                </td>
              </tr>
            );
          })}
        </Table>
      ) : (
        <Empty>No upcoming visits</Empty>
      )}
    </Card>
  );
}
function Capacity() {
  const { w, go } = useStore();
  const schedule = grid(w);
  return (
    <Card
      className="capacity"
      title="Technician Availability"
      action={
        <button aria-label="Open schedule" className="link" onClick={() => go("Schedule")}>
          <ArrowRight />
        </button>
      }
    >
      {w.technicians.map((t, i) => {
        const jobs = schedule.filter((s) => s.tech === i && s.visit).length;
        return (
          <div className="tech" key={t.id}>
            <Photo i={i} />
            <div>
              <b>{t.name}</b>
              <small>
                {jobs} assigned <span>·</span> {4 - jobs} open
              </small>
            </div>
            <div className="blocks" aria-label={`${jobs} of 4 slots assigned`}>
              {slots.map((_, j) => (
                <i key={j} className={j < jobs ? "filled" : ""} />
              ))}
            </div>
          </div>
        );
      })}
      <button className="waiting" onClick={() => go("Schedule")}>
        <Users />
        Waiting list <b>{w.waiting.length} customers</b>
        <ChevronRight />
      </button>
    </Card>
  );
}
function Activity() {
  const { w, open, go } = useStore();
  return (
    <Card
      className="activity"
      title="Recent Activity"
      action={
        <button className="link" aria-label="View call history" onClick={() => go("Call Logs")}>
          <ArrowRight />
        </button>
      }
    >
      {!w.calls.length && <Empty>No calls yet. Start a campaign to see activity here.</Empty>}
      {w.calls.slice(0, 5).map((l) => {
        const outcome = l.decision!.outcome;
        const c = customer(w, visit(w, l.appointmentId).customerId);
        const Icon =
          outcome === "Confirmed"
            ? Check
            : outcome === "Rescheduled"
              ? CalendarClock
              : outcome === "Human Review"
                ? Headset
                : outcome === "No Answer"
                  ? PhoneMissed
                  : outcome === "Cancelled"
                    ? X
                    : UserRoundCheck;
        return (
          <button
            className="activity-item"
            key={l.id}
            onClick={() => open({ type: "log", id: l.id })}
          >
            <span className={"bubble " + outcome.replaceAll(" ", "-")}>
              <Icon />
            </span>
            <span>
              <b>{c.name}</b>{" "}
              {
                {
                  Confirmed: "confirmed their visit",
                  Rescheduled: "rescheduled their visit",
                  "Human Review": "sent for human review",
                  "No Answer": "did not answer",
                  Cancelled: "cancelled their visit",
                  "Do Not Call": "opted out of calls",
                  Disconnected: "call disconnected",
                }[outcome]
              }
              <small>{timestamp(l.started + l.duration * 1000)}</small>
              {l
                .decision!.changes.filter(
                  (x) => x.includes("allocated") || x.includes("reassigned"),
                )
                .map((x) => (
                  <small key={x}>{x}</small>
                ))}
            </span>
          </button>
        );
      })}
    </Card>
  );
}
export default function Overview() {
  const { go, open } = useStore();
  return (
    <>
      <Heading
        title="Operations Overview"
        sub="Manage tomorrow's service appointments and customer confirmations."
      >
        <Button onClick={() => go("Schedule")}>
          <CalendarDays />
          View Schedule
        </Button>
        <Button className="primary" onClick={() => open({ type: "campaign" })}>
          <PhoneOutgoing />
          Start Call Campaign
        </Button>
      </Heading>
      <Metrics />
      <Progress />
      <div className="dashboard-grid">
        <AppointmentsPreview />
        <div className="stack">
          <Capacity />
          <Activity />
        </div>
      </div>
    </>
  );
}
