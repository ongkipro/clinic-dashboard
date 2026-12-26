// Stok ▸ Kartu (UX-11, 19 §2.9 Kartu Stok; Hybrid shadcn/ui Admin):
// a searchable item picker, then the item's movements as a table, newest first.
import { Download, Printer } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { RakKosongScene } from "../../../../components/art/scenes";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { DataTable, Pager } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { FormCombobox } from "../../../../components/ui/form-select";
import { LoadingList } from "../../../../components/ui/states";
import { CARD_LIMIT, loadCard } from "../data";
import { branchQ, NotOkState, otherPages, shownBranch, Two } from "../frame";
import { OutForm } from "./out";
import { balances, CARD_EXPORTERS, CardPeriodFields, exportHref, refusalText } from "./period";
import { date, moveName, otherSide, qty, REASON_LABEL, ROLE_LABEL, when } from "../labels";

export const metadata: Metadata = { title: "Kartu Stok" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
type Move = Extract<Awaited<ReturnType<typeof loadCard>>, { kind: "ok" }>["rows"][number];

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadCard(one(q.item), one(q.cabang), one(q.dari), one(q.sampai));
  if (d.kind !== "ok") return <NotOkState d={d} title="Kartu Stok" page="/stok/kartu" art />;
  const cabang = shownBranch(d);
  const p = d.pick;
  const rows = d.rows.slice(0, CARD_LIMIT);
  const { from, to } = d.period;
  const filtered = Boolean(from || to);
  const unfiltered = `/stok/kartu?item=${p?.id ?? ""}${cabang ? `&cabang=${cabang}` : ""}`;
  const refusal = refusalText(one(q.ekspor));
  // The file and the paper are the card of one branch.
  const csv = p && !d.all && CARD_EXPORTERS.has(d.stock.role) ? [{ label: "Unduh CSV", href: exportHref({ item: p.id, branch: cabang || null, from, to }), icon: <Download />, download: true },
    { label: "Cetak Kartu", href: exportHref({ item: p.id, branch: cabang || null, from, to }).replace("/ekspor?", "/cetak?"), icon: <Printer /> }] : [];
  const by = (m: Move) => (m.created_by_name ? <PersonCell name={m.created_by_name} role={ROLE_LABEL[m.created_as]} detail={<span className="low:hidden">{ROLE_LABEL[m.created_as]}</span>} /> : "Sistem");
  return (
    <ListPage noun="catatan stok" as="section" title="Kartu Stok" subtitle="Riwayat stok masuk dan keluar satu item, yang terbaru di atas." actionSlot={p && d.out ? <OutForm key={p.id} ctx={d.ctx} name={p.name} unit={p.unit} options={d.out} /> : undefined} {...otherPages(d.stock.role, "kartu", cabang, csv)}
      branch={<BranchSelect all={d.ctx.b === ""} ctx={d.ctx} branches={d.stock.branches} active={d.all ? "" : d.branch.id} path="/stok/kartu" keep={{ item: p?.id, dari: from ?? undefined, sampai: to ?? undefined }} />}
      toolbar={d.items.length > 0 && (
        <form method="get" action="/stok/kartu" aria-label="Pilih item" className="flex min-w-0 flex-[1_1_18rem] flex-wrap items-center gap-2">
          {cabang && <input type="hidden" name="cabang" value={cabang} />}
          <label className="grid min-w-0 flex-[1_1_12rem] @t4/page:max-w-[32em]">
            <span className="sr-only">Item stok</span>
            <FormCombobox name="item" defaultValue={p?.id ?? ""} searchPlaceholder="Cari item stok…">
              {d.items.map((i) => (
                <option key={i.id} value={i.id} data-keywords={d.codes[i.id]}>{i.name}</option>
              ))}
            </FormCombobox>
          </label>
          <CardPeriodFields from={from} to={to} all={unfiltered} />
          <button type="submit" className={buttonVariants({ variant: "outline", size: "default" })}>Lihat Kartu</button>
        </form>
      )}
      state={!p ? { kind: "empty", art: <RakKosongScene />, message: "Belum ada item di Master Item." }
        : rows.length === 0 && filtered ? { kind: "filtered-empty", message: "Tidak ada stok masuk atau keluar pada periode ini.", clearHref: unfiltered }
        : rows.length === 0 ? { kind: "empty", message: `Belum ada stok ${p.name} yang masuk atau keluar di ${d.all ? "cabang mana pun" : "cabang ini"}.`, action: "Buka Item", actionHref: `/stok/item/${p.id}${branchQ(d.stock.role, d.branch.id)}` } : { kind: "rows" }}>
      {p && (
        <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 text-sm tabular-nums text-muted-foreground low:-my-2">
          <Link href={`/stok/item/${p.id}${branchQ(d.stock.role, d.branch.id)}`} className="inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center font-medium text-foreground no-underline underline-offset-2 hover:underline [overflow-wrap:anywhere]">{p.name}</Link>
          <span>{`${d.all ? "Semua cabang: total" : "Total"} ${qty(p.quantity, p.unit)}, layak pakai ${qty(p.fit_quantity, p.unit)}`}</span>
          {d.all && CARD_EXPORTERS.has(d.stock.role) && <span>Pilih satu cabang untuk mengunduh atau mencetak kartunya.</span>}
        </p>
      )}
      {refusal && <p role="alert" className="m-0 text-sm text-destructive [overflow-wrap:anywhere]">{refusal}</p>}
      {p && filtered && <p className="m-0 text-sm font-medium tabular-nums [overflow-wrap:anywhere]">{balances({ unit: p.unit, from, to, opening: d.opening, closing: d.closing })}</p>}
      <DataTable caption="Stok masuk dan keluar" rows={rows} rowKey={(m) => m.id} columns={[
        { id: "jenis", label: "Jenis", cell: (m) => <Two a={moveName(m)} b={[otherSide(m), m.reason && (REASON_LABEL[m.reason] ?? m.reason)].filter(Boolean).join(", ") || null} /> },
        ...(d.all ? [{ id: "cabang", label: "Cabang", cell: (m: Move) => m.branch_name }] : []),
        { id: "jumlah", label: "Jumlah", numeric: true, cell: (m) => <span className="whitespace-nowrap">{`${m.quantity > 0 ? "+" : ""}${qty(m.quantity, p?.unit)}`}</span> },
        { id: "saldo", label: "Sisa batch", numeric: true, cell: (m) => <span className="whitespace-nowrap">{qty(m.balance_after, p?.unit)}</span> },
        { id: "batch", label: "Batch", cell: (m) => <Two a={m.batch_no} b={`Kedaluwarsa ${date(m.expiry)}${m.depot ? `, ${m.depot}` : ""}`} /> },
        { id: "waktu", label: "Waktu", cell: (m) => <span className="@t3/page:whitespace-nowrap">{when(m.created_at)}</span> },
        { id: "oleh", label: "Dicatat oleh", cell: by },
      ]} />
      {d.rows.length > CARD_LIMIT && <Pager shown={CARD_LIMIT} total="lebih" noun={filtered ? "catatan terbaru pada periode ini" : "catatan terbaru"} />}
    </ListPage>
  );
}

export default function KartuPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
