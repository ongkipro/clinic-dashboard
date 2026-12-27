"use client";
// The console's sidebar state: 256 px open or a 48 px icon rail. The layout reads it from a cookie, so the first paint is right
// without an inline style or script (SEC-21 CSP); the button in the header changes it. Without a choice a tablet starts with the rail, by CSS alone.
import { PanelLeft } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { RAIL_COOKIE } from "./rail-cookie";
import s from "./console.module.css";

const Rail = createContext<{ rail: boolean; toggle: () => void } | null>(null);

const TABLET = "(min-width: 700px) and (max-width: 1023.98px)"; // as in console.module.css
const watch = (changed: () => void) => {
  const m = window.matchMedia(TABLET);
  m.addEventListener("change", changed);
  return () => m.removeEventListener("change", changed);
};

export function RailFrame({ kept, children }: { kept: boolean | undefined; children: React.ReactNode }) {
  const [choice, setChoice] = useState(kept);
  const tablet = useSyncExternalStore(watch, () => window.matchMedia(TABLET).matches, () => false);
  const rail = choice ?? tablet;
  const toggle = () => {
    document.cookie = `${RAIL_COOKIE}=${rail ? "0" : "1"}; path=/vendor; max-age=31536000; samesite=lax`;
    setChoice(!rail);
  };
  return (
    <Rail value={{ rail, toggle }}>
      <div className={s.frame} data-console="" data-rail={choice === undefined ? "auto" : choice ? "on" : undefined}>{children}</div>
    </Rail>
  );
}

/** The row of the page one is on stands in view after every page change: the menu is longer than a tablet on its side. */
export function CurrentInView({ at }: { at: string }) {
  const here = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    here.current?.parentElement?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [at]);
  return <span ref={here} hidden />;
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
