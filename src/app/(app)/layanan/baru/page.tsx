// Tambah layanan (UX-25, PR-88, T-034): Owner, Admin Pusat and Manager. Durations start at the SET-4
// defaults. With clinical fields or staff the first version waits for the facility head; with a recipe
// for the pharmacist (DEC-047). LEDGER-21 (P01): a new service never starts as exempt; a clinic without PKP starts taxable, which
// charges no VAT until the clinic registers, and a PKP clinic chooses.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { startTax } from "../../../../modules/tax/start";
import { RefusedPage } from "../../katalog/page-parts";
import { EDITORS, loadNew } from "../data";
import { ServiceForm } from "../forms";

export const metadata: Metadata = { title: "Tambah Layanan" };
// PROVISIONAL (P21): how long the free control of a new service can be planned; the editor changes it per service.
const CONTROL_DAYS = 30;
const EMPTY = { indications: "", contraindications: "", consent_template: "", delegation: "", aftercare_text: "", before_text: "", before_days: "" };

async function Body() {
  const p = await loadNew();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <RefusedPage title="Tambah Layanan" object="perubahan Master Layanan" roles={EDITORS} role={p.role} />;
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Tambah Layanan" back={{ label: "Master Layanan", href: "/layanan" }} subtitle="Isi nama, harga, dan durasinya. Bagian yang tertutup boleh dilengkapi nanti." />
      <ServiceForm ctx={p.ctx} itemId={null} pkp={p.pkp} cancelHref="/layanan" staff={p.staff} stock={p.stock} baseline={{ clinical: EMPTY, eligibility: [], recipe: [] }}
        initial={{ name: "", ...startTax(p.pkp), normal_price: "", control_count: String(p.controls), control_validity_days: p.controls > 0 ? String(CONTROL_DAYS) : "", booking_dp_enabled: false,
          booking_dp_amount: "", min_dp_pct: "", installments_allowed: false, validity_days: "", commission_scope: [], ...EMPTY,
          category: "", prep_min: String(p.durations.persiapan), treatment_min: String(p.durations.tindakan), buffer_min: String(p.durations.jeda), online_bookable: false, recall_after_days: "", resources: [], eligibility: [], recipe: [] }} />
    </main>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<LoadingList label="Memuat" />}>
      <Body />
    </Suspense>
  );
}
