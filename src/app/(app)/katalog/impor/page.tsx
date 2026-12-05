// Katalog › Impor dari Spreadsheet (GAP-07, HYG-AUDIT-63; UX-25, PR-41, PR-42): a new clinic brings its services, products,
// materials, normal prices and branch prices from a CSV instead of typing each item. Owner and Admin Pusat; branch prices Owner only.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { withTenantContext } from "../../../../db/rls/context";
import { CATALOG_TEMPLATE } from "../../../../modules/import/sheet";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { envOf } from "../../../../modules/platform/residency";
import { SheetImportView } from "../../_impor/sheet-view";
import { applyCatalogAction, dryRunCatalogAction } from "./actions";

export const metadata: Metadata = { title: "Impor Katalog — Clinic Dashboard" };

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto grid w-full max-w-[960px] min-w-0 grid-cols-[minmax(0,1fr)] gap-5">{children}</main>;
}

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || !["owner", "admin_pusat"].includes(rc.active.context.actingRole)) {
    return <Shell><PageTitle title="Impor Katalog" /><PermissionState object="impor katalog" /></Shell>;
  }
  const c = rc.active.context;
  const owner = c.actingRole === "owner";
  const branches = await withTenantContext(await appPool(), c, async (db) =>
    (await db.query<{ code: string; name: string }>(`select code, name from branches order by code`)).rows);
  const codes = branches.map((b) => `${b.code} (${b.name})`).join(", ");
  return (
    <Shell>
      <PageTitle title="Impor Katalog" />
      <p className="m-0 text-[var(--label-2)]">
        Tambahkan atau perbarui layanan, produk, dan bahan beserta harganya dari spreadsheet. Item yang sudah ada mendapat versi baru; tidak ada item atau riwayat harga yang dihapus.
      </p>
      <Link href="/katalog" className="inline-flex min-h-[var(--target)] items-center justify-self-start font-semibold text-[var(--tint)]">Kembali ke Katalog</Link>
      <SheetImportView
        kind="catalog"
        ctx={renderedContext(c)}
        template={CATALOG_TEMPLATE}
        templateName="templat-impor-katalog.csv"
        columns={[
          { name: "jenis", text: "layanan, produk, atau bahan." },
          { name: "kode", text: "Kode unik item (huruf, angka, tanda hubung). Kode yang sudah ada memperbarui item itu." },
          { name: "nama", text: "Nama item (2–120 huruf)." },
          { name: "kategori_pajak", text: "jasa medis, jasa kena pajak, barang kena pajak, atau bukan objek pajak. Wajib untuk item baru; kosong = tetap." },
          { name: "dasar_pajak", text: "Alasan kategori pajak berlaku. Wajib untuk item baru; kosong = tetap." },
          { name: "harga_normal", text: "Rupiah bulat: 350000 atau 350.000. Titik hanya pemisah ribuan; koma dan desimal ditolak." },
          { name: "kode_cabang", text: `Opsional, bersama harga_cabang: ${codes || "kode cabang klinik"}. Satu baris per cabang; ulangi kolom item yang sama.` },
          { name: "harga_cabang", text: owner ? "Harga khusus cabang, berlaku hari ini; minimal Rp1, aturan angka yang sama. Jadwal harga yang sudah ada tetap berlaku pada tanggalnya." : "Hanya Owner yang dapat mengimpor harga cabang; kosongkan kolom ini." },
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
    <Suspense fallback={<Shell><PageTitle title="Impor Katalog" /><LoadingList label="Memuat impor katalog" /></Shell>}>
      <Body />
    </Suspense>
  );
}
