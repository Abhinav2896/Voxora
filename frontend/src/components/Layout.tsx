import Image from "next/image";
import Link from "next/link";
import { BRAND } from "@/config/branding";
import { useState, type ReactNode } from "react";
import {
  PanelLeft,
  LayoutGrid,
  CalendarDays,
  AudioLines,
  CalendarRange,
  History,
  RotateCcw,
  FlaskConical,
  Menu,
  X,
} from "lucide-react";
import { dateLabel, day } from "@/utils/index";
import { useStore, pages, routes } from "@/store/Workspace";
import { config } from "@/config/env";
import { Button, Photo } from "./common";
const icons = [LayoutGrid, CalendarDays, AudioLines, CalendarRange, History];
export default function Layout({ children }: { children: ReactNode }) {
  const { page, go, open, locked } = useStore();
  const [collapsed, toggle] = useState(false),
    [mobile, show] = useState(false);
  return (
    <div
      className={`shell ${collapsed ? "mini" : ""} ${mobile ? "expanded" : ""}`}
      onKeyDown={(e) => {
        if (e.key === "Escape") show(false);
      }}
    >
      {mobile && (
        <button aria-label="Close navigation" className="scrim" onClick={() => show(false)} />
      )}
      <aside>
        <div className="brand">
          <Image src={BRAND.logo} width={39} height={36} alt="" unoptimized />
          <span>{BRAND.name}</span>
          <Button
            aria-label="Close menu"
            className="icon ghost mobile ml-auto"
            onClick={() => show(false)}
          >
            <X />
          </Button>
        </div>
        <div className="nav-title">Workspace</div>
        <nav>
          {pages.map((name, i) => {
            const Icon = icons[i];
            return (
              <Link
                href={routes[name]}
                title={name}
                key={name}
                aria-current={page === name ? "page" : undefined}
                onNavigate={(event) => {
                  if (locked || page === name) {
                    event.preventDefault();
                    if (locked) go(name);
                  } else {
                    open(undefined);
                  }
                  show(false);
                }}
              >
                <Icon />
                <span>{name}</span>
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto">
          {config.mocks && (
            <button
              className="reset"
              title="Reset Demo Data"
              disabled={locked}
              onClick={() => {
                show(false);
                open({ type: "reset" });
              }}
            >
              <RotateCcw />
              <span>Reset Demo Data</span>
            </button>
          )}
          <div className="profile">
            <Photo i={3} />
            <div>
              <b>Ananya Mehta</b>
              <small>Administrator</small>
            </div>
          </div>
        </div>
      </aside>
      <div className="workspace">
        <header>
          <Button
            className="icon ghost desktop"
            aria-label="Toggle sidebar"
            onClick={() => toggle(!collapsed)}
          >
            <PanelLeft />
          </Button>
          <Button
            className="icon ghost mobile"
            aria-label="Open navigation"
            onClick={() => show(true)}
          >
            <Menu />
          </Button>
          <span className="divider" />
          <b>{page}</b>
          <div className="ml-auto top-tools">
            <span className="today">
              <CalendarDays />
              {dateLabel(day())}
            </span>
            <span className="divider" />
            <span className="connection">
              <i />
              {config.mocks ? "System ready" : "API connected"}
            </span>
            {config.mocks && (
              <span className="demo">
                <FlaskConical />
                Demo Mode
              </span>
            )}
            <Photo i={3} />
          </div>
        </header>
        <main>{children}</main>
      </div>
    </div>
  );
}
