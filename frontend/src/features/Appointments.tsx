"use client";

import { useState } from "react";
import { History, Eye } from "lucide-react";
import { useStore } from "@/store/Workspace";
import { customer, slots, dateLabel, timestamp, visit, preferredLabel } from "@/utils/index";
import { statuses } from "@/types/index";
import {
  Avatar,
  Badge,
  Button,
  CallButton,
  Card,
  Empty,
  Heading,
  Table,
  Select,
  SearchBox,
  Fields,
  Dialog,
} from "@/components/common";
export default function Appointments() {
  const { w, go, open } = useStore();
  const [query, q] = useState(""),
    [status, s] = useState(""),
    [tech, t] = useState(""),
    [slot, h] = useState("");
  const rows = w.appointments.filter((a) => {
    const c = customer(w, a.customerId);
    return (
      (!status || a.status === status) &&
      (!tech || w.technicians[a.tech].name === tech) &&
      (!slot || slots[a.slot] === slot) &&
      `${c.name} ${c.address} ${c.appliance} ${a.id}`
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    );
  });
  return (
    <>
      <Heading
        title="Appointments"
        sub="Review scheduled visits and initiate customer confirmation calls."
      />
      <Card className="records appointments">
        <div className="filters">
          <SearchBox
            value={query}
            onChange={q}
            placeholder="Search customer, appliance or location"
          />
          <Select value={status} options={statuses} label="All statuses" change={s} />
          <Select
            value={tech}
            options={w.technicians.map((t) => t.name)}
            label="All technicians"
            change={t}
          />
          <Select value={slot} options={slots} label="All time slots" change={h} />
          <button
            className="link"
            onClick={() => {
              q("");
              s("");
              t("");
              h("");
            }}
          >
            Clear filters
          </button>
        </div>
        {rows.length ? (
          <Table
            heads={[
              "ID",
              "Customer",
              "Appliance",
              "Location",
              "Original slot",
              "Technician",
              "Status",
              "Call status",
              "Actions",
            ]}
          >
            {rows.map((a) => {
              const c = customer(w, a.customerId),
                show = () => open({ type: "appointment", id: a.id }),
                log = w.calls.find((l) => l.appointmentId === a.id)?.decision?.outcome;
              return (
                <tr key={a.id}>
                  <td>{a.id}</td>
                  <td>
                    <button className="person" onClick={show}>
                      <Avatar c={c} />
                      <span>
                        {c.name}
                        <small>{c.phone}</small>
                      </span>
                    </button>
                  </td>
                  <td>{c.appliance}</td>
                  <td>
                    {c.locality}
                    <small>{c.city}</small>
                  </td>
                  <td>
                    {slots[a.original]}
                    {a.original !== a.slot && <small>Now {slots[a.slot]}</small>}
                  </td>
                  <td>{w.technicians[a.tech].name}</td>
                  <td>
                    <Badge s={a.status} />
                  </td>
                  <td>
                    {!log
                      ? "Not called"
                      : ["No Answer", "Disconnected"].includes(log)
                        ? log
                        : "Completed"}
                  </td>
                  <td>
                    <div className="row-actions">
                      <Button className="ghost icon" title="View details" onClick={show}>
                        <Eye />
                      </Button>
                      <CallButton a={a} />
                      <Button
                        className="ghost icon"
                        title="Previous call logs"
                        onClick={() => go("Call Logs", [a.id])}
                      >
                        <History />
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </Table>
        ) : (
          <Empty>No matching appointments. Try clearing your filters.</Empty>
        )}
      </Card>
    </>
  );
}
export function AppointmentDrawer({ id }: { id: string }) {
  const { w, open } = useStore(),
    a = visit(w, id),
    c = customer(w, a.customerId),
    logs = w.calls.filter((l) => l.appointmentId === id);
  return (
    <Dialog title="Appointment details" drawer close={() => open()}>
      <div className="identity">
        <Avatar c={c} />
        <div>
          <h2>{c.name}</h2>
          <p>
            {c.id} · {c.phone}
          </p>
        </div>
      </div>
      <Fields items={{ Address: c.address, "Preferred language": c.language }} />
      <h3>Appointment information</h3>
      <Fields
        items={{
          Appointment: a.id,
          Appliance: c.appliance,
          Date: dateLabel(w.date),
          "Original slot": slots[a.original],
          "Current slot": a.status === "Cancelled" ? "Released" : slots[a.slot],
          Technician: w.technicians[a.tech].name,
          Status: <Badge s={a.status} />,
        }}
      />
      <h3>Service details</h3>
      <Fields
        items={{
          "Reported issue": a.problem,
          Landmark: a.landmark,
          "Preferred time": preferredLabel(a.preferred),
          "Decision reason": a.reason,
        }}
      />
      <h3>Previous calls</h3>
      {logs.length ? (
        logs.map((l) => (
          <button key={l.id} className="link" onClick={() => open({ type: "log", id: l.id })}>
            {l.id} · {timestamp(l.started)} · {l.decision?.outcome}
          </button>
        ))
      ) : (
        <p>No calls yet</p>
      )}
      <CallButton a={a} full />
    </Dialog>
  );
}
