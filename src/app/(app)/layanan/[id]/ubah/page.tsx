// Ubah layanan (UX-25, PR-88, T-034): a new version from the active one (or, with none, from the
// latest; the review baseline then is empty). Editors only; refused while a review waits (DEC-046
// (3), also enforced by the database).
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { RefusedPage } from "../../../katalog/page-parts";
import { EDITORS, loadService, type Version } from "../../data";
import { type Baseline, type Recipe, ServiceForm, type ServiceInitial } from "../../forms";

export const metadata: Metadata = { title: "Ubah Layanan" };

const s = (n: number | null) => (n === null ? "" : String(n));
const recipe = (v: Version) => v.materialFormula as Recipe;

/** ?bhp=<row>:<quantity> from Pemakaian Bahan (GF-4): that row starts with the proposed quantity; the review sees the change like any other. */
const proposed = (r: Recipe, bhp: unknown) => {
  const m = typeof bhp === "string" ? /^(\d{1,2}):(\d{1,6}(?:\.\d{1,3})?)$/.exec(bhp) : null;
  const qty = m ? Number(m[2]) : 0;
  return m && r[Number(m[1])] && qty > 0 ? r.map((x, i) => (i === Number(m[1]) ? { ...x, qty } : x)) : null;
};

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ bhp?: string | string[] }> }) {
  const { id } = await params;
  const p = await loadService(id, { staff: true });
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <RefusedPage title="Ubah layanan" object="perubahan Master Layanan" roles={EDITORS} role={p.role} />;
  if (p.kind === "not-found") notFound();
  if (!p.canEdit) return <RefusedPage title="Ubah layanan" object="perubahan Master Layanan" roles={EDITORS} role={p.role} />;
  const active = p.versions.find((v) => v.state === "active");
  const a = active ?? p.versions[0];
  if (p.versions.some((v) => v.state === "pending_review") || !a) {
    return (
      <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageTitle title="Ubah layanan" back={{ label: a?.name ?? p.item.code, href: `/layanan/${p.item.id}` }} />
        <BlockedState reason="Perubahan layanan ini masih menunggu review." unblock="Tunggu keputusannya atau tarik ajuannya di halaman layanan." />
      </main>
    );
  }
  const changed = proposed(recipe(a), (await searchParams).bhp);
  const initial: ServiceInitial = {
    name: a.name, tax_category: a.taxCategory, tax_basis: a.taxBasis, normal_price: String(a.normalPrice), control_count: String(a.controlCount),
    control_validity_days: s(a.controlValidityDays), booking_dp_enabled: a.bookingDpEnabled, booking_dp_amount: s(a.bookingDpAmount), booking_dp_new_only: a.bookingDpNewOnly, min_dp_pct: s(a.minDpPct),
    installments_allowed: a.installmentsAllowed, validity_days: s(a.validityDays), commission_scope: a.commissionScope,
    indications: a.indications ?? "", contraindications: a.contraindications ?? "", consent_template: a.consentTemplate ?? "", delegation: a.delegation ?? "",
    aftercare_text: a.aftercareText ?? "", before_text: a.beforeText ?? "", before_days: s(a.beforeDays), category: a.category ?? "", prep_min: s(a.prepMin), treatment_min: s(a.treatmentMin), buffer_min: s(a.bufferMin), recall_after_days: s(a.recallAfterDays),
    online_bookable: a.onlineBookable, resources: a.rows.resources.map((r) => `${r.kind}:${r.code}`), eligibility: a.rows.eligibility, recipe: changed ?? recipe(a),
  };
  const baseline: Baseline = active
    ? { clinical: { indications: initial.indications, contraindications: initial.contraindications, consent_template: initial.consent_template, delegation: initial.delegation, aftercare_text: initial.aftercare_text, before_text: initial.before_text, before_days: initial.before_days }, eligibility: active.rows.eligibility, recipe: recipe(active) }
    : { clinical: { indications: "", contraindications: "", consent_template: "", delegation: "", aftercare_text: "", before_text: "", before_days: "" }, eligibility: [], recipe: [] };
  // Named rows for staff the viewer cannot read (a manager and other-branch staff, 0151); the server keeps the kept ones (0154).
  const hidden = a.rows.eligibility.filter((e) => e.staffId && !p.staffNames[e.staffId]);
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title={`Ubah ${a.name}`} back={{ label: a.name, href: `/layanan/${p.item.id}` }}
        subtitle="Perubahan berlaku untuk booking dan transaksi berikutnya. Yang sudah ada tetap memakai harga dan data lama." />
      <ServiceForm ctx={p.ctx} itemId={p.item.id} seen={p.versions[0]?.version} pkp={p.pkp} cancelHref={`/layanan/${p.item.id}`} initial={initial} baseline={baseline} openRecipe={!!changed} staff={p.staff ?? []} stock={p.stock}
        hidden={hidden.filter((e) => p.keptStaffIds?.includes(e.staffId!))} dropped={hidden.length - hidden.filter((e) => p.keptStaffIds?.includes(e.staffId!)).length} />
    </main>
  );
}

export default function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ bhp?: string | string[] }> }) {
  return (
    <Suspense fallback={<LoadingList label="Memuat layanan" />}>
      <Body params={params} searchParams={searchParams} />
    </Suspense>
  );
}
