"use client";
// The lists of Hari Ini and their arrangement (ADAPTIVE.md 4.8). A client component because a row that was worked on keeps its place
// (templates/worked-row.tsx): what a row shows and every count come from the server. DOM order is reading order.
import { useState } from "react";
import { DashboardCell, DashboardGrid, fillRows, type Span } from "../../../components/dashboard/page";
import { RowList } from "../../../components/templates/templates";
import { type Groups, WorkedRows } from "../../../components/templates/worked-row";
import { Disclosure } from "../../../components/ui/disclosure";

// `came`: the short row of a visit, in place of the appointment it was a moment ago.
export type BoardRow = { row: React.ReactNode; came?: React.ReactNode };
type Group = "owed" | "ready" | "later" | "open" | "closed";

// Two sections beside each other end at one height: the list card takes the room, its rows stay at the top.
function Section({ id, title, count, children }: { id: string; title: string; count: number; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="grid min-w-0 grid-rows-[auto_1fr] gap-2.5 scroll-mt-20 [&_ul[data-slot=row-list]]:content-start">
      <h2 id={`${id}-h`} className="m-0 text-base font-semibold text-foreground">{title} <span className="font-normal tabular-nums text-muted-foreground">({count})</span></h2>
      {children}
    </section>
  );
}

export function Board({ groups, rows, unfolded, empty }: { groups: Groups & Record<Group, readonly string[]>; rows: Readonly<Record<string, BoardRow>>; unfolded: boolean; empty: React.ReactNode }) {
  // Decided when the page opens: a press may not unfold a list under the finger.
  const [laterOpen] = useState(groups.ready.length === 0 && groups.later.length <= 3);
  return (
    <WorkedRows groups={groups} exists={(id) => id in rows}>
      {(placed) => {
        const at = placed as Record<Group, readonly string[]>;
        const list = (g: Group, label: string) => (
          <div data-worklist={g} className="grid min-w-0 [&>ul]:max-w-none!">
            <RowList label={label}>{at[g].map((id) => <Row key={id} row={rows[id]} came={g === "ready" || g === "later"} />)}</RowList>
          </div>
        );
        // Who has to pay and who still comes beside each other from t3, the open visits under them; from t5 those two stand one above the other at
        // the left of the open visits, so a long list there leaves no empty column.
        const front = [
          at.owed.length > 0 && <Section key="belum-dibayar" id="belum-dibayar" title="Belum dibayar" count={groups.owed.length}>{list("owed", "Belum dibayar")}</Section>,
          at.ready.length + at.later.length > 0 && (
            <Section key="belum-datang" id="belum-datang" title="Belum datang" count={groups.ready.length + groups.later.length}>
              <div className="grid min-w-0 content-start gap-2.5">
                {/* who can be checked in now; the rest of the day's appointments wait closed under them, so they do not push the open visits away */}
                {at.ready.length > 0 && list("ready", "Belum datang")}
                {at.later.length > 0 && <Disclosure summary="Datang nanti" count={groups.later.length} open={laterOpen}><div className="mt-1 grid min-w-0">{list("later", "Datang nanti")}</div></Disclosure>}
              </div>
            </Section>
          ),
        ].filter((x) => x !== false);
        const cells = fillRows([
          ...(front.length > 0 ? [{ key: "depan", span: { t3: 12, t5: 4 } as Span, body: (
            // beside each other they end at one height; one above the other each ends with its last row
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 @t3/page:@max-t5/page:grid-cols-2 @t3/page:@max-t5/page:[&>:only-child]:col-span-2">{front}</div>
          ) }] : []),
          ...(at.open.length > 0 ? [{ key: "kunjungan", span: { t3: 12, t5: 8 } as Span, body: (
            <Section id="kunjungan" title="Sedang berjalan" count={groups.open.length}><div className="@container min-w-0">{list("open", "Sedang berjalan")}</div></Section>
          ) }] : []),
          ...(at.closed.length > 0 ? [{ key: "selesai", span: { t3: 12 } as Span, body: (
            <Disclosure id="selesai" tone="heading" summary="Selesai" count={groups.closed.length} open={unfolded}>
              <div className="@container mt-2.5 min-w-0">{list("closed", "Selesai")}</div>
            </Disclosure>
          ) }] : []),
        ]);
        return cells.length === 0 ? empty : <DashboardGrid>{cells.map(({ key, body, ...cell }) => <DashboardCell key={key} {...cell}>{body}</DashboardCell>)}</DashboardGrid>;
      }}
    </WorkedRows>
  );
}

const Row = ({ row, came }: { row: BoardRow; came: boolean }) => (came && row.came) || row.row;
