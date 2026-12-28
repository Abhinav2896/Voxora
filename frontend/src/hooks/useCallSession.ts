import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { CallSession, Action, SessionResult } from "../types/index";
import { useStore } from "../store/Workspace";
import { pending, callable, visit } from "../utils/index";
import { start, send } from "../services/callService";
import { ApiError, delay, request } from "../services/apiClient";
import { loadWorkspace } from "../services/workspaceService";
import { config } from "../config/env";
import { submitUtterance } from "../services/voiceService";
import { script } from "../mocks/scenarios";
export default function useCallSession() {
  const { ids, w, save, lock, campaign, consumeCampaignStart } = useStore();
  const [id, select] = useState(
      ids[0] || pending(w)[0]?.id || w.appointments.find(callable)?.id || w.appointments[0].id,
    ),
    [call, set] = useState<CallSession>(),
    [busy, wait] = useState(false),
    [seconds, tick] = useState(0),
    [summary, show] = useState(false),
    [error, fail] = useState(""),
    [pad, toggle] = useState(false);
  const running = useRef(false),
    mounted = useRef(false),
    voiceRequest = useRef<AbortController | null>(null);
  const startCampaign = useEffectEvent(() => {
    if (consumeCampaignStart()) void run();
  });
  const a = visit(w, id),
    active = !!call && call.phase !== "Completed",
    started = active ? call.started : 0;
  const next = campaign
    ? ids.slice(ids.indexOf(id) + 1).find((i) => callable(visit(w, i)))
    : pending(w).find((p) => p.id !== id)?.id ||
      w.appointments.find((p) => p.id !== id && callable(p))?.id;
  useEffect(() => {
    if (!started) return;
    const timer = setInterval(() => tick(Math.floor((Date.now() - started) / 1000)), 500);
    return () => clearInterval(timer);
  }, [started]);
  useEffect(() => {
    mounted.current = true;
    const timer = setTimeout(startCampaign, 0);
    return () => {
      clearTimeout(timer);
      mounted.current = false;
      voiceRequest.current?.abort();
      lock(false);
    };
  }, [lock]);
  function choose(i: string) {
    set(undefined);
    show(false);
    select(i);
    toggle(false);
    tick(0);
    fail("");
  }
  function apply(result: SessionResult) {
    set(result.call);
    toggle(result.call.phase === "Keypad");
    if (result.workspace) {
      save(result.workspace);
      show(true);
    }
  }
  async function reconcile(id: string) {
    const latest = await request<CallSession>(`calls/${id}`);
    if (!mounted.current) return latest;
    if (latest.decision) {
      const workspace = await loadWorkspace();
      if (mounted.current) apply({ call: latest, workspace });
    } else {
      apply({ call: latest });
    }
    return latest;
  }
  async function deliver(recording: Blob) {
    if (config.mocks || !call || !active || running.current) return;
    const controller = new AbortController();
    voiceRequest.current = controller;
    running.current = true;
    wait(true);
    fail("");
    try {
      const result = await submitUtterance(call.id, recording, controller.signal);
      if (!mounted.current) return;
      apply(result);
      lock(!result.call.decision);
    } catch (error) {
      if (!mounted.current) return;
      try {
        const latest = await reconcile(call.id);
        if (mounted.current) lock(!latest.decision);
      } catch {
        /* Keep the current transcript available after a transport failure. */
      }
      if (mounted.current) fail(error instanceof Error ? error.message : "Voice request failed.");
    } finally {
      voiceRequest.current = null;
      running.current = false;
      if (mounted.current) wait(false);
    }
  }
  async function run(action?: Action, scenario?: number, target = id) {
    if (running.current || (!action && active)) return;
    running.current = true;
    wait(true);
    lock(true);
    fail("");
    let current = active ? call : undefined;
    try {
      const steps = scenario !== undefined ? script(scenario, w, a) : action ? [action] : [];
      if (!current) {
        choose(target);
        current = await start(w, target);
        if (!mounted.current) return;
        apply({ call: current });
      }
      for (const step of steps) {
        const result = await send(w, current, step);
        if (!mounted.current) return;
        if (config.mocks && result.call.decision && result.call.agents[2].status !== "Waiting") {
          // Present the short decision stage before publishing the completed transaction.
          const deciding = structuredClone(result.call);
          deciding.agents[2].status = "Active";
          deciding.details.decision_status = "Checking schedule";
          deciding.messages = deciding.messages.slice(0, -2);
          deciding.events = deciding.events.slice(0, -2);
          deciding.phase = "Details";
          delete deciding.decision;
          set(deciding);
          toggle(false);
          await delay(650);
          if (!mounted.current) return;
          result.call.duration = Math.max(1, Math.round((Date.now() - result.call.started) / 1000));
        }
        current = result.call;
        apply(result);
        if (result.workspace) break;
      }
    } catch (e) {
      if (!config.mocks && current && mounted.current) {
        try {
          current = await reconcile(current.id);
        } catch {
          /* The empty response does not imply the command failed. */
        }
      }
      if (mounted.current)
        fail(
          e instanceof ApiError || (e instanceof Error && e.message.startsWith("No other"))
            ? e.message
            : "Call processing failed. Check the connection and retry.",
        );
    } finally {
      if (mounted.current) {
        wait(false);
        running.current = false;
        lock(!!current && current.phase !== "Completed");
      }
    }
  }
  return {
    a,
    id,
    choose,
    call,
    active,
    busy,
    run,
    deliver,
    error,
    summary,
    show,
    seconds: call?.decision ? call.duration : seconds,
    pad,
    toggle,
    next,
  };
}
