// Tambah Pemasok (T-066 writer): purchasing, admin pusat and owner; a saved supplier opens.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { loadFrame } from "../../data";
import { SupplierForm } from "../../forms";
import { Fresh } from "../../form-parts";
import { branchQ, Main, NotOkState } from "../../frame";

export const metadata: Metadata = { title: "Tambah Pemasok · Pembelian" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { cabang } = await searchParams;
  const d = await loadFrame(typeof cabang === "string" ? cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Tambah Pemasok" page="/pembelian/pemasok" />;
  if (!d.p.can_supplier) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Tambah Pemasok" page="/pembelian/pemasok" />;
  return (
    <>
      <PageTitle title="Tambah Pemasok" subtitle="Bisa langsung dipilih saat membuat PO dan menerima barang." back={{ label: "Pemasok", href: `/pembelian/pemasok${branchQ(d.p.role, d.branch.id)}` }} />
      <Fresh><SupplierForm ctx={d.ctx} /></Fresh>
    </>
  );
}

export default function TambahPemasokPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
