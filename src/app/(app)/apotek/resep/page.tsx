// Resep Berlanjut (P17, rulebook 144 to 146): the prescriptions of this branch with medicine still to take, the rest of a part or an allowed repeat. The pharmacist
// asks three questions and requests the bill; the cashier bills it at Jual Cepat. Pharmacist only.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { DataColumn } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import type { PickupRow } from "../../../../modules/pharmacy/pickups";
import { activeZone } from "../../active-zone";
import { dayAt } from "../../branch-time";
import { NoBranch } from "../../ruang/no-branch";
import { loadPickups } from "../rx-data";
import { href, next, PickupLine, status, what } from "./row";
import { PickupSearch } from "./search";

const TITLE = "Resep Berlanjut";
export const metadata: Metadata = { title: "Resep Berlanjut" };

const columns = (tz: string): [DataColumn<PickupRow>, ...DataColumn<PickupRow>[]] => [
  { id: "pasien", label: "Pasien", cell: (x) => <PersonCell name={x.patient.name} detail={x.patient.mrn ?? undefined} href={href(x)} /> },
  { id: "obat", label: "Obat", cell: (x) => x.item.name },
  { id: "ambil", label: "Yang bisa diambil", cell: what },
  { id: "berlaku", label: "Resep berlaku sampai", cell: (x) => <span className="tabular whitespace-nowrap">{dayAt(x.valid_until, tz)}</span> },
  { id: "status", label: "Status", cell: status },
  { id: "aksi", label: "Aksi", numeric: true, cell: next },
];

async function Body() {
  const r = await loadPickups();
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "resep berlanjut", page: "/apotek/resep", role: r.role }} />;
  if (r.kind === "no-branch") return <NoBranch title={TITLE} />;
  if (r.kind === "not-found") notFound();
  const tz = await activeZone();
  const { rows, total } = r;
  return (
    <ListPage noun="resep" as="section" title={TITLE} subtitle="Resep yang masih punya sisa obat atau boleh diulang." toolbar={rows.length > 0 && <PickupSearch ctx={r.ctx} />}
      state={rows.length > 0 ? { kind: "rows" } : { kind: "empty", message: "Belum ada resep dengan sisa obat atau ulangan di cabang ini." }}>
      <TableOrRows label={TITLE} columns={columns(tz)} rows={rows} rowKey={(x) => x.item_id}
        row={(x) => <PickupLine key={x.item_id} x={x} />} />
      {total > rows.length && <p className="m-0 text-sm text-muted-foreground">{`Tampil ${rows.length} dari ${total}. Cari nama pasien untuk menemukan yang lain.`}</p>}
    </ListPage>
  );
}

export default function ResepBerlanjutPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} /></>}><Body /></Suspense>
      <WorklistRefresh />
    </main>
  );
}
