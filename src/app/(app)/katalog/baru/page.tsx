// Tambah item katalog (UX-25): Owner, Admin Pusat and Manager. With clinical fields the first
// version waits for clinical review before the item can be sold (PR-41, DEC-046).
import type { Metadata } from "next";
import { FileUp } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { EDITORS, loadCatalog } from "../data";
import { VersionForm } from "../forms";
import { KIND_LABEL } from "../labels";
import { RefusedPage } from "../page-parts";

export const metadata: Metadata = { title: "Tambah Item Katalog" };
const EMPTY = { indications: "", contraindications: "", consent_template: "", delegation: "" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // ?jenis= preselects the kind (audit V2 P2: "Buat Paket" lands on a package form).
  const q = await searchParams;
  const kind = typeof q.jenis === "string" && KIND_LABEL[q.jenis] ? q.jenis : "product";
  if (kind === "service") redirect("/layanan/baru"); // a service made here would miss its category, duration, room and staff (AU-goods-10)
  const title = kind === "package" ? "Tambah Paket" : "Tambah Item Katalog";
  const p = await loadCatalog();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden" || !p.canEdit) return <RefusedPage title={title} object="perubahan katalog" roles={EDITORS} role={p.kind === "ok" ? p.role : undefined} />;
  const back = kind === "package" && p.role !== "manager" ? { label: "Templat Paket", href: "/layanan/paket" } : { label: "Produk & Bahan", href: "/katalog" };
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {/* GAP-07: many items at once from a spreadsheet (Owner, Admin Pusat). */}
      <PageTitle title={title} back={back} subtitle={kind === "package" ? "Beberapa sesi dengan satu harga. Setelah disimpan, isi sesinya diatur di Isi Paket." : "Produk, bahan, atau paket yang dipakai dan dijual klinik."}
        secondary={kind !== "package" && (p.role === "owner" || p.role === "admin_pusat") ? [{ label: "Impor dari Spreadsheet", href: "/katalog/impor", icon: <FileUp /> }] : []} />
      <VersionForm ctx={p.ctx} itemId={null} canSeeClinical={p.seesClinical} clinicalActive={EMPTY} kind={kind} cancelHref={back.href} stock={p.role === "admin_pusat"} defaults={p.defaults} pkp={p.pkp}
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
