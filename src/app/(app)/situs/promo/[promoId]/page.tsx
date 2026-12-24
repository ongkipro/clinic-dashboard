// Kode Promo › Ubah (19:128; HYG-AUDIT-48): new terms become the code's next version; the quota never drops below the uses.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { FormSection } from "../../../../../components/templates/form-page";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { loadPromo } from "../data";
import { CreatePromoForm, QuotaPromoForm } from "../forms";
import { promoFacts, rp } from "../labels";

export const metadata: Metadata = { title: "Ubah Kode Promo" };

async function Body({ params }: { params: Promise<{ promoId: string }> }) {
  const { promoId } = await params;
  const d = await loadPromo();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title="Ubah Kode Promo" object="Kode Promo" page="/situs/promo" role={d.role} />;
  const p = d.promos.find((x) => x.id === promoId);
  if (!p) notFound();
  const v = p.versions[0];
  const facts = promoFacts(p, d.items, d.branches);
  return (
    <>
      <PageTitle title={`Ubah ${p.code}`} back={{ label: "Kode Promo", href: "/situs/promo" }} status={facts.status}
        subtitle={`Terpakai ${p.used} dari ${p.quota}. Diskon diberikan ${rp(facts.given)}.`} />
      {/* as wide as the two columns of the form under it */}
      <div className="min-w-0 [&_[data-slot=form-section]]:max-w-none"><QuotaPromoForm ctx={d.ctx} promoId={p.id} code={p.code} quota={p.quota} used={p.used} /></div>
      {v && d.items.length > 0 ? (
        <CreatePromoForm ctx={d.ctx} items={d.items} branches={d.branches} edit={{
          promoId: p.id, code: p.code, validFrom: v.valid_from, validTo: v.valid_to, discountKind: v.discount_kind,
          discountValue: Number(v.discount_value), itemIds: v.item_ids, branchIds: v.branch_ids,
          perPatientLimit: v.per_patient_limit, maxDiscount: v.max_discount === null ? null : Number(v.max_discount),
          minSpend: v.min_spend === null ? null : Number(v.min_spend), payMethod: v.pay_method, payBank: v.pay_bank, birthdayMonth: v.birthday_month,
        }} />
      ) : <FormSection title="Syarat" description="Syarat bisa diubah setelah katalog punya layanan, produk, atau paket yang aktif.">{null}</FormSection>}
    </>
  );
}

export default function UbahPromoPage({ params }: { params: Promise<{ promoId: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
