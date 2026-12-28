import { seed } from "../src/mocks/appointments";
import { writeFileSync } from "node:fs";

for (const mode of ["fresh", "populated"] as const) {
  const workspace = seed(mode);
  const snapshot = {
    ...workspace,
    date: null,
    calls: workspace.calls.map((call) => {
      const { started, ...rest } = call;
      return {
        ...rest,
        started: 0,
        messages: call.messages.map((message) => ({ ...message, time: message.time - started })),
        events: call.events.map((event) => ({ ...event, time: event.time - started })),
      };
    }),
  };
  writeFileSync(
    new URL(`../../data/seed/${mode}.json`, import.meta.url),
    JSON.stringify(snapshot, null, 2) + "\n",
  );
}
