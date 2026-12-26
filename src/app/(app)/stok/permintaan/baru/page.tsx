// Minta Barang (GF-3): from the low list (?dari=menipis), from what runs out soon (?dari=habis), from an item (?barang=) or empty. Pharmacist and manager of the branch.
import type { Metadata } from "next";
import type { Role } from "../../../../../auth/policy";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { NotOkState } from "../../frame";
import { ASKERS, loadAsk } from "../data";
import { AskForm } from "../forms";

export const metadata: Metadata = { title: "Minta Barang" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams, d = await loadAsk(sp.dari === "habis");
  if (d.kind !== "ok") return <NotOkState d={d} title="Minta Barang" page="/stok/permintaan" roles={[...ASKERS] as Role[]} />;
  const start = typeof sp.barang === "string" ? [d.low.find((x) => x.itemId === sp.barang) ?? { itemId: sp.barang, quantity: 0 }] : sp.dari === "menipis" ? d.low : sp.dari === "habis" ? d.soon : [];
  return (
    <>
      <PageTitle title="Minta Barang" back={{ label: "Permintaan Barang", href: "/stok/permintaan" }} subtitle="Minta ke cabang lain atau ke Pembelian. Tidak perlu persetujuan." />
      {sp.dari === "menipis" && <p role="note" className="m-0 rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground">{start.length === 0 ? "Tidak ada barang di bawah batas minimum, jadi barisnya masih kosong." : `Diisi dari ${start.length > 20 ? `20 dari ${start.length}` : start.length} barang di bawah batas minimum, masing-masing sampai jumlah target.`}</p>}
      {sp.dari === "habis" && <p role="note" className="m-0 rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground">{start.length === 0 ? "Tidak ada barang yang segera habis, jadi barisnya masih kosong." : `Diisi dari ${start.length > 20 ? `20 dari ${start.length}` : start.length} barang yang segera habis, sampai jumlah target atau cukup sekitar lima minggu. Periksa jumlahnya.`}</p>}
      <AskForm ctx={d.ctx} elsewhere={d.else} start={start} />
    </>
  );
}

export default function MintaBarangPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
