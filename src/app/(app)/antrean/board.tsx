"use client";
// The lists of Antrean and their arrangement (ADAPTIVE.md 4.8). A client component because a number that was called or skipped keeps its place
// (templates/worked-row.tsx); what a row shows and every count come from the server. Who waits stands first, who was called beside it, and
// opening a walk-in visit (`forms`) after the lists, or above them once the header's button was pressed (`first`: the lists of a busy day are long); with a single list, or none, that form stands beside it. DOM
// order is reading order.
import { type CellLayout, DashboardCell, DashboardGrid, fillRows, type Span } from "../../../components/dashboard/page";
import { RowList } from "../../../components/templates/templates";
import { type Groups, WorkedRows } from "../../../components/templates/worked-row";
import { Disclosure } from "../../../components/ui/disclosure";

const LISTS = { menunggu: "Menunggu", dipanggil: "Dipanggil", dilayani: "Sedang dilayani", dilewati: "Dilewati" } as const;
export type QueueList = keyof typeof LISTS | "selesai";

const Stack = ({ children }: { children: React.ReactNode }) => <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">{children}</div>;

export function Board({ groups, rows, finished, first, forms, empty }: {
  groups: Groups & Record<QueueList, readonly string[]>; rows: Readonly<Record<string, React.ReactNode>>; finished: React.ReactNode; first?: React.ReactNode; forms: React.ReactNode; empty: React.ReactNode;
}) {
  return (
    <WorkedRows groups={groups} exists={(id) => id in rows}>
      {(placed) => {
        // A list ends with its last row: beside a taller cell the room stays under it, never between a heading and its rows.
        const show = (ids: (keyof typeof LISTS)[]) => ids.filter((id) => placed[id].length > 0).map((id) => (
          <section key={id} id={id} aria-labelledby={`${id}-h`} className="grid min-w-0 content-start gap-2.5 scroll-mt-24">
            <h2 id={`${id}-h`} className="m-0 text-base font-semibold text-foreground tabular-nums">{`${LISTS[id]} (${groups[id].length})`}</h2>
            <div data-worklist={id} className="@container min-w-0 [&>ul]:max-w-none!"><RowList label={LISTS[id]}>{placed[id].map((t) => rows[t])}</RowList></div>
          </section>
        ));
        const waiting = show(["menunggu"]), called = show(["dipanggil", "dilayani", "dilewati"]);
        const both = waiting.length > 0 && called.length > 0;
        const cells: (CellLayout & { key: string; body: React.ReactNode })[] = fillRows([
          ...(first ? [{ key: "baru", span: { t3: 12 } as Span, body: <Stack>{first}</Stack> }] : []),
          ...(both ? [{ key: "menunggu", span: { t3: 6, t5: 5 } as Span, body: <Stack>{waiting}</Stack> }, { key: "dipanggil", span: { t3: 6, t5: 4 } as Span, body: <Stack>{called}</Stack> }]
            : [{ key: waiting.length > 0 || called.length === 0 ? "menunggu" : "dipanggil", span: { t3: 7, t5: 8 } as Span,
              body: waiting.length + called.length > 0 ? <Stack>{waiting}{called}</Stack> : <div className="grid min-w-0 [&>*]:content-center">{empty}</div> }]),
          ...(forms ? [{ key: "daftar", span: (both ? { t3: 12, t5: 3 } : { t3: 5, t5: 4 }) as Span, pair: both ? "t2-t4" as const : "t2" as const, start: true, body: forms }] : []),
          // finished tickets have no next step: one line per number, closed until asked for
          ...(groups.selesai.length > 0 ? [{ key: "selesai", span: { t3: 12 } as Span, body: (
            <Disclosure id="selesai" tone="heading" summary="Selesai" count={groups.selesai.length}>
              <div className="mt-2.5 grid min-w-0 [&>ul]:max-w-none!"><RowList label="Selesai">{finished}</RowList></div>
            </Disclosure>
          ) }] : []),
        ]);
        return <DashboardGrid>{cells.map(({ key, body, ...cell }) => <DashboardCell key={key} {...cell}>{body}</DashboardCell>)}</DashboardGrid>;
      }}
    </WorkedRows>
  );
}
