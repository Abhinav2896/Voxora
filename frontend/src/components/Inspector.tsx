import { useState } from "react";
import { MessagesSquare, Braces, ListTree } from "lucide-react";
import type { CallSession } from "@/types/index";
import { Card, Tabs, Transcript, Events, JsonView, Fields } from "./common";
import { preferredLabel } from "@/utils/index";
const tabs = ["Live Transcript", "Extracted Data", "Agent Activity"];
export default function Inspector({ call, busy }: { call?: CallSession; busy: boolean }) {
  const [tab, change] = useState(tabs[0]),
    [format, set] = useState("Formatted"),
    d = call?.details;
  const Icon = [MessagesSquare, Braces, ListTree][tabs.indexOf(tab)];
  return (
    <Card className="inspector">
      <Tabs items={tabs} value={tab} change={change} />
      {!call || !d ? (
        <div className="empty">
          <span className="inspector-symbol">
            <Icon />
          </span>
          <h2>{tab}</h2>
          <p>
            {
              [
                "The conversation will appear here when you start a call.",
                "Customer details will appear as the agents collect them.",
                "Follow each agent’s actions during the call.",
              ][tabs.indexOf(tab)]
            }
          </p>
        </div>
      ) : tab === tabs[0] ? (
        <Transcript call={call} processing={busy} />
      ) : tab === tabs[1] ? (
        <div className="inspector-data">
          <Tabs value={format} items={["Formatted", "Raw JSON"]} change={set} />
          {format === "Raw JSON" ? (
            <JsonView call={call} />
          ) : (
            <Fields
              items={{
                Customer: d.customer_id,
                Appliance: d.appliance,
                Problem: d.problem,
                Landmark: d.landmark,
                "Preferred slot": preferredLabel(d.preferred_slot),
                Intent: d.intent,
                Language: d.language,
                Urgency: d.urgency,
                Missing: d.missing_fields.join(", ") || "None",
                "Human handoff": d.human_handoff ? "Yes" : "No",
                Decision: d.decision_status,
              }}
            />
          )}
        </div>
      ) : (
        <Events call={call} />
      )}
    </Card>
  );
}
