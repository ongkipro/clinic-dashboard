// Kasir ▸ Jual Cepat (19:112): products without a visit (patient optional); every product is then handed over by the
// pharmacist (Serahkan), paid first. Products at the left, the bill at the right (IssueForm). The search filters the loaded products; the reader returns at
// most 50 (kasir_counter_items), so it asks the server instead when the list is full or a search is set.
import type { Metadata } from "next";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { loadCounter } from "../data";
import { IssueForm } from "../forms";
import { ListCard, Main, NotOkState, wide } from "../frame";
import { COUNTER, SEGMENTS } from "../labels";
import { WaitingPickups } from "../pickups";
import { ProductSearch } from "../product-search";

export const metadata: Metadata = { title: "Jual Cepat — Kasir — Clinic Dashboard" };
const CAP = 50; // kasir_counter_items LIMIT

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const cari = typeof sp.cari === "string" && sp.cari.trim() ? sp.cari.trim() : undefined;
  const d = await loadCounter(typeof sp.cabang === "string" ? sp.cabang : undefined, cari);
  if (d.kind !== "ok") return <NotOkState d={d} title="Jual Cepat" page="/kasir/jual-cepat" />;
  if (!COUNTER.has(d.role)) return <NotOkState d={{ kind: "forbidden", role: d.role }} title="Jual Cepat" page="/kasir/jual-cepat" />;
  const keep = wide(d.role) ? `?cabang=${d.branch.id}` : "";
  const narrow = !!cari || d.items.length >= CAP;
  const branch = wide(d.role) ? d.branch.id : null;
  return (
    <ListPage as="section" title="Jual Cepat" subtitle="Jual produk tanpa kunjungan." tabs={SEGMENTS("jual-cepat", d.role, keep)}
      branch={wide(d.role) && <BranchSelect ctx={d.ctx} branches={d.branches} active={d.branch.id} path="/kasir/jual-cepat" keep={{ cari }} />}
      state={d.items.length === 0 && !cari && d.pickups.length === 0 ? { kind: "empty", message: "Belum ada produk yang dapat dijual. Produk perlu item stok aktif." } : { kind: "rows" }}>
      {/* P17: the rest or a repeat of a prescription, asked for by the pharmacist */}
      {d.pickups.length > 0 && <ListCard title="Resep menunggu tagihan" note="Sisa atau ulangan resep yang sudah diperiksa apoteker."><WaitingPickups key={d.branch.id} ctx={d.ctx} rows={d.pickups} /></ListCard>}
      {/* A bill of one branch: another branch starts an empty one. A search without a match keeps the chosen lines. */}
      <IssueForm key={d.branch.id} former={d.former} ctx={d.ctx} branch={branch} initial={[]} options={d.items} label="Jual cepat" cari={cari}
        finder={narrow ? <ProductSearch key={cari} branch={branch} cari={cari} note={cari ? "Kosongkan kotak cari untuk melihat semua produk lagi." : `Tampil ${CAP} produk pertama. Cari untuk menemukan yang lain.`} /> : undefined} />
    </ListPage>
  );
}

export default function JualCepatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={3} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
