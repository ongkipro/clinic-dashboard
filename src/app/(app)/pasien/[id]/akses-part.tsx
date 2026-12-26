// Riwayat Akses (AU-people-settings-11): who opened the clinical data of this patient, on which day, from when to when and in which role. For the owner (every branch) and the
// facility head (their branches); patient_access_log decides. It says which kind of data was opened, never what stood in it.
import "server-only";
import Link from "next/link";
import type { Role } from "../../../../auth/policy";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import type { DataColumn } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { Button } from "../../../../components/ui/button";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { type PatientOpening, patientAccessLog } from "../../../../modules/audit/access-check";
import { shortDay } from "../../../../modules/clinical/plans/words";
import { clockAt } from "../../branch-time";
import { ownRead } from "../../pemeriksaan/own-read";
import { openedText } from "./opened-text";

const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground";
const role = (r: PatientOpening) => (r.role ? ROLE_LABEL[r.role as Role] ?? r.role : "KlinikMu");
const who = (r: PatientOpening) => r.staff ?? "Petugas KlinikMu";
const keyOf = (r: PatientOpening) => `${r.day}|${r.staff}|${r.role}|${r.branch}|${r.first_at}`;
function hours(r: PatientOpening): string {
  const [a, b] = [clockAt(r.first_at, r.timezone), clockAt(r.last_at, r.timezone)];
  return a === b ? a : `${a.replace(/ [A-Z]+$/, "")} sampai ${b}`;
}
const absent = (r: PatientOpening) => (r.present ? undefined : <StatusBadge tone="warning">Pasien tidak datang hari itu</StatusBadge>);
const columns: [DataColumn<PatientOpening>, ...DataColumn<PatientOpening>[]] = [
  { id: "hari", label: "Hari", cell: (r) => <span className="grid"><span className="font-medium">{shortDay(r.day)}</span><span className="text-xs tabular-nums text-muted-foreground">{hours(r)}</span></span> },
  { id: "staf", label: "Staf", cell: (r) => <PersonCell name={who(r)} role={role(r)} detail={role(r)} /> },
  { id: "dibuka", label: "Yang dibuka", fill: true, cell: (r) => <span className="grid justify-items-start gap-1"><span>{openedText(r.what)}</span>{absent(r)}</span> },
  { id: "cabang", label: "Cabang", cell: (r) => r.branch ?? "Kantor pusat" },
];

export async function AccessPart({ patient, before, every }: { patient: string; before: string | null; every: boolean }) {
  const d = await ownRead("patient-access-log", (db) => patientAccessLog(db, patient, before));
  if (!d) return <p className={muted}>Riwayat akses belum dapat ditampilkan. Muat ulang halaman.</p>;
  const at = `/pasien/${patient}?bagian=riwayat-akses`;
  return (
    <div className="grid min-w-0 gap-4">
      <p className={muted}>{`Siapa yang membuka data klinis pasien ini${every ? "" : " di cabang Anda"}. Satu baris untuk satu orang per hari.`}</p>
      {d.rows.length === 0 ? <p role="status" className={muted}>{before ? "Tidak ada catatan yang lebih lama." : "Belum ada yang membuka data klinis pasien ini."}</p> : (
        <TableOrRows label="Riwayat akses" columns={columns} rows={d.rows} rowKey={keyOf} row={(r) => (
          <WorkRow key={keyOf(r)} person name={who(r)} role={role(r)} badge={absent(r)} detail={[role(r), `${shortDay(r.day)}, ${hours(r)}`, r.branch, openedText(r.what)].filter(Boolean).join(" · ")} />
        )} />
      )}
      <div className="flex min-w-0 flex-wrap gap-2 empty:hidden">
        {before && <Button asChild variant="outline" size="sm"><Link href={at} prefetch={false} scroll={false} className="no-underline">Terbaru</Link></Button>}
        {d.next && <Button asChild variant="outline" size="sm"><Link href={`${at}&sebelum=${d.next}`} prefetch={false} scroll={false} className="no-underline">Lebih lama</Link></Button>}
      </div>
    </div>
  );
}
