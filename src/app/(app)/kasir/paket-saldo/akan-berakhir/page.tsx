// Paket Akan Berakhir (P18; RULEBOOK no. 34): packages with unused sessions whose last day is at most 14 days away, so the clinic can offer an
// appointment in time. The owner sees every branch, a manager the packages sold at the own branch.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { type DataColumn, UntilTier } from "../../../../../components/templates/data-table";
import { PersonCell } from "../../../../../components/templates/person";
import { TableOrRows } from "../../../../../components/templates/rows";
import { ListPage, Row } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { LoadingList } from "../../../../../components/ui/states";
import type { ExpiringPackage } from "../../../../../modules/packages/extension";
import { Main, NotOkState } from "../../frame";
import { day } from "../../labels";
import { EXTENDERS, loadExpiring } from "../data";

export const metadata: Metadata = { title: "Paket Akan Berakhir" };
const at = (x: ExpiringPackage) => (x.patient ? `/kasir/paket-saldo/${x.patient.id}` : "/kasir/paket-saldo");
// The subtitle asks to call: the number stands on the profile, the appointment is made from here.
const small = (variant: "ghost" | "outline") => cn(buttonVariants({ variant, size: "sm" }), "no-underline");
const Next = ({ p }: { p: NonNullable<ExpiringPackage["patient"]> }) => (
  <div className="ml-auto flex w-max items-center gap-2">
    <Link href={`/pasien/${p.id}`} prefetch={false} className={small("ghost")}>Hubungi<span className="sr-only">{` ${p.name ?? "pasien"}, nomornya di profil`}</span></Link>
    <Link href={`/jadwal/baru?pasien=${p.id}`} prefetch={false} className={small("outline")}>Buat Janji<span className="sr-only">{` ${p.name ?? "pasien"}`}</span></Link>
  </div>
);
const extension = (x: ExpiringPackage) => (x.extended ? "perpanjangan sudah dipakai" : "perpanjangan belum dipakai");
const COLUMNS: [DataColumn<ExpiringPackage>, ...DataColumn<ExpiringPackage>[]] = [
  { id: "pasien", label: "Pasien", cell: (x) => <PersonCell name={x.patient?.name ?? "Pasien"} detail={<>{x.patient?.mrn}<UntilTier at="t4">{`Dijual di ${x.branch} · ${extension(x)}`}</UntilTier></>} href={at(x)} /> },
  { id: "paket", label: "Paket", cell: (x) => x.name },
  { id: "sisa", label: "Sisa sesi", numeric: true, cell: (x) => String(x.left) },
  { id: "akhir", label: "Hari terakhir", cell: (x) => <span className="tabular-nums">{day(x.last_day)}</span> },
  { id: "cabang", label: "Cabang penjual", at: "t4", cell: (x) => x.branch },
  { id: "perpanjang", label: "Perpanjangan", at: "t4", cell: (x) => (x.extended ? "Sudah dipakai" : "Belum dipakai") },
  { id: "aksi", label: "Aksi", numeric: true, cell: (x) => x.patient && <Next p={x.patient} /> },
];

async function Body() {
  const d = await loadExpiring();
  if (d.kind !== "ok") return <NotOkState d={d} title="Paket Akan Berakhir" page="/kasir/paket-saldo" roles={[...EXTENDERS] as Role[]} object="daftar ini" />;
  return (
    <ListPage noun="paket" as="section" title="Paket Akan Berakhir" back={{ label: "Paket & Saldo", href: "/kasir/paket-saldo" }}
      subtitle={`Sesi masih tersisa dan berakhir dalam ${d.days} hari. Hubungi pasiennya.`}
      state={d.rows.length ? { kind: "rows" } : { kind: "empty", message: `Tidak ada paket yang berakhir dalam ${d.days} hari.` }}>
      <TableOrRows label="Paket akan berakhir" columns={COLUMNS} rows={d.rows} rowKey={(x) => x.id}
        row={(x) => <Row key={x.id} href={at(x)} title={x.patient?.name ?? "Pasien"} subtitle={`${x.name} · sisa ${x.left} sesi · sampai ${day(x.last_day)} · ${x.branch}`} />} />
    </ListPage>
  );
}
export default function AkanBerakhirPage() {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body /></Suspense></Main>;
}
