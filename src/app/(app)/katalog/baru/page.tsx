// Tambah item katalog (UX-25): Owner, Admin Pusat and Manager. With clinical fields the first
// version waits for clinical review before the item can be sold (PR-41, DEC-046).
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { loadCatalog } from "../data";
import { VersionForm } from "../forms";
import { KIND_LABEL } from "../labels";

export const metadata: Metadata = { title: "Tambah Item Katalog — Clinic Dashboard" };
const EMPTY = { indications: "", contraindications: "", consent_template: "", delegation: "" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // ?jenis= preselects the kind (audit V2 P2: "Buat Paket" lands on a package form).
  const q = await searchParams;
  const kind = typeof q.jenis === "string" && KIND_LABEL[q.jenis] ? q.jenis : "service";
  const p = await loadCatalog();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden" || !p.canEdit) return <PermissionState object="perubahan katalog" />;
  return (
    <main className="mx-auto grid w-full max-w-[760px] min-w-0 gap-4">
      <PageTitle title={kind === "package" ? "Tambah Paket" : "Tambah Item Katalog"} />
      {/* GAP-07: many items at once from a spreadsheet (Owner, Admin Pusat). */}
      {kind !== "package" && (p.role === "owner" || p.role === "admin_pusat") && (
        <p className="m-0 text-[var(--label-2)]">
          Banyak item sekaligus? <Link href="/katalog/impor" className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Impor dari Spreadsheet</Link>
        </p>
      )}
      <VersionForm ctx={p.ctx} itemId={null} canSeeClinical={p.seesClinical} clinicalActive={EMPTY} defaultKind={kind}
        initial={{ name: "", tax_category: "", tax_basis: "", normal_price: "", control_count: "0", control_validity_days: "", booking_dp_enabled: false,
          booking_dp_amount: "", min_dp_pct: "", installments_allowed: false, validity_days: "", commission_scope: [], ...EMPTY }} />
    </main>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<LoadingList label="Memuat" />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
