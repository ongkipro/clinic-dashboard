// Serahkan (UX-10, 19:135; T-065): prepared items at the active branch, each → its detail (seven checks, label,
// counselling, hand over); today's handed items below. Pharmacist only. A table from 48em of its own width, rows below that.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { type DataColumn, UntilTier } from "../../../../components/templates/data-table";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import type { HandoverList } from "../../../../modules/pharmacy/pharmacy";
import { activeZone } from "../../active-zone";
import { clockAt } from "../../branch-time";
import { RowLink } from "../../pemeriksaan/row-link";
import { Section } from "../../pemeriksaan/section";
import { NoBranch } from "../../ruang/no-branch";
import { amount } from "../../ruang/sisa/labels";
import { loadHandover } from "../data";
import { CallForm } from "../forms";
import { emptyShelf } from "../empty";
import { BLOCKER_LABEL, blockerTone, STATE_LABEL } from "../labels";
import { waitsFor } from "../together";
import { WhoCell } from "../who";

export const metadata: Metadata = { title: "Serahkan" };

type Item = HandoverList["prepared"][number];
const href = (x: Item) => `/apotek/serahkan/${x.id}`;
const who = (x: Item) => x.patient.mrn ?? (x.patient.patient_id ? "Tanpa No. RM" : "Tanpa nama pasien");
const qty = (x: Item) => amount(Number(x.quantity), x.item.unit);
const next = (x: Item) => <RowLink href={href(x)} name={`${x.item.name}, ${x.patient.name}`} step={x.state === "handed" ? undefined : "Serahkan"} />;
const COLUMNS: [DataColumn<Item>, ...DataColumn<Item>[]] = [
  { id: "pasien", label: "Pasien", cell: (x) => <WhoCell patient={x.patient} detail={who(x)} href={href(x)} /> },
  { id: "barang", label: "Barang", cell: (x) => <>{x.item.name}<UntilTier at="t3">{qty(x)}</UntilTier></> },
  { id: "jumlah", label: "Jumlah", numeric: true, at: "t3", cell: qty },
];
const status = (x: Item) => (x.blocker ? <StatusBadge tone={blockerTone(x.blocker)}>{BLOCKER_LABEL[x.blocker]}</StatusBadge> : <StatusBadge tone="warning">{STATE_LABEL.prepared}</StatusBadge>);
const AKSI: DataColumn<Item> = { id: "aksi", label: "Aksi", numeric: true, cell: next };
const READY: typeof COLUMNS = [...COLUMNS, { id: "status", label: "Status", cell: status }, AKSI];
const handed = (tz: string): typeof COLUMNS => [...COLUMNS, { id: "jam", label: "Diserahkan", numeric: true, cell: (x) => clockAt(x.handed_at!, tz) }, AKSI];

async function Body() {
  const d = await loadHandover();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Serahkan" state={{ kind: "permission", object: "apotek", page: "/apotek/serahkan", role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title="Serahkan" />;
  const l = d.list;
  const tz = await activeZone();
  const empty = l.prepared.length === 0 && l.handed_today.length === 0;
  return (
    <ListPage pair as="section" title="Serahkan" subtitle={`Obat dan produk yang sudah siap untuk pasien di ${l.branch_name}.`}
      state={empty ? { ...emptyShelf(`Belum ada yang siap diserahkan di ${l.branch_name}.`), action: "Buka Siapkan", actionHref: "/apotek/siapkan" } : { kind: "rows" }}>
      <Section id="siap-diserahkan" title="Siap diserahkan" description={l.prepared.length > 0 ? `${l.prepared.length} barang` : undefined}>
        {l.prepared.length === 0 ? <p role="status" className="m-0 text-sm text-muted-foreground">Tidak ada yang menunggu diserahkan.</p> : (
          <TableOrRows from="40em" label="Siap diserahkan" columns={READY} rows={l.prepared} rowKey={(x) => x.id}
            row={(x) => <WorkRow key={x.id} person={!!x.patient.patient_id} name={x.patient.name} href={href(x)} badge={x.blocker ? status(x) : undefined} detail={`${x.item.name} · ${qty(x)} · ${who(x)}`} next={next(x)} />} />
        )}
      </Section>
      {d.calls.tickets.length > 0 && (
        <Section id="panggil" title="Panggil pasien" description="Nomornya muncul di layar ruang tunggu.">
          {d.calls.rooms.length === 0 ? <p role="status" className="m-0 text-sm text-muted-foreground">Belum ada Ruang farmasi di cabang ini, jadi pasien belum bisa dipanggil dari sini. Minta manajer menambahkannya di Pengaturan, Data Cabang, bagian Ruang &amp; Alat.</p> : (
            <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
              {d.calls.tickets.map((t) => {
                const mine = l.prepared.filter((x) => x.patient.visit_id === t.visit_id);
                const ready = mine.filter((x) => waitsFor(x) === null);
                return (
                  <li key={t.visit_id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2">
                    <span className="min-w-0 text-sm [overflow-wrap:anywhere]"><span className="font-medium tabular-nums">{t.number}</span>{` ${mine[0]?.patient.name ?? ""}`}
                      <span className="block text-xs text-muted-foreground">{[`${mine.length} barang siap`, t.called_at && `dipanggil ${clockAt(t.called_at, tz)}`].filter(Boolean).join(" · ")}</span></span>
                    <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
                      {ready.length >= 2 && (
                        <Link href={`/apotek/serahkan/${ready[0].id}/semua`} prefetch={false} className={cn(buttonVariants({ variant: "outline" }), "no-underline")}>
                          {`Serahkan Semua yang Siap (${ready.length})`}
                        </Link>
                      )}
                      <CallForm ctx={d.ctx} visit={t.visit_id} number={t.number} name={mine[0]?.patient.name ?? ""} rooms={d.calls.rooms} called={t.called_at} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
      )}
      {l.handed_today.length > 0 && (
        <Section id="diserahkan-hari-ini" title="Diserahkan hari ini" description={`${l.handed_today.length} barang`}>
          <TableOrRows from="40em" label="Diserahkan hari ini" columns={handed(tz)} rows={l.handed_today} rowKey={(x) => x.id}
            row={(x) => <WorkRow key={x.id} person={!!x.patient.patient_id} name={x.patient.name} href={href(x)} detail={`${x.item.name} · ${qty(x)} · ${clockAt(x.handed_at!, tz)}`} />} />
        </Section>
      )}
    </ListPage>
  );
}

export default function SerahkanPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Serahkan" /><LoadingList rows={4} /></>}>
        <Body />
      </Suspense>
      <WorklistRefresh />
    </main>
  );
}
