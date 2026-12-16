// Kasir ▸ Jual Cepat (19:112): products without a visit (patient optional); every product is then handed over by the
// pharmacist (Serahkan), paid first. The product picker inside the form searches the loaded products; the reader returns at
// most 50 (kasir_counter_items), so a product search narrowing that list appears only when the list is full or a search is set.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ListPage } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { FormInput } from "../../../../components/ui/form-input";
import { LoadingList } from "../../../../components/ui/states";
import { loadCounter } from "../data";
import { IssueForm } from "../forms";
import { BranchChips, Main, muted, NotOkState, wide } from "../frame";
import { COUNTER, SEGMENTS } from "../labels";

export const metadata: Metadata = { title: "Jual Cepat — Kasir — Clinic Dashboard" };
const CAP = 50; // kasir_counter_items LIMIT

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const cari = typeof sp.cari === "string" && sp.cari.trim() ? sp.cari.trim() : undefined;
  const d = await loadCounter(typeof sp.cabang === "string" ? sp.cabang : undefined, cari);
  if (d.kind !== "ok") return <NotOkState d={d} title="Jual Cepat" />;
  if (!COUNTER.has(d.role)) return <NotOkState d={{ kind: "forbidden" }} title="Jual Cepat" />;
  const keep = wide(d.role) ? `?cabang=${d.branch.id}` : "";
  const narrow = !!cari || d.items.length >= CAP;
  return (
    <ListPage as="section" title={`Jual Cepat · ${d.branch.name}`} filters={SEGMENTS("jual-cepat", d.role, keep)} state={{ kind: "rows" }}>
      {wide(d.role) && <BranchChips path="/kasir/jual-cepat" branches={d.branches} active={d.branch.id} />}
      {narrow && (
        <form role="search" method="get" action="/kasir/jual-cepat" className="grid w-full max-w-3xl min-w-0 gap-1">
          {wide(d.role) && <input type="hidden" name="cabang" value={d.branch.id} />}
          <label htmlFor="jual-cepat-cari">Cari produk</label>
          <div className="flex min-w-0 flex-wrap items-start gap-2">
            <FormInput id="jual-cepat-cari" type="search" name="cari" defaultValue={cari} placeholder="Nama atau kode produk" className="min-w-0 flex-[1_1_14rem]" aria-describedby="jual-cepat-cari-h" />
            <Button type="submit" variant="secondary">Cari</Button>
          </div>
          <p id="jual-cepat-cari-h" className={muted}>{`Pilihan produk di bawah memuat paling banyak ${CAP} produk; cari untuk mempersempit.`}</p>
        </form>
      )}
      {d.items.length === 0 ? (
        cari ? (
          <div role="status" className="grid gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
            <p className="m-0 text-sm text-muted-foreground">Tidak ada produk yang cocok.</p>
            <Link href={`/kasir/jual-cepat${keep}`} className="inline-flex min-h-[var(--target)] items-center self-start font-semibold text-[var(--tint)]">Hapus Filter</Link>
          </div>
        ) : (
          <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm text-muted-foreground shadow-xs">
            Belum ada produk yang dapat dijual. Produk perlu item stok aktif.
          </p>
        )
      ) : (
        <>
          <p className={muted}>Produk diserahkan apoteker setelah dibayar.</p>
          <IssueForm ctx={d.ctx} branch={wide(d.role) ? d.branch.id : null} initial={[]} options={d.items} label="Jual cepat" />
        </>
      )}
    </ListPage>
  );
}

export default function JualCepatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={3} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
