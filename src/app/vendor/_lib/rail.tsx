"use client";
// What the console keeps while pages come and go (the layout holds RailFrame): the sidebar open or as the icon rail, and which parts of the menu are
// folded. The rail is kept in a cookie the layout reads, so the first paint is right without a style attribute or script (SEC-21 CSP). The look, the
// widths and the width below which it is always the rail are the clinic app's (components/shell/shell.module.css). `data-console`: the accent (tokens.css).
import { PanelLeft } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { FoldingSection } from "../../../components/shell/frame";
import f from "../../../components/shell/shell.module.css";
import { PlainLayers } from "../../../components/ui/plain-layers";
import { RAIL_COOKIE } from "./rail-cookie";

const Rail = createContext<{ rail: boolean; toggle: () => void; folded: readonly string[]; fold: (label: string, on: boolean) => void } | null>(null);

export function RailFrame({ kept, children }: { kept: boolean; children: React.ReactNode }) {
  const [rail, setRail] = useState(kept);
  const [folded, setFolded] = useState<readonly string[]>([]); // lazy: until the next full load; a cookie as for the rail when somebody asks for it
  const toggle = () => {
    document.cookie = `${RAIL_COOKIE}=${rail ? "0" : "1"}; path=/vendor; max-age=31536000; samesite=lax`;
    setRail(!rail);
  };
  const fold = (label: string, on: boolean) => setFolded((x) => (on ? [...x.filter((l) => l !== label), label] : x.filter((l) => l !== label)));
  return (
    <Rail value={{ rail, toggle, folded, fold }}>
      <PlainLayers><div className="contents" data-console="">{children}</div></PlainLayers>
    </Rail>
  );
}

/** The grid of sidebar and page. */
export function ShellFrame({ children, ...rest }: React.ComponentProps<"div">) {
  return <div {...rest} className={f.shell} data-collapsed={useContext(Rail)?.rail ? "true" : "false"} data-tabs="none">{children}</div>;
}

/** A labelled part of the menu. The part with the open page starts unfolded on every page. */
export function MenuSection({ label, here, waiting, children }: { label: string; here: boolean; waiting: number; children: React.ReactNode }) {
  const ctx = useContext(Rail);
  const [own, setOwn] = useState<boolean>();
  const open = own ?? (here || !ctx?.folded.includes(label));
  return <FoldingSection label={label} open={open} waiting={waiting} onToggle={() => { setOwn(!open); ctx?.fold(label, open); }}>{children}</FoldingSection>;
}

/** The row of the page one is on stands in view after every page change: the menu is longer than a tablet on its side. */
export function CurrentInView({ at }: { at: string }) {
  const here = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    here.current?.parentElement?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [at]);
  return <span ref={here} hidden />;
}

/** The two buttons before the header's line, as in the clinic app: from 1180 px one folds the sidebar, below that one opens the drawer (`menu`: its id). */
export function MenuButtons({ menu }: { menu: string }) {
  const ctx = useContext(Rail);
  return (
    <>
      {ctx && (
        <button type="button" className={`${f.iconButton} ${f.menuBeside}`} aria-expanded={!ctx.rail} aria-label={ctx.rail ? "Bentangkan menu samping" : "Ciutkan menu samping"} onClick={ctx.toggle}>
          <PanelLeft aria-hidden="true" />
        </button>
      )}
      <button type="button" className={`${f.iconButton} ${f.menuOver}`} popoverTarget={menu} aria-haspopup="dialog" aria-label="Buka navigasi">
        <PanelLeft aria-hidden="true" />
      </button>
    </>
  );
}
