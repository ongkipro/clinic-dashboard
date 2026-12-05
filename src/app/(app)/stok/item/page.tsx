// Stok ▸ Item (UX-11, 19 §2.9 Master Item): the items at a branch with total and fit quantity, the min/target level
// and low, near-expiry and unfit flags. "Tambah Item" is the prominent action for item writers.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ListPage } from "../../../../components/templates/templates";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadItems } from "../data";
import { BranchChips, NotOkState, segments } from "../frame";
import { KIND_LABEL, qty } from "../labels";

export const metadata: Metadata = { title: "Master Item — Stok — Clinic Dashboard" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadItems(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Stok" />;
  const wide = !["manager", "pharmacist"].includes(d.stock.role);
  const filter = q.tampil === "rendah" ? "low" : q.tampil === "perhatian" ? "watch" : "all";
  // Audit V5 P1: an active item with nothing fit to use is "Habis" and needs attention even without a minimum.
  const out = (i: (typeof d.items)[number]) => i.active && i.fit_quantity === 0;
  // NAV-4 search (audit E2-14): name or code, case-insensitive, server-side; the flag filter and branch are kept.
  const cari = typeof q.cari === "string" ? q.cari.trim() : "";
  const hit = (i: { name: string; code: string }) => !cari || `${i.name} ${i.code}`.toLocaleLowerCase("id").includes(cari.toLocaleLowerCase("id"));
  const rows = d.items.filter((i) => (filter === "all" || (filter === "low" ? i.low : i.near_expiry > 0 || i.unfit > 0 || out(i))) && hit(i));
  const extra = wide ? `&cabang=${d.branch.id}` : "";
  const keep: Record<string, string> = { ...(filter !== "all" ? { tampil: filter === "low" ? "rendah" : "perhatian" } : {}), ...(wide ? { cabang: d.branch.id } : {}) };
  const keepQ = new URLSearchParams(keep).toString();
  return (
    <>
      <ListPage as="section" title={`Stok · ${d.branch.name}`} primaryAction={d.stock.can_edit_items ? { label: "Tambah Item", href: "/stok/item/baru" } : undefined}
        filters={[...segments("item", d.branch.id, wide)]}
        search={{ name: "cari", label: "Cari nama atau kode", value: cari || undefined, action: "/stok/item", keep }}
        state={d.items.length === 0 ? { kind: "empty", message: d.stock.can_edit_items ? "Belum ada item di Master Item. Tambahkan dari katalog bahan atau produk." : "Belum ada item di Master Item." }
          : rows.length === 0 ? (cari
            ? { kind: "filtered-empty", message: `Tidak ada item yang cocok dengan "${cari}".`, clearHref: `/stok/item${keepQ ? `?${keepQ}` : ""}` }
            : { kind: "filtered-empty", message: "Tidak ada item dengan tanda ini.", clearHref: `/stok/item${wide ? `?cabang=${d.branch.id}` : ""}` }) : { kind: "rows" }}>
        <div className="grid min-w-0 gap-3">
          <LinkTabs
            label="Saring"
            ariaCurrent="true"
            variant="pills"
            as="div"
            items={[
              { label: "Semua", href: `/stok/item?${extra}`, active: filter === "all" },
              { label: "Di bawah minimum", href: `/stok/item?tampil=rendah${extra}`, active: filter === "low" },
              { label: "Perlu perhatian", href: `/stok/item?tampil=perhatian${extra}`, active: filter === "watch" },
            ]}
          />
          {/* GAP-07: opening stock from a spreadsheet (the stock receivers). */}
          {d.stock.can_receive && (d.stock.role === "pharmacist" || d.stock.role === "purchasing") && (
            <Link href="/stok/impor" className="inline-flex min-h-[var(--target)] items-center justify-self-start font-semibold text-[var(--tint)]">Impor Stok Awal</Link>
          )}
          <ul aria-label="Item stok" className="m-0 grid min-w-0 list-none gap-2 p-0">
            {rows.map((i) => (
              <li key={i.id} className="min-w-0 rounded-[var(--radius-group)] border border-border bg-card shadow-xs transition-colors hover:border-primary/35">
                <Link href={`/stok/item/${i.id}${wide ? `?cabang=${d.branch.id}` : ""}`} className="grid min-h-[var(--target)] min-w-0 gap-1 p-4 text-foreground no-underline">
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold [overflow-wrap:anywhere]">{i.name}</span>
                    {!i.active && <StatusBadge tone="locked">Nonaktif</StatusBadge>}
                    {out(i) ? <StatusBadge tone="danger">Habis</StatusBadge> : i.low && <StatusBadge tone="warning">Rendah</StatusBadge>}
                    {i.unfit > 0 && <StatusBadge tone="danger">Tak layak</StatusBadge>}
                    {i.near_expiry > 0 && <StatusBadge tone="warning">Hampir ED</StatusBadge>}
                  </span>
                  <span className="text-sm tabular-nums text-foreground [overflow-wrap:anywhere]">
                    {`Layak pakai ${qty(i.fit_quantity, i.unit)} · Total ${qty(i.quantity, i.unit)}${i.min_qty !== null ? ` · Min ${qty(i.min_qty, i.unit)}` : ""}`}
                  </span>
                  <span className="text-xs text-muted-foreground">{`${KIND_LABEL[i.kind]} · ${i.code}${i.vial_size ? ` · Vial ${qty(i.vial_size, i.unit)}` : ""}`}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </ListPage>
      {wide && <BranchChips path="/stok/item" branches={d.stock.branches} active={d.branch.id} />}
    </>
  );
}

export default function ItemPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
