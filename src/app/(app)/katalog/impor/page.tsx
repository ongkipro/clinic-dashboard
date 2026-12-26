// Katalog › Impor dari Spreadsheet (GAP-07, HYG-AUDIT-63; UX-25, PR-41, PR-42): a new clinic brings its services, products,
// materials, normal prices and branch prices from a CSV instead of typing each item. Owner and Admin Pusat; branch prices Owner only.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { withTenantContext } from "../../../../db/rls/context";
import { CATALOG_TEMPLATE } from "../../../../modules/import/sheet";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { envOf } from "../../../../modules/platform/residency";
import { SheetImportView } from "../../_impor/sheet-view";
import { RefusedPage } from "../page-parts";
import { applyCatalogAction, dryRunCatalogAction } from "./actions";

export const metadata: Metadata = { title: "Impor Katalog" };

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Impor Katalog" back={{ label: "Produk & Bahan", href: "/katalog" }}
        subtitle="Tambahkan atau perbarui banyak item sekaligus dari spreadsheet." />
      {children}
    </main>
  );
}

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || !["owner", "admin_pusat"].includes(rc.active.context.actingRole)) {
    return <RefusedPage title="Impor Katalog" object="impor katalog" roles={["owner", "admin_pusat"]} role={rc.kind === "ok" ? rc.active.context.actingRole : undefined} />;
  }
  const c = rc.active.context;
  const owner = c.actingRole === "owner";
  const branches = await withTenantContext(await appPool(), c, async (db) =>
    (await db.query<{ code: string; name: string }>(`select code, name from branches where closed_at is null order by code`)).rows);
  const codes = branches.map((b) => `${b.code} (${b.name})`).join(", ");
  return (
    <Shell>
      <SheetImportView
        kind="catalog"
        ctx={renderedContext(c)}
        template={CATALOG_TEMPLATE}
        templateName="templat-impor-katalog.csv"
        columns={[
          { name: "jenis", text: "layanan, produk, atau bahan. Layanan masih perlu dilengkapi setelah impor: kategori, durasi, ruang, dan staf di Master Layanan. Sebelum itu layanannya belum bisa dijadwalkan." },
          { name: "kode", text: "Kode unik item (huruf, angka, tanda hubung). Kode yang sudah ada memperbarui item itu." },
          { name: "nama", text: "Nama item (2 sampai 120 huruf)." },
          { name: "kategori_pajak", text: "jasa medis, jasa kena pajak, barang kena pajak, atau bukan objek pajak. Wajib untuk item baru; kosong = tetap. Layanan baru di klinik yang belum PKP boleh kosong: menjadi jasa kena pajak." },
          { name: "dasar_pajak", text: "Alasan kategori pajak berlaku. Wajib untuk item baru; kosong = tetap." },
          { name: "harga_normal", text: "Rupiah bulat, misalnya 350000 atau 350.000. Tanpa koma." },
          { name: "kode_cabang", text: !owner ? "Kosongkan, sama seperti harga_cabang." : `Boleh kosong. Diisi bersama harga_cabang: ${codes || "kode cabang klinik"}. Satu baris per cabang; ulangi kolom item yang sama.` },
          { name: "harga_cabang", text: owner ? "Harga khusus cabang, berlaku hari ini, minimal Rp1. Angkanya ditulis seperti harga normal. Jadwal harga yang sudah ada tetap berlaku pada tanggalnya." : "Hanya Owner yang dapat mengimpor harga cabang; kosongkan kolom ini." },
        ]}
        dryRun={dryRunCatalogAction}
        apply={applyCatalogAction}
        syntheticOnly={envOf(process.env.DEPLOY_ENV) !== "production"}
      />
    </Shell>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<Shell><LoadingList label="Memuat impor katalog" /></Shell>}>
      <Body />
    </Suspense>
  );
}
