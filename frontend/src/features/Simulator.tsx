"use client";

import { useState } from "react";
import { FlaskConical, ChevronRight, Check, PhoneOutgoing } from "lucide-react";
import { useStore } from "@/store/Workspace";
import { customer, slots, dateLabel, duration, callable } from "@/utils/index";
import { scenarios } from "@/mocks/scenarios";
import { config } from "@/config/env";
import { Heading, Card, Avatar, Fields, Button, Badge, Dialog, Select } from "@/components/common";
import Inspector from "@/components/Inspector";
import VoiceConsole from "@/components/VoiceConsole";
import useCallSession from "@/hooks/useCallSession";
import type { CallSession } from "@/types/index";
function Summary({ call, s }: { call: CallSession; s: ReturnType<typeof useCallSession> }) {
  const { open, go, w } = useStore(),
    d = call.decision!,
    data = call.details;
  function close() {
    s.show(false);
  }
  return (
    <Dialog title="Call summary" close={close}>
      <Badge s={d.outcome} />
      <p>{d.reason}</p>
      <Fields
        items={{
          Customer: customer(w, data.customer_id).name,
          Duration: duration(call.duration),
          Response: data.intent || d.outcome,
          Problem: data.problem,
          Landmark: data.landmark,
          Technician: d.outcome === "Cancelled" ? "Released" : w.technicians[d.tech].name,
          Slot: d.outcome === "Cancelled" ? "Released" : slots[d.slot],
          "Human escalation": data.human_handoff ? "Required" : "No",
        }}
      />
      {d.changes.slice(1).map((t) => (
        <p key={t}>{t}</p>
      ))}
      <div className="summary-actions">
        <Button
          onClick={() => {
            close();
            open({ type: "log", id: call.id });
          }}
        >
          View Call Log
        </Button>
        <Button onClick={() => go("Schedule")}>View Schedule</Button>
        <Button onClick={close}>Close Summary</Button>
        <Button
          className="primary"
          disabled={!s.next}
          onClick={() => s.run(undefined, undefined, s.next)}
        >
          <PhoneOutgoing />
          Call Next Customer
        </Button>
      </div>
    </Dialog>
  );
}
export default function Simulator() {
  const { w } = useStore();
  if (!w.appointments.length) return <Heading title="AI Call Simulator" sub="No appointments available." />;
  return <SimulatorSession />;
}

function SimulatorSession() {
  const { w, campaign, ids } = useStore(),
    s = useCallSession(),
    [demo, show] = useState(false);
  const { a, call, busy, active } = s,
    c = customer(w, a.customerId),
    names = w.appointments.map((a) => customer(w, a.customerId).name);
  return (
    <>
      <Heading
        title="AI Call Simulator"
        sub={
          campaign
            ? `Campaign queue · Customer ${ids.indexOf(a.id) + 1} of ${ids.length}`
            : "Simulate customer conversations and follow each agent’s decisions."
        }
      >
        {config.mocks && (
          <Button disabled={active || busy || !callable(a)} onClick={() => show(true)}>
            <FlaskConical />
            Demo Scenarios
          </Button>
        )}
      </Heading>
      <div className="sim-grid">
        <div className="stack context">
          <Card title="Customer Context">
            <fieldset className="customer-picker" disabled={busy || active || campaign}>
              <div className="identity" aria-hidden>
                <Avatar c={c} />
                <div>
                  <b>{c.name}</b>
                  <small>
                    {c.id} · {c.language}
                  </small>
                </div>
              </div>
              <Select
                value={c.name}
                options={names}
                label="Select customer"
                all={false}
                change={(n) => s.choose(w.appointments[names.indexOf(n)].id)}
              />
            </fieldset>
            <Fields
              items={{
                Phone: c.phone,
                Appliance: c.appliance,
                Address: c.address,
                Date: dateLabel(w.date),
                "Original slot": slots[a.original],
                ...(a.slot !== a.original ? { "Current slot": slots[a.slot] } : {}),
                Technician: w.technicians[a.tech].name,
                Status: <Badge s={a.status} />,
              }}
            />
          </Card>
          <Card title="Agent Workflow">
            {["Calling Agent", "Detail Agent", "Decision Agent"].map((n, i) => {
              const ag = call?.agents[i];
              return (
                <div key={n} className={`stage ${ag?.status}`}>
                  <span>{ag?.status === "Completed" ? <Check /> : `0${i + 1}`}</span>
                  <div className="stage-info">
                    <b>{n}</b>
                    <small>{ag?.status || "Waiting"}</small>
                    {ag?.status === "Active" && <p>{ag.task}</p>}
                  </div>
                </div>
              );
            })}
          </Card>
        </div>
        <VoiceConsole session={s} c={c} />
        <Inspector call={call} busy={busy} />
      </div>
      {demo && (
        <Dialog drawer title="Demo Scenarios" close={() => show(false)}>
          <p>Run a sample conversation with {c.name}. Completed calls update the demo records.</p>
          {scenarios.map((label, i) => (
            <Button
              key={label}
              className="scenario"
              onClick={() => {
                show(false);
                s.run(undefined, i);
              }}
            >
              <span>0{i + 1}</span>
              {label}
              <ChevronRight className="ml-auto" />
            </Button>
          ))}
        </Dialog>
      )}
      {s.summary && call?.decision && <Summary call={call} s={s} />}
    </>
  );
}
