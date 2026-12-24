"use client";
// The console's sidebar state: 256 px open or a 48 px icon rail. The layout reads it from a cookie, so the first paint is right
// without an inline style or script (SEC-21 CSP); the button in the header changes it.
import { PanelLeft } from "lucide-react";
import { createContext, useContext, useState } from "react";
import { RAIL_COOKIE } from "./rail-cookie";
import s from "./console.module.css";

const Rail = createContext<{ rail: boolean; toggle: () => void } | null>(null);

export function RailFrame({ rail: initial, children }: { rail: boolean; children: React.ReactNode }) {
  const [rail, setRail] = useState(initial);
  const toggle = () => {
    document.cookie = `${RAIL_COOKIE}=${rail ? "0" : "1"}; path=/vendor; max-age=31536000; samesite=lax`;
    setRail(!rail);
  };
  return (
    <Rail value={{ rail, toggle }}>
      <div className={s.frame} data-console="" data-rail={rail || undefined}>{children}</div>
    </Rail>
  );
}

export function RailToggle() {
  const ctx = useContext(Rail);
  if (!ctx) return null;
  return (
    <button type="button" className={`${s.iconBtn} ${s.railBtn}`} aria-expanded={!ctx.rail} aria-label="Menu samping" title={ctx.rail ? "Lebarkan menu" : "Ciutkan menu"} onClick={ctx.toggle}>
      <PanelLeft aria-hidden="true" />
    </button>
  );
}
