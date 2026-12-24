// Serahkan (UX-10, 19:135; T-065): prepared items at the active branch, each → its detail (seven checks, label,
// counselling, hand over); today's handed items below. Pharmacist only. A table from 48em of its own width, rows below that.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { DataColumn } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import type { HandoverList } from "../../../../modules/pharmacy/pharmacy";
import { RowLink } from "../../pemeriksaan/row-link";
import { Section } from "../../pemeriksaan/section";
import { NoBranch } from "../../ruang/no-branch";
import { amount } from "../../ruang/sisa/labels";
import { loadHandover } from "../data";
import { emptyShelf } from "../empty";
import { BLOCKER_LABEL, blockerTone, STATE_LABEL } from "../labels";

export const metadata: Metadata = { title: "Serahkan" };

const time = (iso: string) => new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso));

type Item = HandoverList["prepared"][number];
const href = (x: Item) => `/apotek/serahkan/${x.id}`;
const who = (x: Item) => x.patient.mrn ?? (x.patient.patient_id ? "Tanpa No. RM" : "Tanpa nama pasien");
const qty = (x: Item) => amount(Number(x.quantity), x.item.unit);
const next = (x: Item) => <RowLink href={href(x)} name={`${x.item.name}, ${x.patient.name}`} step={x.state === "handed" ? undefined : "Serahkan"} />;
const COLUMNS: [DataColumn<Item>, ...DataColumn<Item>[]] = [
  { id: "pasien", label: "Pasien", cell: (x) => <PersonCell name={x.patient.name} detail={who(x)} href={href(x)} /> },
  { id: "barang", label: "Barang", cell: (x) => x.item.name },
  { id: "jumlah", label: "Jumlah", numeric: true, cell: qty },
];
const status = (x: Item) => (x.blocker ? <StatusBadge tone={blockerTone(x.blocker)}>{BLOCKER_LABEL[x.blocker]}</StatusBadge> : <StatusBadge tone="warning">{STATE_LABEL.prepared}</StatusBadge>);
const AKSI: DataColumn<Item> = { id: "aksi", label: "Aksi", numeric: true, cell: next };
const READY: typeof COLUMNS = [...COLUMNS, { id: "status", label: "Status", cell: status }, AKSI];
const HANDED: typeof COLUMNS = [...COLUMNS, { id: "jam", label: "Diserahkan", numeric: true, cell: (x) => time(x.handed_at!) }, AKSI];

async function Body() {
  const d = await loadHandover();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Serahkan" state={{ kind: "permission", object: "apotek", page: "/apotek/serahkan", role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title="Serahkan" />;
  const l = d.list;
  const empty = l.prepared.length === 0 && l.handed_today.length === 0;
  return (
    <ListPage pair as="section" title="Serahkan" subtitle={`Obat dan produk yang sudah siap untuk pasien di ${l.branch_name}.`}
      state={empty ? { ...emptyShelf(`Belum ada yang siap diserahkan di ${l.branch_name}.`), action: "Buka Siapkan", actionHref: "/apotek/siapkan" } : { kind: "rows" }}>
      <Section id="siap-diserahkan" title="Siap diserahkan" description={l.prepared.length > 0 ? `${l.prepared.length} barang` : undefined}>
        {l.prepared.length === 0 ? <p role="status" className="m-0 text-sm text-muted-foreground">Tidak ada yang menunggu diserahkan.</p> : (
          <TableOrRows label="Siap diserahkan" columns={READY} rows={l.prepared} rowKey={(x) => x.id}
            row={(x) => <WorkRow key={x.id} person name={x.patient.name} href={href(x)} badge={x.blocker ? status(x) : undefined} detail={`${x.item.name} · ${qty(x)} · ${who(x)}`} next={next(x)} />} />
        )}
      </Section>
      {l.handed_today.length > 0 && (
        <Section id="diserahkan-hari-ini" title="Diserahkan hari ini" description={`${l.handed_today.length} barang`}>
          <TableOrRows label="Diserahkan hari ini" columns={HANDED} rows={l.handed_today} rowKey={(x) => x.id}
            row={(x) => <WorkRow key={x.id} person name={x.patient.name} href={href(x)} detail={`${x.item.name} · ${qty(x)} · ${time(x.handed_at!)}`} />} />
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
