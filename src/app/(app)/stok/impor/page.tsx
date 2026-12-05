// Stok › Impor Stok Awal (GAP-07, HYG-AUDIT-63; UX-11, PR-17, PR-46, DEC-143 (1)): a new clinic receives its opening stock (batch,
// expiry, quantity, unit cost) from a CSV instead of one Terima Stok per batch. Pharmacist (its active branch) and purchasing
// (a branch of the tenant); only while the branch has no stock movement other than opening stock.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { withTenantContext } from "../../../../db/rls/context";
import { STOCK_TEMPLATE } from "../../../../modules/import/sheet";
import { stockContext } from "../../../../modules/inventory/stock";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { envOf } from "../../../../modules/platform/residency";
import { SheetImportView } from "../../_impor/sheet-view";
import { applyStockAction, dryRunStockAction } from "./actions";

export const metadata: Metadata = { title: "Impor Stok Awal — Stok — Clinic Dashboard" };

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto grid w-full max-w-[960px] min-w-0 grid-cols-[minmax(0,1fr)] gap-5">{children}</main>;
}

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !["pharmacist", "purchasing"].includes(c.actingRole)) {
    return <Shell><PageTitle title="Impor Stok Awal" /><PermissionState object="impor stok awal" /></Shell>;
  }
  if (c.actingRole === "pharmacist" && !c.activeBranchId) {
    return <Shell><PageTitle title="Impor Stok Awal" /><p className="m-0">Pilih cabang aktif di Saya › Ganti Cabang.</p></Shell>;
  }
  const stock = await withTenantContext(await appPool(), c, (db) => stockContext(db));
  const here = stock.branches.find((b) => b.id === stock.active_branch_id);
  return (
    <Shell>
      <PageTitle title="Impor Stok Awal" />
      <p className="m-0 text-[var(--label-2)]">
        {`Terima stok awal ${here && c.actingRole === "pharmacist" ? `cabang ${here.name} ` : ""}dari spreadsheet: satu baris per batch. Nilainya masuk persediaan dengan lawan ekuitas saldo awal. Hanya bisa selama cabang belum punya mutasi stok lain.`}
      </p>
      <Link href="/stok/item" className="inline-flex min-h-[var(--target)] items-center justify-self-start font-semibold text-[var(--tint)]">Kembali ke Stok</Link>
      <SheetImportView
        kind="stock"
        ctx={renderedContext(c)}
        template={STOCK_TEMPLATE}
        templateName="templat-impor-stok-awal.csv"
        columns={[
          { name: "kode_item", text: "Kode produk atau bahan di Katalog." },
          { name: "no_batch", text: "Nomor batch (huruf, angka, titik, garis miring, tanda hubung)." },
          { name: "kedaluwarsa", text: "Tanggal kedaluwarsa, TTTT-BB-HH atau HH/BB/TTTT; harus setelah hari ini." },
          { name: "jumlah", text: "Bilangan bulat dalam satuan pakai item (misalnya ml): 5000 atau 5.000; titik hanya pemisah ribuan. Jumlah pecahan (mis. 2,5 ml) dicatat lewat Stok awal manual." },
          { name: "harga_pokok_satuan", text: "Harga pokok per satuan pakai, rupiah bulat: 92000 atau 92.000 (aturan angka yang sama)." },
          { name: "satuan", text: "Satuan pakai. Wajib bila item belum ada di Master Item (item ditambahkan); bila sudah ada harus sama." },
        ]}
        dryRun={dryRunStockAction}
        apply={applyStockAction}
        branches={c.actingRole === "purchasing" ? stock.branches : undefined}
        syntheticOnly={envOf(process.env.DEPLOY_ENV) !== "production"}
      />
    </Shell>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<Shell><PageTitle title="Impor Stok Awal" /><LoadingList label="Memuat impor stok awal" /></Shell>}>
      <Body />
    </Suspense>
  );
}
