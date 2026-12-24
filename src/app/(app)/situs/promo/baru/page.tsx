// Kode Promo › Buat (PR-77, UX-50). After a save the form is empty again and says which code was stored.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { EmptyState, LoadingList, PermissionState } from "../../../../../components/ui/states";
import { loadPromo } from "../data";
import { CreatePromoForm } from "../forms";
import { PromoRules } from "../../../../../components/templates/promo-rules";

export const metadata: Metadata = { title: "Buat Kode Promo" };

async function Body() {
  const d = await loadPromo();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title="Buat Kode Promo" object="Kode Promo" page="/situs/promo" role={d.role} />;
  return (
    <>
      <PageTitle title="Buat Kode Promo" back={{ label: "Kode Promo", href: "/situs/promo" }} subtitle="Kode dipakai di kasir atau dikirim ke pasien yang sudah memberi izin." />
      {d.items.length === 0
        ? <EmptyState message="Kode promo butuh minimal satu layanan, produk, atau paket yang aktif, dan katalog belum punya." />
        : <><CreatePromoForm ctx={d.ctx} items={d.items} branches={d.branches} /><PromoRules message /></>}
    </>
  );
}

export default function BuatPromoPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body />
      </Suspense>
    </main>
  );
}
