// Stok ▸ Tambah Item (19 §2.9 Master Item): a catalog material or product becomes a stock item with its use unit,
// vial size and opened use-by, storage and registration. Pharmacist, purchasing, admin pusat.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { loadNewItem } from "../../data";
import { link, muted, NotOkState } from "../../frame";
import { ItemForm } from "../../forms";

export const metadata: Metadata = { title: "Tambah Item · Stok" };
const Title = () => <PageTitle title="Tambah Item" subtitle="Bahan atau produk Katalog yang ingin dicatat stoknya." back={{ label: "Master Item", href: "/stok/item" }} />;
// Katalog & Harga editors (katalog/data.ts EDITORS): only they can add the catalogue item a stock item needs.
const CATALOG_EDITORS = new Set(["owner", "admin_pusat", "manager"]);

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [d, { katalog }] = [await loadNewItem(), await searchParams]; // ?katalog= from the item's page in Katalog
  // A stock reader who may not add items (e.g. the owner) reads Master Item; the refusal names who may add (audit V5).
  if (d.kind !== "ok") return <NotOkState d={d} title="Tambah Item" page="/stok/item" />;
  if (!d.stock.can_edit_items) {
    return (
      <>
        <Title />
        <BlockedState reason="Anda tidak dapat menambah item" unblock="Minta Apoteker, Pembelian atau Admin Pusat menambahkannya" />
      </>
    );
  }
  const none = d.options.length === 0;
  const editor = CATALOG_EDITORS.has(d.stock.role);
  return (
    <>
      <Title />
      {none && (
        <>
          <BlockedState reason={d.listed ? "Semua bahan dan produk Katalog sudah ada di Master Item" : "Katalog belum punya bahan atau produk, jadi belum ada yang bisa dicatat stoknya"}
            unblock={editor ? "Tambahkan bahan atau produk baru di Katalog, lalu buka halaman ini lagi" : "Minta Owner, Admin Pusat atau Manajer menambahkan yang baru di Katalog"} />
          {editor && <Link href="/katalog/baru?jenis=material" className={`${link} justify-self-start`}>Tambah di Katalog</Link>}
        </>
      )}
      <ItemForm key={String(katalog)} ctx={d.ctx} options={d.options} pick={d.options.find((o) => o.catalog_item_id === katalog)?.catalog_item_id}
        levels={d.stock.can_set_levels ? (d.all ? d.stock.branches : [d.branch]) : []} />
      {/* GAP-07: opening stock for many batches at once (the stock receivers; items are added from the file's unit). */}
      {!none && d.stock.can_receive && ["pharmacist", "purchasing"].includes(d.stock.role) && (
        <p className={muted}>Punya banyak item? <Link href="/stok/impor" className={link}>Impor Stok Awal</Link> menambahkan item dan stoknya sekaligus.</p>
      )}
    </>
  );
}

export default function NewItemPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
