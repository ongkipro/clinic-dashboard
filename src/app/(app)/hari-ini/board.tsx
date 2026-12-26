"use client";
// The lists of Hari Ini and their arrangement (ADAPTIVE.md 4.8). A client component because a row that was worked on keeps its place
// (templates/worked-row.tsx): what a row shows and every count come from the server. DOM order is reading order.
import Link from "next/link";
import { useState } from "react";
import { DashboardCell, DashboardGrid, fillRows, type Span } from "../../../components/dashboard/page";
import { RowList } from "../../../components/templates/templates";
import { type Groups, WorkedRows } from "../../../components/templates/worked-row";
import { Disclosure } from "../../../components/ui/disclosure";
import { FormInput } from "../../../components/ui/form-input";

// `came`: the short row of a visit, in place of the appointment it was a moment ago.
export type BoardRow = { row: React.ReactNode; came?: React.ReactNode; served?: boolean };
type Group = "owed" | "ready" | "later" | "open" | "served" | "older" | "closed";
type BoardLists = { groups: Groups & Record<Group, readonly string[]>; rows: Readonly<Record<string, BoardRow>>; unfolded: boolean; empty: React.ReactNode };
const OLDER = "hari-sebelumnya";
const FIRST = 12; // open visits in view, who came first on top; the others and who is being served are closed under them, with their count

// Two sections beside each other end at one height: the list card takes the room, its rows stay at the top.
function Section({ id, title, count, children }: { id: string; title: string; count: number; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="grid min-w-0 grid-rows-[auto_1fr] gap-2.5 scroll-mt-20 [&_ul[data-slot=row-list]]:content-start">
      <h2 id={`${id}-h`} className="m-0 text-base font-semibold text-foreground">{title} <span className="font-normal tabular-nums text-muted-foreground">({count})</span></h2>
      {children}
    </section>
  );
}

/** From the day card to the visits of earlier days: opens their closed list, or goes to the view that has them (`away`). */
export function OlderLink({ away, children }: { away: string | null; children: React.ReactNode }) {
  const className = "inline-flex min-h-[var(--target)] w-fit items-center text-sm font-medium text-primary tabular-nums underline-offset-2 hover:underline";
  return away ? <Link href={`${away}#${OLDER}`} className={className}>{children}</Link>
    : <a href={`#${OLDER}`} onClick={() => document.getElementById(OLDER)?.setAttribute("open", "")} className={className}>{children}</a>;
}

/** The board with its search field: rows whose name, No. RM or queue number has every typed word. `shown`: branch and view; another one starts its lists anew and keeps what was typed. */
export function Board({ shown, find, ...lists }: BoardLists & { shown: string; find: Readonly<Record<string, string>> }) {
  const [text, setText] = useState("");
  const typed = text.trim().toLocaleLowerCase("id").split(/\s+/).filter(Boolean);
  const hit = typed.length === 0 ? null : (id: string) => { const of = (find[id] ?? "").toLocaleLowerCase("id"); return typed.every((w) => of.includes(w)); };
  return (
    <>
      <FormInput type="search" aria-label="Cari di papan ini" placeholder="Cari nama, No. RM, atau nomor antrean" value={text} maxLength={80} autoComplete="off" onChange={(e) => setText(e.target.value)} className="min-[700px]:max-w-96" />
      <Lists key={shown} {...lists} hit={hit} text={text.trim()} />
    </>
  );
}

function Lists({ groups, rows, unfolded, empty, hit, text }: BoardLists & { hit: ((id: string) => boolean) | null; text: string }) {
  // Decided when the page opens: a press may not unfold a list under the finger.
  const [laterOpen] = useState(groups.ready.length === 0 && groups.later.length <= 3);
  const [olderOpen] = useState(groups.older.length > 0 && groups.owed.length + groups.ready.length + groups.later.length + groups.open.length + groups.served.length === 0);
  const [servedOpen] = useState(groups.open.length === 0);
  return (
    <WorkedRows groups={groups} exists={(id) => id in rows}>
      {(placed) => {
        const at = Object.fromEntries(Object.entries(placed).map(([g, ids]) => [g, hit ? ids.filter(hit) : ids])) as Record<Group, readonly string[]>;
        const n = (...g: Group[]) => g.reduce((s, x) => s + (hit ? at : groups)[x].length, 0); // the server's count, or what the search left
        const list = (g: Group, label: string, ids = at[g]) => (
          <div data-worklist={g} className="grid min-w-0 [&>ul]:max-w-none!">
            <RowList label={label}>{ids.map((id) => <Row key={id} row={rows[id]} came={g === "ready" || g === "later"} />)}</RowList>
          </div>
        );
        // Who has to pay and who still comes, one above the other: from t4 at the left of the open visits, so both begin on the first screen and a list
        // of one row leaves no empty box; below that over the whole width, where a row is one line.
        const front = [
          at.owed.length > 0 && <Section key="belum-dibayar" id="belum-dibayar" title="Belum dibayar" count={n("owed")}>{list("owed", "Belum dibayar")}</Section>,
          at.ready.length + at.later.length > 0 && (
            <Section key="belum-datang" id="belum-datang" title="Belum datang" count={n("ready", "later")}>
              <div className="grid min-w-0 content-start gap-2.5">
                {/* who can be checked in now; the rest of the day's appointments wait closed under them, so they do not push the open visits away */}
                {at.ready.length > 0 && list("ready", "Belum datang")}
                {at.later.length > 0 && <Disclosure summary="Datang nanti" count={n("later")} open={laterOpen || hit !== null}><div className="mt-1 grid min-w-0">{list("later", "Datang nanti")}</div></Disclosure>}
              </div>
            </Section>
          ),
        ].filter((x) => x !== false);
        const cells = fillRows([
          ...(front.length > 0 ? [{ key: "depan", span: { t3: 12, t4: 5, t5: 4 } as Span, body: <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">{front}</div> }] : []),
          ...(at.open.length + at.served.length > 0 ? [{ key: "kunjungan", span: { t3: 12, t4: 7, t5: 8 } as Span, body: (
            <Section id="kunjungan" title="Sedang berjalan" count={n("open", "served")}>
              <div className="@container grid min-w-0 content-start gap-2.5">
                {at.open.length > 0 && list("open", "Sedang berjalan", hit ? at.open : at.open.slice(0, FIRST))}
                {!hit && at.open.length > FIRST && <Disclosure summary={`Tampilkan ${at.open.length - FIRST} pasien lain yang menunggu atau perlu ditangani`}><div className="mt-1 grid min-w-0">{list("open", "Sedang berjalan, lanjutan", at.open.slice(FIRST))}</div></Disclosure>}
                {at.served.length > 0 && <Disclosure summary="Sedang ditangani petugas" count={n("served")} open={servedOpen || hit !== null}><div className="mt-1 grid min-w-0">{list("served", "Sedang ditangani petugas")}</div></Disclosure>}
              </div>
            </Section>
          ) }] : []),
          ...(at.older.length > 0 ? [{ key: "lama", span: { t3: 12 } as Span, body: (
            <Disclosure id={OLDER} tone="heading" summary="Belum ditutup dari hari sebelumnya" count={n("older")} open={olderOpen || hit !== null}>
              <div className="@container mt-2.5 min-w-0">{list("older", "Belum ditutup dari hari sebelumnya")}</div>
            </Disclosure>
          ) }] : []),
          ...(at.closed.length > 0 ? [{ key: "selesai", span: { t3: 12 } as Span, body: (
            <Disclosure id="selesai" tone="heading" summary="Selesai" count={n("closed")} open={unfolded || hit !== null}>
              <div className="@container mt-2.5 min-w-0">{list("closed", "Selesai")}</div>
            </Disclosure>
          ) }] : []),
        ]);
        if (cells.length === 0 && hit) return <p role="status" className="m-0 text-sm text-muted-foreground">{`Tidak ada "${text}" di tampilan ini. `}<Link href={`/pasien?${new URLSearchParams({ q: text })}`} prefetch={false} className="inline-flex min-h-[var(--target)] items-center font-medium text-primary underline-offset-2 hover:underline">Cari di Pasien</Link></p>;
        return cells.length === 0 ? empty : <DashboardGrid>{cells.map(({ key, body, ...cell }) => <DashboardCell key={key} {...cell}>{body}</DashboardCell>)}</DashboardGrid>;
      }}
    </WorkedRows>
  );
}

const Row = ({ row, came }: { row: BoardRow; came: boolean }) => (came && row.came) || row.row;
