// Sisa Bahan (PR-16, PR-17; PLAN rank 25): the room materials of the active branch with something left after the treatment, oldest first, and
// the returns still waiting for the pharmacist. Doctor, nurse, therapist. One row opens the request, where the leftover is returned or discarded.
import type { Metadata } from "next";
import { activeZone } from "../../active-zone";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BeresScene } from "../../../../components/art/scenes";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { leftOf } from "../../../../modules/inventory/materials/leftovers";
import { RowLink } from "../../pemeriksaan/row-link";
import { CLINICAL_CONTROL } from "../labels";
import { NoBranch } from "../no-branch";
import { loadLeftovers } from "./data";
import { amount, when } from "./labels";

export const metadata: Metadata = { title: "Sisa Bahan" };
const TITLE = "Sisa Bahan";

async function Body() {
  const tz = await activeZone();
  const d = await loadLeftovers();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "sisa bahan", page: "/ruang/sisa", role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title={TITLE} />;
  type Request = (typeof d.requests)[number];
  const left = (r: Request) => r.lines.filter((l) => leftOf(r, l.id) > 0).map((l) => `${l.name} · ${amount(leftOf(r, l.id), l.unit)}`);
  const href = (r: Request) => `/ruang/sisa/${r.id}`;
  const status = (r: Request) => (left(r).length > 0 ? <StatusBadge tone="warning">Perlu dicatat</StatusBadge> : <StatusBadge tone="neutral">Menunggu apoteker</StatusBadge>);
  const rest = (r: Request) => (left(r).length > 0 ? left(r).join(", ") : "Semua sisa sudah dikembalikan");
  const next = (r: Request) => <RowLink href={href(r)} name={r.patient_name} step={left(r).length > 0 ? "Catat Sisa" : undefined} className={`${CLINICAL_CONTROL} px-5`} />;
  return (
    <ListPage as="section" title={TITLE} noun="tindakan" subtitle="Bahan yang tersisa setelah tindakan: kembalikan atau buang."
      state={d.requests.length === 0 ? { kind: "empty", message: "Tidak ada sisa bahan. Sisa muncul di sini setelah hasil tindakan disimpan.", art: <BeresScene /> } : { kind: "rows" }}>
      <TableOrRows label={TITLE} rows={d.requests} rowKey={(r) => r.id}
        columns={[
          { id: "pasien", label: "Pasien", cell: (r) => <PersonCell name={r.patient_name} detail={r.patient_mrn} href={href(r)} /> },
          { id: "ruang", label: "Ruang", cell: (r) => r.room_depot },
          { id: "dikeluarkan", label: "Dikeluarkan", cell: (r) => when(r.issued_at ?? r.requested_at, tz) },
          { id: "status", label: "Status", cell: status },
          { id: "sisa", label: "Sisa", fill: true, cell: rest },
          { id: "aksi", label: "Aksi", numeric: true, cell: next },
        ]}
        row={(r) => (
          <WorkRow key={r.id} person name={r.patient_name} href={href(r)} badge={status(r)} detail={`${r.patient_mrn} · ${r.room_depot} · ${when(r.issued_at ?? r.requested_at, tz)}`} next={next(r)}>
            <p className="m-0 text-sm [overflow-wrap:anywhere]">{left(r).length > 0 ? `Sisa ${rest(r)}` : rest(r)}</p>
          </WorkRow>
        )} />
      {d.total > d.requests.length && <p className="m-0 text-xs text-muted-foreground">{`Menampilkan ${d.requests.length} terlama dari ${d.total}.`}</p>}
    </ListPage>
  );
}

export default function SisaPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} /></>}><Body /></Suspense>
    </main>
  );
}
