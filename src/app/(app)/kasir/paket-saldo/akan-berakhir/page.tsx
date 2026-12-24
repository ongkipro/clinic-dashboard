// Paket Akan Berakhir (P18; RULEBOOK no. 34): packages with unused sessions whose last day is at most 14 days away, so the clinic can offer an
// appointment in time. The owner sees every branch, a manager the packages sold at the own branch.
import type { Metadata } from "next";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import type { DataColumn } from "../../../../../components/templates/data-table";
import { PersonCell } from "../../../../../components/templates/person";
import { TableOrRows } from "../../../../../components/templates/rows";
import { ListPage, Row } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import type { ExpiringPackage } from "../../../../../modules/packages/extension";
import { Main, NotOkState } from "../../frame";
import { day } from "../../labels";
import { READERS, loadExpiring } from "../data";

export const metadata: Metadata = { title: "Paket Akan Berakhir — Clinic Dashboard" };
const at = (x: ExpiringPackage) => (x.patient ? `/kasir/paket-saldo/${x.patient.id}` : "/kasir/paket-saldo");
const COLUMNS: [DataColumn<ExpiringPackage>, ...DataColumn<ExpiringPackage>[]] = [
  { id: "pasien", label: "Pasien", cell: (x) => <PersonCell name={x.patient?.name ?? "Pasien"} detail={x.patient?.mrn} href={at(x)} /> },
  { id: "paket", label: "Paket", cell: (x) => x.name },
  { id: "sisa", label: "Sisa sesi", numeric: true, cell: (x) => String(x.left) },
  { id: "akhir", label: "Hari terakhir", cell: (x) => <span className="tabular-nums">{day(x.last_day)}</span> },
  { id: "cabang", label: "Cabang penjual", cell: (x) => x.branch },
  { id: "perpanjang", label: "Perpanjangan", cell: (x) => (x.extended ? "Sudah dipakai" : "Belum dipakai") },
];

async function Body() {
  const d = await loadExpiring();
  if (d.kind !== "ok") return <NotOkState d={d} title="Paket Akan Berakhir" page="/kasir/paket-saldo" roles={[...READERS] as Role[]} object="daftar ini" />;
  return (
    <ListPage as="section" title="Paket Akan Berakhir" back={{ label: "Paket & Saldo", href: "/kasir/paket-saldo" }}
      subtitle={`Paket dengan sesi tersisa yang berakhir dalam ${d.days} hari. Hubungi pasien untuk membuat janji.`}
      state={d.rows.length ? { kind: "rows" } : { kind: "empty", message: `Tidak ada paket yang berakhir dalam ${d.days} hari.` }}>
      <TableOrRows label="Paket akan berakhir" columns={COLUMNS} rows={d.rows} rowKey={(x) => x.id}
        row={(x) => <Row key={x.id} href={at(x)} title={x.patient?.name ?? "Pasien"} subtitle={`${x.name} · sisa ${x.left} sesi · sampai ${day(x.last_day)} · ${x.branch}`} />} />
    </ListPage>
  );
}
export default function AkanBerakhirPage() {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body /></Suspense></Main>;
}
