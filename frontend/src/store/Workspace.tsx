"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, useState, useEffect, useRef, type ReactNode } from "react";
import type { Workspace } from "@/types/index";
import { loadWorkspace, persist } from "@/services/workspaceService";
import { config } from "@/config/env";
import { day, untilMidnight } from "@/utils/index";
export const pages = [
  "Overview",
  "Appointments",
  "Call Simulator",
  "Schedule",
  "Call Logs",
] as const;
export type Page = (typeof pages)[number];
export const routes: Record<Page, string> = {
  Overview: "/",
  Appointments: "/appointments",
  "Call Simulator": "/call-simulator",
  Schedule: "/schedule",
  "Call Logs": "/call-logs",
};
export type Panel = { type: "appointment" | "log"; id: string } | { type: "campaign" | "reset" };
interface Store {
  w: Workspace;
  save: (w: Workspace) => void;
  reset: (mode: "fresh" | "populated") => Promise<void>;
  page: Page;
  go: (page: Page, ids?: string[], campaign?: boolean) => void;
  ids: string[];
  campaign: boolean;
  consumeCampaignStart: () => boolean;
  panel?: Panel;
  open: (panel?: Panel) => void;
  notify: (text: string) => void;
  lock: (active: boolean) => void;
  locked: boolean;
}
const Context = createContext<Store | null>(null);
export function useStore() {
  const store = useContext(Context);
  if (!store) throw new Error("WorkspaceProvider is required");
  return store;
}
export default function WorkspaceProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const page = pages.find((name) => routes[name] === pathname) ?? "Overview";
  const requestedId = params.get("appointmentId");
  const launchCampaign = useRef(false);
  const [queue, setQueue] = useState<string[]>([]);
  const [w, set] = useState<Workspace>(),
    [panel, open] = useState<Panel>(),
    [toast, notify] = useState(""),
    [failure, fail] = useState(false),
    [retry, refresh] = useState(0),
    [locked, lock] = useState(false);
  useEffect(() => {
    let alive = true;
    loadWorkspace()
      .then((data) => {
        if (alive) set(data);
      })
      .catch(() => {
        if (alive) fail(true);
      });
    return () => {
      alive = false;
    };
  }, [retry]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => notify(""), 3300);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    if (!config.mocks) return;
    let timer: ReturnType<typeof setTimeout>;
    function syncDate() {
      clearTimeout(timer);
      const tomorrow = day(1);
      set((current) =>
        current && current.date !== tomorrow ? { ...current, date: tomorrow } : current,
      );
      timer = setTimeout(syncDate, untilMidnight() + 50);
    }
    syncDate();
    document.addEventListener("visibilitychange", syncDate);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", syncDate);
    };
  }, []);
  useEffect(() => {
    if (w)
      try {
        persist(w);
      } catch {
        const timer = setTimeout(() => notify("Browser storage unavailable. Changes will last only until reload."), 0);
        return () => clearTimeout(timer);
      }
  }, [w]);
  const validId = w?.appointments.find((a) => a.id === requestedId)?.id;
  const campaign = page === "Call Simulator" && params.has("campaign") &&
    !!validId && queue[0] === validId;
  const ids = campaign ? queue : validId ? [validId] : [];
  function consumeCampaignStart() {
    const start = campaign && launchCampaign.current;
    launchCampaign.current = false;
    return start;
  }
  function go(p: Page, selection: string[] = [], isCampaign = false) {
    if (locked) {
      notify("End the current call before leaving the simulator.");
      return;
    }
    launchCampaign.current = isCampaign;
    setQueue(isCampaign ? selection : []);
    const query = new URLSearchParams();
    if (selection[0]) query.set("appointmentId", selection[0]);
    if (isCampaign) query.set("campaign", "1");
    open(undefined);
    router.push(routes[p] + (query.size ? `?${query}` : ""));
  }
  function save(snapshot: Workspace) {
    // A call or operator update started before midnight may finish afterwards.
    set(config.mocks ? { ...snapshot, date: day(1) } : snapshot);
  }
  async function reset(mode: "fresh" | "populated") {
    save(await loadWorkspace(mode));
    go("Overview");
    notify(
      mode === "fresh"
        ? "Fresh demo ready. All 10 visits are pending."
        : "Populated demo restored.",
    );
  }
  if (failure)
    return (
      <div role="alert" className="center-state">
        <h2>Workspace unavailable</h2>Check your API connection and try again.
        <button
          className="btn"
          onClick={() => {
            fail(false);
            refresh(retry + 1);
          }}
        >
          Retry connection
        </button>
      </div>
    );
  if (!w)
    return (
      <div role="status" aria-label="Loading workspace" className="p-10 animate-pulse space-y-6">
        <div className="bg-stone-200 w-60 h-10 rounded-lg" />
        <div className="bg-white rounded-xl h-36" />
        <div className="bg-white rounded-xl h-96" />
      </div>
    );
  return (
    <Context.Provider
      value={{ w, save, reset, page, go, ids, campaign, consumeCampaignStart, panel, open, notify, lock, locked }}
    >
      {children}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </Context.Provider>
  );
}
