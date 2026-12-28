"use client";

import { useState } from "react";
import { CalendarDays, Clock3, Info } from "lucide-react";
import { useStore } from "@/store/Workspace";
import { grid, slots, customer } from "@/utils/index";
import { Avatar, Badge, Card, Heading, Photo, Table, Empty } from "@/components/common";
export default function Schedule() {
  const { w, open } = useStore(),
    [selected, set] = useState<string>(),
    date = selected || w.date,
    schedule = grid(w, date),
    jobs = schedule.filter((s) => s.visit).length;
  const changes = w.calls.find((l) => ["Cancelled", "Rescheduled"].includes(l.decision!.outcome));
  return (
    <>
      <Heading
        title="Technician Schedule"
        sub="Review visit assignments and available service slots."
      >
        <label className="date-picker">
          <CalendarDays />
          <input
            aria-label="Schedule date"
            type="date"
            value={date}
            onChange={(e) => set(e.target.value === w.date ? undefined : e.target.value)}
          />
        </label>
      </Heading>
      <Card className="summary-strip">
        {["Total capacity", "Assigned slots", "Available slots", "Waiting customers"].map(
          (s, i) => (
            <div key={s}>
              {s}
              <strong>
                {[schedule.length, jobs, schedule.length - jobs, w.waiting.length][i]}
              </strong>
            </div>
          ),
        )}
      </Card>
      {date !== w.date ? (
        <div className="notice">
          <Info />
          No visits scheduled for this date.
          <button className="link" onClick={() => set(undefined)}>
            Return to tomorrow
          </button>
        </div>
      ) : (
        changes && (
          <div className="notice">
            <Info />
            {customer(w, changes.details.customer_id).name}: {changes.decision!.reason}{" "}
            {changes.decision!.changes.slice(1).join(" ")}
          </div>
        )
      )}
      <Card className="overflow-x-auto">
        <div className="schedule">
          <h3>
            <Clock3 />
            Service window
          </h3>
          {w.technicians.map((t, i) => {
            const count = schedule.filter((s) => s.tech === i && s.visit).length;
            return (
              <div className="tech-heading" key={t.id}>
                <div className="person">
                  <Photo i={i} />
                  <div>
                    {t.name}
                    <small>
                      {t.id} · {count} visits · {4 - count} open
                    </small>
                  </div>
                </div>
                <small>{t.skills.join(" · ")}</small>
              </div>
            );
          })}
          {slots.map((time, index) => (
            <div className="contents" key={time}>
              <b>{time}</b>
              {schedule
                .filter((s) => s.slot === index)
                .map(({ tech, visit: a }) => {
                  const c = a && customer(w, a.customerId);
                  return (
                    <div className="slot" key={tech}>
                      {a && c ? (
                        <button
                          className={a.status.replaceAll(" ", "-")}
                          onClick={() => open({ type: "appointment", id: a.id })}
                        >
                          <b>{c.name}</b>
                          <small>
                            {c.appliance} · {c.locality}
                          </small>
                          <Badge s={a.status} />
                        </button>
                      ) : (
                        <div>Available</div>
                      )}
                    </div>
                  );
                })}
            </div>
          ))}
        </div>
      </Card>
      <Card
        title={
          <>
            Waiting List <span className="count">{w.waiting.length}</span>
          </>
        }
      >
        {!w.waiting.length ? (
          <Empty>No customers waiting</Empty>
        ) : (
          <Table
            heads={[
              "Position",
              "Customer",
              "Appliance",
              "Location",
              "Preferred slot",
              "Availability",
            ]}
          >
            {w.waiting.map(({ customerId, slot }, i) => {
              const c = customer(w, customerId);
              return (
                <tr key={customerId}>
                  <td>#{i + 1}</td>
                  <td>
                    <div className="person">
                      <Avatar c={c} />
                      {c.name}
                    </div>
                  </td>
                  <td>{c.appliance}</td>
                  <td>
                    {c.locality}, {c.city}
                  </td>
                  <td>{slots[slot]}</td>
                  <td>
                    <Badge s="Available" />
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
    </>
  );
}
