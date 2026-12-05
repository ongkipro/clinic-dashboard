// Stok ▸ Tambah Item (19 §2.9 Master Item): a catalog material or product becomes a stock item with its use unit,
// vial size and opened use-by, storage and registration. Pharmacist, purchasing, admin pusat.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { LoadingList } from "../../../../../components/ui/states";
import { loadNewItem } from "../../data";
import { NotOkState } from "../../frame";
import { ItemForm } from "../../forms";

export const metadata: Metadata = { title: "Tambah Item — Stok — Clinic Dashboard" };
const card = "m-0 rounded-[var(--radius-group)] border border-border bg-card p-4 text-[var(--label-2)] shadow-xs";
const link = "font-semibold text-[var(--tint)]";
const Title = () => <h1 className="m-0 text-2xl font-bold leading-8 tracking-[-0.02em] text-foreground">Tambah Item</h1>;
// Katalog & Harga editors (katalog/data.ts EDITORS): only they can add the catalogue item a stock item needs.
const CATALOG_EDITORS = new Set(["owner", "admin_pusat", "manager"]);

async function Body() {
  const d = await loadNewItem();
  if (d.kind !== "ok") return <NotOkState d={d} title="Tambah Item" />;
  // A stock reader who may not add items (e.g. the owner) reads Master Item; the refusal names who may add (audit V5).
  if (!d.stock.can_edit_items) {
    return (
      <section className="grid min-w-0 gap-4">
        <Title />
        <p role="status" className={card}>
          Hanya Apoteker, Pembelian atau Admin Pusat yang dapat menambah item. <Link href="/stok/item" className={link}>Lihat Master Item</Link>
        </p>
      </section>
    );
  }
  // The form stays mounted when the last option is taken, so its result stays on screen (T-054 lesson).
  return (
    <section className="grid min-w-0 gap-4">
      <Title />
      {/* GAP-07: opening stock for many batches at once (the stock receivers; items are added from the file's unit). */}
      {d.stock.can_receive && (d.stock.role === "pharmacist" || d.stock.role === "purchasing") && (
        <p className={card}>
          Menyiapkan stok awal klinik? <Link href="/stok/impor" className={link}>Impor Stok Awal dari spreadsheet</Link> sekaligus menambahkan item ke Master Item.
        </p>
      )}
      {d.options.length === 0 && (
        <p className={card}>
          Semua bahan dan produk katalog sudah ada di Master Item.{" "}
          {CATALOG_EDITORS.has(d.stock.role)
            ? <>Tambahkan item baru di <Link href="/katalog/baru?jenis=material" className={link}>Katalog & Harga</Link> dulu.</>
            : "Minta Owner, Admin Pusat atau Manajer menambahkan item baru di Katalog & Harga."}
        </p>
      )}
      <div className="min-w-0 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs"><ItemForm ctx={d.ctx} options={d.options} /></div>
    </section>
  );
}

export default function NewItemPage() {
  return (
    <main className="mx-auto grid w-full max-w-[760px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}><Body /></Suspense>
    </main>
  );
}
