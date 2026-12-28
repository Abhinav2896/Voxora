import { useState } from "react";
import { PhoneOutgoing } from "lucide-react";
import { useStore } from "@/store/Workspace";
import { pending, customer } from "@/utils/index";
import { AppointmentDrawer } from "@/features/Appointments";
import { LogDrawer } from "@/features/Logs";
import { Avatar, Badge, Button, Dialog, Empty } from "./common";
function ResetDialog() {
  const { open, reset } = useStore();
  const [mode, select] = useState<"fresh" | "populated">("populated");
  const [busy, wait] = useState(false);
  function close() {
    if (!busy) open();
  }
  return (
    <Dialog title="Reset demo data?" close={close}>
      <p>
        Choose a starting point for tomorrow’s 10 appointments and four waiting customers. This
        replaces your current calls, notes and schedule changes.
      </p>
      <fieldset className="reset-options" disabled={busy}>
        <legend className="sr-only">Demo dataset</legend>
        <label>
          <input
            type="radio"
            name="demo"
            checked={mode === "fresh"}
            onChange={() => select("fresh")}
          />
          <span>
            <b>Fresh Demo</b>
            <small>All 10 visits pending, with no previous calls.</small>
          </span>
        </label>
        <label>
          <input
            type="radio"
            name="demo"
            checked={mode === "populated"}
            onChange={() => select("populated")}
          />
          <span>
            <b>Populated Demo</b>
            <small>
              Includes confirmations, a rescheduled visit, an unanswered call and a human review.
            </small>
          </span>
        </label>
      </fieldset>
      <div className="actions">
        <Button disabled={busy} onClick={close}>
          Cancel
        </Button>
        <Button
          disabled={busy}
          className="danger"
          onClick={async () => {
            wait(true);
            await reset(mode);
          }}
        >
          {busy ? "Resetting…" : "Reset Demo Data"}
        </Button>
      </div>
    </Dialog>
  );
}
export default function Panels() {
  const { panel, open, go, w } = useStore();
  const close = () => open();
  if (!panel) return null;
  if (panel.type === "appointment") return <AppointmentDrawer id={panel.id} />;
  if (panel.type === "log") return <LogDrawer id={panel.id} />;
  if (panel.type === "reset") return <ResetDialog />;
  const queue = pending(w);
  return (
    <Dialog title="Start Call Campaign" close={close}>
      {queue.length ? (
        <>
          <p>
            Simulate outbound calls one at a time. After each call, choose Call Next Customer to
            continue the queue.
          </p>
          {queue.map((a) => {
            const c = customer(w, a.customerId);
            return (
              <div className="flex gap-3 items-center" key={a.id}>
                <Avatar c={c} />
                <b className="mr-auto">{c.name}</b>
                <Badge s={a.status} />
              </div>
            );
          })}
        </>
      ) : (
        <Empty>No customers awaiting confirmation</Empty>
      )}
      <div className="actions">
        <Button onClick={close}>Cancel</Button>
        <Button
          className="primary"
          disabled={!queue.length}
          onClick={() =>
            go(
              "Call Simulator",
              queue.map((a) => a.id),
              true,
            )
          }
        >
          <PhoneOutgoing />
          Start campaign ({queue.length})
        </Button>
      </div>
    </Dialog>
  );
}
