"use client";

import { useState } from "react";
import { ArrowRight, ChevronRight } from "lucide-react";
import { useStore } from "@/store/Workspace";
import { customer, timestamp, duration, visit } from "@/utils/index";
import { updateCase } from "@/services/workspaceService";
import {
  Badge,
  Button,
  Card,
  Heading,
  Table,
  Empty,
  Select,
  SearchBox,
  Tabs,
  Dialog,
  Fields,
  Events,
  JsonView,
  Transcript,
} from "@/components/common";
import type { HumanHandoff } from "@/types/index";
const tabs = ["All Calls", "Successful", "Failed / No Answer", "Human Review", "Do Not Call"];
export default function Logs() {
  const { w, open, ids } = useStore();
  const [tab, set] = useState(tabs[0]),
    [query, q] = useState(ids[0] ? customer(w, visit(w, ids[0]).customerId).name : ""),
    [language, l] = useState("");
  const logs = w.calls.filter((call) => {
    const d = call.details,
      out = call.decision!.outcome;
    return (
      (tab === tabs[0] ||
        (tab === tabs[1] && ["Confirmed", "Rescheduled", "Cancelled"].includes(out)) ||
        (tab === tabs[2] && ["No Answer", "Disconnected"].includes(out)) ||
        tab === out) &&
      (!language || language === d.language) &&
      `${customer(w, d.customer_id).name} ${out} ${call.id} ${call.decision!.reason}`
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    );
  });
  return (
    <>
      <Heading title="Call Logs" sub="Inspect call outcomes, agent decisions and human handoffs." />
      <Card className="records logs">
        <Tabs items={tabs} value={tab} change={set} />
        <div className="filters">
          <SearchBox value={query} onChange={q} placeholder="Search customer, call ID or outcome" />
          <Select
            label="All languages"
            value={language}
            change={l}
            options={["English", "Hindi", "Hinglish"]}
          />
          <button
            className="link"
            onClick={() => {
              q("");
              l("");
            }}
          >
            Clear filters
          </button>
        </div>
        {tab === "Human Review" && (
          <div className="review-cards">
            {w.handoffs
              .filter((h) => logs.some((log) => log.id === h.id))
              .map((h) => (
                <Card key={h.id}>
                  <Badge s={h.resolved ? "Resolved" : "Open"} />
                  <h2>{h.reason}</h2>
                  <p>
                    {customer(w, visit(w, h.appointmentId).customerId).name} · {h.id}
                  </p>
                  <button className="link" onClick={() => open({ type: "log", id: h.id })}>
                    Review case <ArrowRight />
                  </button>
                </Card>
              ))}
          </div>
        )}
        {logs.length ? (
          <Table
            heads={[
              "Call ID",
              "Customer",
              "Date & time (IST)",
              "Duration",
              "Language",
              "Outcome",
              "Agent status",
              "Escalation",
              "Details",
            ]}
          >
            {logs.map((call) => {
              const d = call.details,
                h = w.handoffs.find((i) => i.id === call.id);
              const show = () => open({ type: "log", id: call.id });
              return (
                <tr key={call.id} className="cursor-pointer" onClick={show}>
                  <td>{call.id}</td>
                  <td>
                    <b>{customer(w, d.customer_id).name}</b>
                  </td>
                  <td>{timestamp(call.started)}</td>
                  <td>{duration(call.duration)}</td>
                  <td>{d.language}</td>
                  <td>
                    <Badge s={call.decision!.outcome} />
                  </td>
                  <td>
                    {call.agents.some((s) => s.status === "Failed")
                      ? "Failed"
                      : h
                        ? "Handoff"
                        : "Completed"}
                  </td>
                  <td>{h ? (h.resolved ? "Resolved" : "Open") : "None"}</td>
                  <td>
                    <Button title="View details" className="ghost icon">
                      <ChevronRight />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </Table>
        ) : (
          <Empty>No calls match this view.</Empty>
        )}
      </Card>
    </>
  );
}
function Review({ item }: { item: HumanHandoff }) {
  const { w, save } = useStore(),
    [text, set] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState(false);
  async function submit(resolve: boolean) {
    wait(true);
    try {
      save(await updateCase(w, item, text.trim(), resolve));
      set("");
      fail(false);
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="review">
      <h3>Human review · {item.resolved ? "Resolved" : "Open"}</h3>
      <p>{item.reason}</p>
      {item.notes.map((n, i) => (
        <p key={i}>Operator: {n}</p>
      ))}
      {!item.resolved && (
        <>
          <textarea
            aria-label="Operator note"
            placeholder="Add operator note…"
            value={text}
            onChange={(e) => set(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button disabled={!text.trim() || busy} onClick={() => submit(false)}>
              Save note
            </Button>
            <Button className="primary" disabled={busy} onClick={() => submit(true)}>
              Resolve case
            </Button>
          </div>
        </>
      )}
      {error && <p role="alert">Could not save. Please retry.</p>}
    </div>
  );
}
export function LogDrawer({ id }: { id: string }) {
  const { w, open } = useStore(),
    call = w.calls.find((l) => l.id === id)!,
    h = w.handoffs.find((h) => h.id === id),
    decision = call.decision!;
  return (
    <Dialog drawer title={`Call details · ${id}`} close={() => open()}>
      <div className="flex items-center justify-between">
        <h2>{customer(w, call.details.customer_id).name}</h2>
        <Badge s={decision.outcome} />
      </div>
      <Fields
        items={{
          Duration: duration(call.duration),
          Language: call.details.language,
          "Final decision": decision.reason,
          "Appointment changes": decision.changes.join(" "),
          Keypad: call.messages
            .filter((m) => m.role === "Keypad")
            .map((m) => m.text)
            .join(" → "),
          "Trace reference": "Not recorded",
        }}
      />
      {h && <Review item={h} />}
      <Button onClick={() => open({ type: "appointment", id: call.appointmentId })}>
        View appointment <ArrowRight />
      </Button>
      <h3>Conversation transcript</h3>
      <Transcript call={call} />
      <h3>Extracted data</h3>
      <JsonView call={call} />
      <h3>Agent execution</h3>
      <Events call={call} />
      {call.references.map((ref) => (
        <div key={ref.id}>
          <h3>
            {ref.id} · {ref.title}
          </h3>
          <p>{ref.excerpt}</p>
        </div>
      ))}
    </Dialog>
  );
}
