// Belum Dijadwalkan (package_unscheduled): active packages with a session left and no appointment to come, so a course is not left half done. The
// owner and Central CS see every branch, the manager, the front desk and the BC the packages sold at the own branch. No amounts. Buat Janji opens
// Janji Baru with the patient; the BC, who does not book, opens the patient.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import type { DataColumn } from "../../../../../components/templates/data-table";
import { PersonCell } from "../../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../../components/templates/rows";
import { ListPage } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import type { UnscheduledPackage } from "../../../../../modules/packages/extension";
import { outline } from "../../../jadwal/daftar/view";
import { Main, NotOkState } from "../../frame";
import { day } from "../../labels";
import { loadUnscheduled, PLANNERS } from "../data";

const TITLE = "Belum Dijadwalkan";
export const metadata: Metadata = { title: TITLE };
const last = (x: UnscheduledPackage) => (x.last_on ? day(x.last_on) : x.not_started ? "Belum mulai" : "Tidak tercatat");
// The next session is due only after the last day of the package: the desk talks to the patient now (Perpanjang Paket is the manager's).
const tooLate = (x: UnscheduledPackage) => x.due_on > x.last_day;
const state = (x: UnscheduledPackage) => (tooLate(x) ? <StatusBadge tone="warning">Habis lebih dulu</StatusBadge> : x.due ? <StatusBadge tone="warning">Sudah waktunya</StatusBadge> : <StatusBadge tone="neutral">{`Mulai ${day(x.due_on)}`}</StatusBadge>);

async function Body() {
  const d = await loadUnscheduled();
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/kasir/paket-saldo" roles={[...PLANNERS] as Role[]} object="daftar ini" />;
  const back = d.role === "bc" || d.role === "central_cs" ? { label: "Tindak Lanjut", href: "/lead/tindak-lanjut" } : { label: "Paket & Saldo", href: "/kasir/paket-saldo" };
  const next = (x: UnscheduledPackage) => {
    if (!x.patient) return null;
    const of = <span className="sr-only">{` ${x.patient.name ?? x.patient.mrn}`}</span>;
    return d.role === "bc" ? <Link href={`/pasien/${x.patient.id}`} prefetch={false} className={outline}>Buka Pasien{of}</Link>
      : <Link href={`/jadwal/baru?${new URLSearchParams({ cabang: x.branch_id, pasien: x.patient.id, ...(x.due || tooLate(x) ? {} : { tanggal: x.due_on }) })}`} prefetch={false} className={`${outline} whitespace-nowrap`}>Buat Janji{of}</Link>;
  };
  const columns: [DataColumn<UnscheduledPackage>, ...DataColumn<UnscheduledPackage>[]] = [
    { id: "pasien", label: "Pasien", cell: (x) => <PersonCell name={x.patient?.name ?? "Pasien"} detail={x.patient?.mrn} href={x.patient ? `/pasien/${x.patient.id}` : undefined} /> },
    { id: "paket", label: "Paket", cell: (x) => x.name },
    { id: "sisa", label: "Sisa sesi", numeric: true, cell: (x) => String(x.left) },
    { id: "terakhir", label: "Sesi terakhir", cell: (x) => <span className="tabular-nums">{last(x)}</span> },
    { id: "berlaku", label: "Berlaku sampai", cell: (x) => <span className="tabular-nums">{day(x.last_day)}</span> },
    ...(d.role === "owner" || d.role === "central_cs" ? [{ id: "cabang", label: "Cabang penjual", cell: (x: UnscheduledPackage) => x.branch }] : []),
    { id: "status", label: "Sesi berikutnya", cell: state },
    { id: "aksi", label: "Aksi", numeric: true, cell: (x) => next(x) },
  ];
  return (
    <ListPage as="section" title={TITLE} back={back}
      subtitle={d.total === 0 ? "Paket yang masih punya sesi, tetapi pasiennya belum punya janji berikutnya." : `${d.total} paket masih punya sesi tanpa janji berikutnya, ${d.due} sudah waktunya.`}
      toolbar={d.rows.length > 0 && <p className="m-0 text-sm text-muted-foreground">{d.role === "bc" ? "Hubungi pasien, lalu minta front office membuat janjinya." : "Hubungi pasien, lalu tekan Buat Janji. Paketnya hilang dari daftar ini setelah janji disimpan."}</p>}
      state={d.rows.length ? { kind: "rows" } : { kind: "empty", message: "Semua paket yang masih punya sesi sudah punya janji berikutnya." }}>
      <TableOrRows label="Paket belum dijadwalkan" from="64em" columns={columns} rows={d.rows} rowKey={(x) => x.id}
        row={(x) => <WorkRow key={x.id} person name={x.patient?.name ?? "Pasien"} href={x.patient ? `/pasien/${x.patient.id}` : undefined} badge={state(x)} next={next(x)}
          detail={`${x.name} · sisa ${x.left} sesi · ${x.last_on ? `sesi terakhir ${day(x.last_on)}` : x.not_started ? "belum mulai" : "sesi terakhir tidak tercatat"} · berlaku sampai ${day(x.last_day)} · ${x.branch}`} />} />
      {d.total > d.rows.length && <p role="status" className="m-0 text-sm text-muted-foreground">{`Menampilkan ${d.rows.length} paket yang paling dulu waktunya.`}</p>}
    </ListPage>
  );
}
export default function BelumDijadwalkanPage() {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body /></Suspense></Main>;
}
