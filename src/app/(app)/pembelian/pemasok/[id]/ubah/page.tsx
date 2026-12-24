// Ubah Pemasok: contact, terms and whether it can still be chosen (T-066 writer); purchasing, admin pusat and owner.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { loadSupplier } from "../../../data";
import { SupplierForm } from "../../../forms";
import { Fresh } from "../../../form-parts";
import { Main, NotOkState } from "../../../frame";

export const metadata: Metadata = { title: "Ubah Pemasok · Pembelian" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadSupplier(id);
  if (d.kind !== "ok") return <NotOkState d={d} title="Ubah Pemasok" page="/pembelian/pemasok" />;
  if (!d.p.can_supplier) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Ubah Pemasok" page="/pembelian/pemasok" />;
  return (
    <>
      <PageTitle title="Ubah Pemasok" subtitle="Nama, syarat bayar, dan kontak pemasok ini." back={{ label: d.supplier.name, href: `/pembelian/pemasok/${d.supplier.id}` }} />
      <Fresh><SupplierForm ctx={d.ctx} s0={d.supplier} /></Fresh>
    </>
  );
}

export default function UbahPemasokPage({ params }: { params: Promise<{ id: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
