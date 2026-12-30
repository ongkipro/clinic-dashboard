// Ubah item katalog (UX-25): a new version from the active one. Editors only; refused while a
// clinical change waits (DEC-046 (3), also enforced by the database).
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { EDITORS, loadItem } from "../../data";
import { type Initial, VersionForm } from "../../forms";
import { RefusedPage } from "../../page-parts";

export const metadata: Metadata = { title: "Ubah Item Katalog" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = await loadItem(id);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <RefusedPage title="Ubah item" object="katalog" page="/katalog" />;
  if (p.kind === "not-found") notFound();
  if (!p.canEdit) return <RefusedPage title="Ubah item" object="perubahan katalog" roles={EDITORS} role={p.role} />;
  if (p.item.kind === "service") redirect(`/layanan/${p.item.id}/ubah`);
  // Review round 1 (P1): blocked only while a review waits. Without an active version (a first version
  // rejected or withdrawn) the form starts from the latest version and the clinical baseline is empty:
  // nothing clinical was ever approved, so any clinical content goes to review again.
  const active = p.versions.find((v) => v.state === "active");
  const a = active ?? p.versions[0];
  if (p.versions.some((v) => v.state === "pending_review") || !a) {
    return (
      <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageTitle title="Ubah item" back={{ label: a?.name ?? p.item.code, href: `/katalog/${p.item.id}` }} />
        <BlockedState reason="Perubahan klinis item ini masih menunggu review." unblock="Tunggu keputusan Penanggung Jawab Klinik atau tarik ajuannya di halaman item." />
      </main>
    );
  }
  const s = (n: number | null) => (n === null ? "" : String(n));
  const initial: Initial = {
    name: a.name, tax_category: a.taxCategory, tax_basis: a.taxBasis, normal_price: String(a.normalPrice), control_count: String(a.controlCount),
    control_validity_days: s(a.controlValidityDays), booking_dp_enabled: a.bookingDpEnabled, booking_dp_amount: s(a.bookingDpAmount), min_dp_pct: s(a.minDpPct),
    installments_allowed: a.installmentsAllowed, validity_days: s(a.validityDays), commission_scope: a.commissionScope,
    indications: a.indications ?? "", contraindications: a.contraindications ?? "", consent_template: a.consentTemplate ?? "", delegation: a.delegation ?? "",
  };
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title={`Ubah ${a.name}`} back={{ label: a.name, href: `/katalog/${p.item.id}` }}
        subtitle="Perubahan berlaku untuk transaksi berikutnya. Transaksi yang sudah ada tetap memakai harga dan data lama." />
      <VersionForm ctx={p.ctx} itemId={p.item.id} seen={p.versions[0]?.version} kind={p.item.kind} cancelHref={`/katalog/${p.item.id}`} initial={initial} defaults={p.defaults} pkp={p.pkp} canSeeClinical={p.seesClinical}
        clinicalActive={active
          ? { indications: initial.indications, contraindications: initial.contraindications, consent_template: initial.consent_template, delegation: initial.delegation }
          : { indications: "", contraindications: "", consent_template: "", delegation: "" }} />
    </main>
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<LoadingList label="Memuat item" />}>
      <Body params={params} />
    </Suspense>
  );
}
