// Catat Izin: a supplier's licence and certificate, needed before medicine is ordered from it (STOCK-29, 0234). Purchasing, admin pusat, owner,
// pharmacist. A new record replaces the old one; the old ones stay on the supplier's page.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "../../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../../components/ui/states";
import { loadSupplier } from "../../../data";
import { Fresh } from "../../../forms";
import { Main, NotOkState } from "../../../frame";
import { LicenceForm } from "../../../rules-forms";

export const metadata: Metadata = { title: "Catat Izin Pemasok — Pembelian — Clinic Dashboard" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadSupplier(id);
  if (d.kind !== "ok") return <NotOkState d={d} title="Catat Izin Pemasok" page="/pembelian/pemasok" />;
  if (!d.licences.can_record && !d.licences.cash) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Catat Izin Pemasok" page="/pembelian/pemasok" />;
  return (
    <>
      <PageTitle title="Catat Izin Pemasok" subtitle={d.supplier.name} back={{ label: d.supplier.name, href: `/pembelian/pemasok/${id}` }} />
      {d.licences.cash ? <BlockedState reason="Pembelian Tunai bukan pemasok obat" unblock="Obat hanya dibeli dari pabrik atau distributor yang berizin" /> : <Fresh key={id}><LicenceForm ctx={d.ctx} supplier={id} /></Fresh>}
    </>
  );
}

export default function IzinPemasokPage({ params }: { params: Promise<{ id: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
