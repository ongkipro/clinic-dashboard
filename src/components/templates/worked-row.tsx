"use client";
// A worklist whose rows are worked on (APPLE-LAYER.md 3.1). After a saved press the row keeps its group, its place and its height until a filter
// or a reload: the result stands where the button was, cannot be pressed for the time a result stands, and then the next step fades in. The
// server's answer shows at once in the counts and in the row itself; only where the row stands waits. A round of WorklistRefresh does not
// reorder the group that has the focus either.
//   <WorkedRows groups rows>{(placed) => ...}</WorkedRows>   the board (a client component); `groups` as the server gives them, one object per answer
//   <div data-worklist="id">                                  around each list, so the group with the focus is known
//   <WorkRow work="id" ...>                                   a row (rows.tsx); its `next` is the one main step
//   useWorked()("Tercatat")                                   in the form of the step, after a successful answer
import { cn } from "cn";
import { Check } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../ui/button";
import { Working } from "../ui/button-element";
import { HOLD_MS } from "../ui/submit-button";

export type Groups = Readonly<Record<string, readonly string[]>>;

/** Where the rows stand after a new answer: a held row (`keep`) stays in its group, behind the row it stood behind; a row that is gone (`exists`)
 *  goes; the others stand as the server says, so a new row comes behind the held ones. */
export function arrange(before: Groups, next: Groups, keep: (id: string, group: string) => boolean, exists: (id: string) => boolean): Groups {
  const held = new Set(Object.entries(before).flatMap(([g, ids]) => ids.filter((id) => keep(id, g) && exists(id))));
  const out: Record<string, string[]> = {};
  for (const g of new Set([...Object.keys(next), ...Object.keys(before)])) {
    const list = (next[g] ?? []).filter((id) => !held.has(id));
    const old = before[g] ?? [];
    old.forEach((id, i) => {
      if (!held.has(id)) return;
      const behind = old.slice(0, i).findLast((x) => list.includes(x));
      list.splice(behind === undefined ? 0 : list.indexOf(behind) + 1, 0, id);
    });
    out[g] = list;
  }
  return out;
}

type Done = { said: string; width?: string; height?: string; row?: number; over: boolean; fresh: boolean }; // over: its time has passed; fresh: the server's rows after it are here
type Board = { worked: ReadonlyMap<string, Done>; done: (id: string, said: string) => void; next: (id: string) => void };
const NONE: ReadonlyMap<string, Done> = new Map();
const BoardContext = createContext<Board>({ worked: NONE, done: () => {}, next: () => {} });
const RowContext = createContext<string | null>(null);

/** Say the result of this row's step. Outside a worklist it does nothing. */
export function useWorked(): (said: string) => void {
  const { done } = useContext(BoardContext);
  const id = useContext(RowContext);
  return useCallback((said) => { if (id !== null) done(id, said); }, [done, id]);
}

/** The name of the row `el` stands in: where the focus goes after a success. */
export const rowName = (el: Element | null) => el?.closest("[data-work-id]")?.querySelector<HTMLElement>("[data-work-name]") ?? null;
const rowOf = (id: string) => document.querySelector<HTMLElement>(`[data-work-id="${CSS.escape(id)}"]`);

export function WorkedRows({ groups, exists, children }: { groups: Groups; exists: (id: string) => boolean; children: (placed: Groups) => React.ReactNode }) {
  const [worked, setWorked] = useState(NONE);
  const [inside, setInside] = useState<string | null>(null); // the group that has the focus
  const [seen, setSeen] = useState<Groups | null>(groups);
  const [placed, setPlaced] = useState(groups);
  if (seen !== groups) {
    setSeen(groups);
    setPlaced(arrange(placed, groups, (id, g) => worked.has(id) || g === inside, exists));
    if ([...worked.values()].some((d) => !d.fresh)) setWorked(new Map([...worked].map(([id, d]) => [id, { ...d, fresh: true }])));
  }
  useEffect(() => {
    // another width: the noted heights are no longer those of the rows
    const freed = () => setWorked((w) => (w.size === 0 ? w : new Map([...w].map(([id, d]) => [id, { ...d, row: undefined }]))));
    window.addEventListener("resize", freed);
    return () => {
      window.removeEventListener("resize", freed);
      // The page is left (Next keeps it mounted and hidden): on the way back every row stands where it belongs.
      setWorked(NONE);
      setInside(null);
      setSeen(null);
    };
  }, []);
  const done = useCallback((id: string, said: string) => {
    const row = rowOf(id);
    const button = row?.querySelector("[data-work-step] :is(button, a)");
    const box = button && getComputedStyle(button);
    setWorked((w) => new Map(w).set(id, { said, width: box?.width, height: box?.height, row: row?.offsetHeight, over: false, fresh: false }));
  }, []);
  const next = useCallback((id: string) => setWorked((w) => (w.has(id) ? new Map(w).set(id, { ...w.get(id)!, over: true }) : w)), []);
  const board = useMemo(() => ({ worked, done, next }), [worked, done, next]);
  return (
    <BoardContext value={board}>
      <div className="contents"
        onFocus={(e) => { if (e.currentTarget.contains(e.target)) setInside(e.target.closest<HTMLElement>("[data-worklist]")?.dataset.worklist ?? null); }}
        onBlur={(e) => {
          // the question or the menu of a row belongs to its list
          const to = e.relatedTarget;
          if (e.currentTarget.contains(e.target) && !(to instanceof Element && (e.currentTarget.contains(to) || to.closest("[role=menu], [role=dialog], [role=alertdialog]")))) setInside(null);
        }}>
        {children(placed)}
      </div>
    </BoardContext>
  );
}

/** The <li> of a WorkRow that is worked on. After a success the focus goes to the name, unless the person is somewhere else by then: a second
 *  Enter meets nothing there. */
export function WorkedItem({ id, className, children, ...props }: React.ComponentProps<"li"> & { id: string }) {
  const mine = useContext(BoardContext).worked.get(id);
  const li = useRef<HTMLLIElement>(null);
  const said = Boolean(mine && !(mine.over && mine.fresh));
  useEffect(() => {
    if (!said) return;
    const frame = requestAnimationFrame(() => {
      const at = document.activeElement;
      if (!at || at === document.body || li.current?.contains(at)) li.current?.querySelector<HTMLElement>("[data-work-name]")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [said]);
  return (
    <RowContext value={id}>
      <li {...props} ref={li} data-work-id={id} className={cn(className, mine && "receipt")} style={mine?.row ? { minHeight: mine.row } : undefined}>{children}</li>
    </RowContext>
  );
}

/** The place of the main step: the step, for a moment the result of its press, then the next step. With no next step the result stays. */
export function WorkedStep({ children }: { children?: React.ReactNode }) {
  const { worked, next } = useContext(BoardContext);
  const id = useContext(RowContext);
  const mine = id === null ? undefined : worked.get(id);
  const none = children === undefined || children === null || children === false;
  if (!mine) return none ? null : <div data-work-step="" className="flex min-w-0 justify-end">{children}</div>;
  // not before the new rows are here: the old step may not come back on a slow line
  if (!mine.over || !mine.fresh || none) return <div data-work-step="" className="flex min-w-0 justify-end"><Result done={mine} over={() => next(id!)} /></div>;
  return <div key="next" data-work-step="" className="arrive flex min-w-0 justify-end">{children}</div>;
}

function Result({ done, over }: { done: Done; over: () => void }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(over);
  useEffect(() => { latest.current = over; });
  const hold = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => latest.current(), HOLD_MS);
  }, []);
  useEffect(() => {
    hold();
    return () => clearTimeout(timer.current);
  }, [hold]);
  // every press on it starts its time again, so a double press never takes the next step; it does not take the focus from the name
  return (
    <Button type="button" variant="said" size="sm" aria-disabled tabIndex={-1} onPointerDown={hold} onMouseDown={(e) => e.preventDefault()}
      style={{ "--held-w": done.width ?? "auto", "--held-h": done.height ?? "2rem" } as React.CSSProperties}>
      <Working mark={<Check aria-hidden="true" />}>{done.said}</Working>
    </Button>
  );
}
