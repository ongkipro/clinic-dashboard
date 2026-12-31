"use client";
// "Uang tunai ini masuk ke laci mana?" (KAS-02): the question inside a form that takes cash, above its button. A question, not an error, so it is no alert; its
// heading takes the focus. The choice lives in the component that owns the form and is posted as a hidden field, so it survives a refusal.
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "../../../components/ui/button";
import { FIELD_LABEL } from "../../../components/ui/form-styles";
import { changeDrawerAction } from "./actions";
import type { Drawer, DrawerState, Helping } from "./drawer";

type Asked = { drawers: Drawer[]; choice: string; asked: number; shift?: boolean; /** the shown drawer an answer took off */ off?: string; /** Ganti Laci was pressed: until the next payment no drawer is shown or posted, whatever the page brings */ changed?: boolean };
/** What the form keeps of the question after an answer of its action. `shown`: the colleague's drawer the form showed; any answer about drawers takes it off, so it is not posted again. */
export function after(x: Asked, s: DrawerState & { ok?: string }, shown?: string): Asked {
  if (s.ok) return { ...x, drawers: [], choice: "", off: undefined, changed: false }; // the next payment is asked about on its own
  return s.drawers ? { drawers: s.drawers, choice: !!s.shift === !!x.shift && s.drawers.some((y) => y.value === x.choice) ? x.choice : "", asked: x.asked + 1, shift: s.shift, off: shown ?? x.off } : x;
}
/** `helping`: the colleague's drawer this page shows from the start. */
export function useDrawer(s: DrawerState & { ok?: string }, helping: Helping | null = null) {
  const [seen, setSeen] = useState(s);
  const [d, setD] = useState(() => after({ drawers: [], choice: "", asked: 0 }, s, helping?.value));
  if (s !== seen) {
    setSeen(s);
    setD((x) => after(x, s, helping?.value));
  }
  return { ...d, helping: helping && !d.changed && helping.value !== d.off ? helping : null, pick: (choice: string) => setD((x) => ({ ...x, choice })), change: () => setD((x) => ({ ...x, changed: true })) };
}

const ROW = "flex min-h-[var(--target)] min-w-0 cursor-pointer items-start gap-3 rounded-[var(--radius-field)] border border-border bg-background p-3 text-sm transition-colors hover:bg-tint-select has-[:checked]:border-primary has-[:checked]:bg-tint-select has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring";
export function DrawerQuestion({ d, cash }: { d: ReturnType<typeof useDrawer>; /** cash is in this payment */ cash: boolean }) {
  const heading = useRef<HTMLSpanElement>(null);
  useEffect(() => { if (d.asked > 0) heading.current?.focus(); }, [d.asked]);
  if (d.drawers.length === 0 && cash && (d.helping || d.changed)) return <>{d.helping && <input type="hidden" name="drawer" value={d.helping.value} />}<IntoDrawer name={d.helping?.name ?? null} onChange={d.change} /></>; // what is shown is what is posted
  if (d.drawers.length === 0 || !cash && !d.shift) return null;
  if (cash && d.shift) return <input type="hidden" name="drawer" value="" />; // asked without cash: that list lacks the drawers of colleagues, so nothing is chosen for the cash and the next press asks
  return (
    <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
      <legend className="mb-2 p-0"><span ref={heading} tabIndex={-1} className={FIELD_LABEL}>{cash ? "Uang tunai ini masuk ke laci mana?" : "Shift Anda memakai laci mana?"}</span></legend>
      <input type="hidden" name="drawer" value={d.choice} />
      {d.drawers.map((x) => (
        <label key={x.value} className={ROW}>
          <input type="radio" name="drawer_row" value={x.value} defaultChecked={x.value === d.choice} onChange={() => d.pick(x.value)} className="m-0 mt-0.5 size-4 flex-none accent-primary" />
          <span className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
            <span className="font-medium text-foreground">{x.label}</span>
            {x.help && <span className="text-xs text-muted-foreground">{x.help}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Where the cash of a payment that was taken lies. It says nothing of the next one: only the form that posts a drawer does (IntoDrawer). */
export function PaidInto({ name }: { name: string }) {
  return <p role="status" className="m-0 min-w-0 text-sm [overflow-wrap:anywhere]">{`Uang tunai dari pembayaran tadi ada di laci ${name}.`}</p>;
}
/** Whose drawer the next cash goes into, and the way out; stands only where that drawer is posted, or on a page without a form for cash; null: the way out was taken. It keeps nothing itself. No form of its own: it also stands inside one. */
export function IntoDrawer({ name, onChange }: { name: string | null; onChange?: () => void }) {
  const [pending, start] = useTransition();
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      <p role="status" className="m-0 min-w-0 [overflow-wrap:anywhere]">{name === null ? "Pembayaran tunai berikutnya akan ditanya lagi." : `Uang tunai masuk ke laci ${name}.`}</p>
      {name !== null && <Button type="button" variant="outline" size="sm" aria-disabled={pending} onClick={() => { if (!pending) start(async () => { await changeDrawerAction(); onChange?.(); }); }}>Ganti Laci</Button>}
    </div>
  );
}
