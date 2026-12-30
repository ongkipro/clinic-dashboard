"use client";
// The lists of Antrean and their arrangement (ADAPTIVE.md 4.8). A client component because a number that was called or skipped keeps its place
// (templates/worked-row.tsx); what a row shows and every count come from the server. Who waits stands first, who was called beside it, and
// opening a walk-in visit (`forms`) after the lists, or above them once the header's button was pressed (`first`: the lists of a busy day are long); with a single list, or none, that form stands beside it.
// While somebody is being served, that long list has the right half and everything the desk does the left. DOM order is reading order.
// From the first focus inside the forms their cell stays the same, so a refresh (every 30 s) never mounts them again and typed text stays.
import { Fragment, useState } from "react";
import { type CellLayout, DashboardCell, DashboardGrid, fillRows, type Span } from "../../../components/dashboard/page";
import { RowList } from "../../../components/templates/templates";
import { type Groups, WorkedRows } from "../../../components/templates/worked-row";
import { Disclosure } from "../../../components/ui/disclosure";

const LISTS = { menunggu: "Menunggu", dipanggil: "Dipanggil", dilayani: "Sedang dilayani", dilewati: "Dilewati" } as const;
export type QueueList = keyof typeof LISTS | "selesai";

const Stack = ({ children }: { children: React.ReactNode }) => <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">{children}</div>;

export type BoardHas = {
  waiting: boolean;
  called: boolean;
  serving: boolean;
  finished: boolean;
  first: boolean;
  forms: boolean;
};

export type BoardPart = "first" | "empty" | "waiting" | "called" | "serving" | "forms" | "finished";
export type BoardCellSpec = CellLayout & { key: "baru" | "kerja" | "dilayani" | "menunggu" | "dipanggil" | "daftar" | "selesai"; span: Required<Span>; parts: readonly BoardPart[] };

// The long list of who is being served stands alone at the right; at the left what the desk does: who waits, who was called, who comes in.
const wantsWork = (has: BoardHas) => has.serving && (has.waiting || has.called || has.forms);

export function boardCells(has: BoardHas, held: boolean | null): BoardCellSpec[] {
  const work = held ?? wantsWork(has);
  const both = !work && has.waiting && has.called && !has.serving;
  const anyList = has.waiting || has.called || has.serving;
  return fillRows([
    ...(has.first ? [{ key: "baru" as const, span: { t3: 12 } as Span, parts: ["first"] as const }] : []),
    ...(work
      ? [
          {
            key: "kerja" as const,
            span: { t3: has.serving ? 6 : 12 } as Span,
            parts: [...(!anyList ? ["empty" as const] : []), ...(has.waiting ? ["waiting" as const] : []), ...(has.called ? ["called" as const] : []), ...(has.forms ? ["forms" as const] : [])],
          },
          ...(has.serving ? [{ key: "dilayani" as const, span: { t3: 6 } as Span, parts: ["serving"] as const }] : []),
        ]
      : both
        ? [
            { key: "menunggu" as const, span: { t3: 6, t5: 5 } as Span, parts: ["waiting"] as const },
            { key: "dipanggil" as const, span: { t3: 6, t5: 4 } as Span, parts: ["called"] as const },
          ]
        : [
            {
              key: has.waiting || !anyList ? ("menunggu" as const) : ("dipanggil" as const),
              span: { t3: 7, t5: 8 } as Span,
              parts: anyList
                ? [...(has.waiting ? ["waiting" as const] : []), ...(has.called ? ["called" as const] : []), ...(has.serving ? ["serving" as const] : [])]
                : (["empty"] as const),
            },
          ]),
    ...(has.forms && !work
      ? [{ key: "daftar" as const, span: (both ? { t3: 12, t5: 3 } : { t3: 5, t5: 4 }) as Span, pair: both ? ("t2-t4" as const) : ("t2" as const), start: true, parts: ["forms"] as const }]
      : []),
    // finished tickets have no next step: one line per number, closed until asked for
    ...(has.finished ? [{ key: "selesai" as const, span: { t3: 12 } as Span, parts: ["finished"] as const }] : []),
  ]);
}

function BoardCells({ groups, placed, rows, finished, first, forms, empty }: {
  groups: Groups & Record<QueueList, readonly string[]>;
  placed: Groups;
  rows: Readonly<Record<string, React.ReactNode>>;
  finished: React.ReactNode;
  first?: React.ReactNode;
  forms: React.ReactNode;
  empty: React.ReactNode;
}) {
  // A list ends with its last row: beside a taller cell the room stays under it, never between a heading and its rows.
  const show = (ids: (keyof typeof LISTS)[]) => ids.filter((id) => placed[id].length > 0).map((id) => (
    <section key={id} id={id} aria-labelledby={`${id}-h`} className="grid min-w-0 content-start gap-2.5 scroll-mt-24">
      <h2 id={`${id}-h`} className="m-0 text-base font-semibold text-foreground tabular-nums">{`${LISTS[id]} (${groups[id].length})`}</h2>
      <div data-worklist={id} className="@container min-w-0 [&>ul]:max-w-none!"><RowList label={LISTS[id]}>{placed[id].map((t) => rows[t])}</RowList></div>
    </section>
  ));
  const waiting = show(["menunggu"]), called = show(["dipanggil", "dilewati"]), serving = show(["dilayani"]);
  const has: BoardHas = {
    waiting: waiting.length > 0,
    called: called.length > 0,
    serving: serving.length > 0,
    finished: groups.selesai.length > 0,
    first: Boolean(first),
    forms: Boolean(forms),
  };
  const [held, setHeld] = useState<boolean | null>(null);
  const nodes: Record<BoardPart, React.ReactNode> = {
    first, waiting, called, serving, forms,
    empty: <div className="grid min-w-0 [&>*]:content-center">{empty}</div>,
    finished: (
      <Disclosure id="selesai" tone="heading" summary="Selesai" count={groups.selesai.length}>
        <div className="mt-2.5 grid min-w-0 [&>ul]:max-w-none!"><RowList label="Selesai">{finished}</RowList></div>
      </Disclosure>
    ),
  };
  // Each part has its key, so the forms stay mounted while the lists above them come and go. The cell of the forms alone counts its cards by
  // child selectors: no Stack around them.
  const bodyOf = ({ key, parts }: BoardCellSpec) => {
    const body = parts.map((p) => <Fragment key={p}>{nodes[p]}</Fragment>);
    return key === "daftar" || key === "selesai" || (parts.length === 1 && parts[0] === "empty") ? body : <Stack>{body}</Stack>;
  };
  return (
    <div className="contents" onFocusCapture={(e) => { if (e.target.closest("#datang, #terlambat, #layar")) setHeld((h) => h ?? wantsWork(has)); }}>
      <DashboardGrid>{boardCells(has, held).map((c) => <DashboardCell key={c.key} span={c.span} pair={c.pair} start={c.start}>{bodyOf(c)}</DashboardCell>)}</DashboardGrid>
    </div>
  );
}

export function Board({ groups, rows, finished, first, forms, empty }: {
  groups: Groups & Record<QueueList, readonly string[]>; rows: Readonly<Record<string, React.ReactNode>>; finished: React.ReactNode; first?: React.ReactNode; forms: React.ReactNode; empty: React.ReactNode;
}) {
  return (
    <WorkedRows groups={groups} exists={(id) => id in rows}>
      {(placed) => <BoardCells groups={groups} placed={placed} rows={rows} finished={finished} first={first} forms={forms} empty={empty} />}
    </WorkedRows>
  );
}
