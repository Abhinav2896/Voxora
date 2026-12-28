import Image from "next/image";
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { X, Search, ChevronDown, Phone, Copy, Check, Inbox } from "lucide-react";
import { initials, callable, clock } from "@/utils/index";
import { useStore } from "@/store/Workspace";
import type { Appointment, CallSession, Customer } from "@/types/index";
export function Button({
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`btn ${className}`} {...props}>
      {children}
    </button>
  );
}
export function Heading({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: string;
  children?: ReactNode;
}) {
  return (
    <div className="heading">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      <div className="flex gap-3 flex-wrap">{children}</div>
    </div>
  );
}
export function Card({
  title,
  action,
  children,
  className = "",
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {title && (
        <div className="card-head">
          <h2>{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}
export function Avatar({ c }: { c: Customer }) {
  return (
    <span aria-hidden className={`initials tone-${Number(c.id.slice(-2)) % 6}`}>
      {initials(c.name)}
    </span>
  );
}
export function Photo({ i }: { i: number }) {
  return <Image className="photo" src={`/person-${i}.webp`} width={36} height={36} sizes="40px" alt="" />;
}
export function Badge({ s }: { s: string }) {
  return (
    <span className={"badge " + s.replaceAll(" ", "-")}>
      <i />
      {s}
    </span>
  );
}
export function CallButton({ a, full = false }: { a: Appointment; full?: boolean }) {
  const { go } = useStore();
  return (
    <Button
      title={callable(a) ? "Simulate Call" : a.status}
      aria-label={`Simulate call · ${a.id}`}
      disabled={!callable(a)}
      className={full ? "primary" : "icon phone"}
      onClick={() => go("Call Simulator", [a.id])}
    >
      <Phone />
      {full && "Simulate Call"}
    </Button>
  );
}
export function Dialog({
  title,
  close,
  children,
  drawer = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  drawer?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      aria-label={title}
      ref={ref}
      className={drawer ? "drawer" : ""}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div>
        <div className="dialog-head">
          <h2>{title}</h2>
          <Button className="ghost icon" aria-label="Close" onClick={close}>
            <X />
          </Button>
        </div>
        <div className="dialog-body">{children}</div>
      </div>
    </dialog>
  );
}
export function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (s: string) => void;
  placeholder: string;
}) {
  return (
    <label className="search">
      <Search />
      <input
        type="search"
        value={value}
        aria-label={placeholder}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
export function Select({
  value,
  change,
  options,
  label,
  all = true,
}: {
  value: string;
  change: (s: string) => void;
  options: readonly string[];
  label: string;
  all?: boolean;
}) {
  return (
    <label className="select">
      <select value={value} aria-label={label} onChange={(e) => change(e.target.value)}>
        {all && <option value="">{label}</option>}
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
      <ChevronDown />
    </label>
  );
}
export function Tabs({
  items,
  value,
  change,
}: {
  items: string[];
  value: string;
  change: (s: string) => void;
}) {
  return (
    <div className="tabs">
      {items.map((t) => (
        <button key={t} aria-pressed={t === value} onClick={() => change(t)}>
          {t}
        </button>
      ))}
    </div>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="empty">
      <Inbox />
      {children}
    </div>
  );
}
export function Table({ heads, children }: { heads: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table>
        <thead>
          <tr>
            {heads.map((h) => (
              <th scope="col" key={h}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
export function Fields({ items }: { items: Record<string, ReactNode> }) {
  return (
    <dl>
      {Object.entries(items).map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
export function JsonView({ call }: { call: CallSession }) {
  const [result, set] = useState("Copy JSON");
  const json = JSON.stringify(call.details, null, 2);
  return (
    <div>
      <Button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(json);
            set("Copied");
          } catch {
            set("Select text to copy");
          }
        }}
      >
        {result === "Copied" ? <Check /> : <Copy />}
        {result}
      </Button>
      <pre>{json}</pre>
    </div>
  );
}
export function Events({ call }: { call: CallSession }) {
  return (
    <ol className="events">
      {call.events.map((e, i) => (
        <li key={i}>
          <small>{clock(e.time)}</small>
          {e.text}
        </li>
      ))}
    </ol>
  );
}
export function Transcript({
  call,
  processing = false,
}: {
  call: CallSession;
  processing?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.scrollTop = el.scrollHeight;
  }, [call, processing]);
  return (
    <div ref={ref} className="transcript" aria-live="polite">
      {call.messages.map((m, i) => (
        <div className={"message " + m.role} key={i}>
          <small>
            {m.role}
            <time>{clock(m.time)}</time>
          </small>
          {m.text}
        </div>
      ))}
      {processing && <p className="animate-pulse">Processing…</p>}
    </div>
  );
}
