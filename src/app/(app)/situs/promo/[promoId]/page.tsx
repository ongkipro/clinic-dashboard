// Kode Promo › Ubah (19:128; HYG-AUDIT-48): new terms become the code's next version; the quota never drops below the uses.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { FormSection } from "../../../../../components/templates/form-page";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { loadPromo } from "../data";
import { CreatePromoForm, QuotaPromoForm, TogglePromoButton } from "../forms";
import { promoFacts, rp } from "../labels";

export const metadata: Metadata = { title: "Ubah Kode Promo" };

type Props = { params: Promise<{ promoId: string }>; searchParams: Promise<{ tersimpan?: string | string[] }> };
async function Body({ params, searchParams }: Props) {
  const { promoId } = await params;
  const { tersimpan } = await searchParams; // the code was just made (createPromoAction)
  const d = await loadPromo();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title="Ubah Kode Promo" object="Kode Promo" page="/situs/promo" role={d.role} />;
  const p = d.promos.find((x) => x.id === promoId);
  if (!p) notFound();
  const v = p.versions[0];
  const facts = promoFacts(p, d.items, d.branches);
  return (
    <>
      <PageTitle title={`Ubah ${p.code}`} back={{ label: "Kode Promo", href: "/situs/promo" }} status={facts.status} actionSlot={<TogglePromoButton ctx={d.ctx} promoId={p.id} code={p.code} active={p.active} variant="outline" />}
        subtitle={`Terpakai ${p.used} dari ${p.quota}. Diskon diberikan ${rp(facts.given)}.`} />
      {tersimpan === "1" && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success">{`Kode promo ${p.code} tersimpan. Pakai di kasir atau kirim lewat pesan.`}</p>}
      {/* as wide as the two columns of the form under it */}
      <div className="min-w-0 [&_[data-slot=form-section]]:max-w-none"><QuotaPromoForm ctx={d.ctx} promoId={p.id} code={p.code} quota={p.quota} used={p.used} /></div>
      {v && d.items.length > 0 ? (
        <CreatePromoForm ctx={d.ctx} items={d.items} branches={d.branches} edit={{
          promoId: p.id, code: p.code, validFrom: v.valid_from, validTo: v.valid_to, discountKind: v.discount_kind,
          discountValue: Number(v.discount_value), itemIds: v.item_ids, branchIds: v.branch_ids,
          perPatientLimit: v.per_patient_limit, maxDiscount: v.max_discount === null ? null : Number(v.max_discount),
          minSpend: v.min_spend === null ? null : Number(v.min_spend), payMethod: v.pay_method, payBank: v.pay_bank, birthdayMonth: v.birthday_month,
          onDays: v.on_days, fromTime: v.from_time, toTime: v.to_time, firstTime: v.first_time, withItemIds: v.with_item_ids, minItems: v.min_items,
        }} />
      ) : <FormSection title="Syarat" description="Syarat bisa diubah setelah katalog punya layanan, produk, atau paket yang aktif.">{null}</FormSection>}
    </>
  );
}

export default function UbahPromoPage({ params, searchParams }: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
