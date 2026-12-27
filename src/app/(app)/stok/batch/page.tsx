// Stok ▸ Batch & Kedaluwarsa (19 §2.9): batches holding stock that are unfit (expired, recalled, quarantined), or
// expire within the SET-27 days, and the open vials with their use-by (CLIN-019).
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BranchSelect, branchHref } from "../../../../components/shell/branch-select";
import { DashboardCell, DashboardGrid } from "../../../../components/dashboard/page";
import { CardNote } from "../../../../components/dashboard/section-card";
import { DataTable } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadWatch } from "../data";
import { Badged, branchQ, link, NotOkState, otherPages, RecallRecipients, Section, shownBranch } from "../frame";
import { BATCH_STATE, date, nearTone, qty, UNFIT_LABEL, when } from "../labels";

export const metadata: Metadata = { title: "Batch & Kedaluwarsa · Stok" };

type Batch = Extract<Awaited<ReturnType<typeof loadWatch>>, { kind: "ok" }>["watch"]["batches"][number];
// "segera" and "lewat" are exactly what Nilai Stok counts (stock_branch_overview, 0199).
const FILTERS = [
  { key: "", label: "Semua", has: (_: Batch) => true },
  { key: "segera", label: "Segera kedaluwarsa", has: (b: Batch) => b.state === "active" && b.days_left > 0 },
  { key: "lewat", label: "Sudah kedaluwarsa", has: (b: Batch) => b.days_left <= 0 },
  { key: "ditahan", label: "Ditahan atau ditarik", has: (b: Batch) => b.state !== "active" },
];

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadWatch(typeof q.cabang === "string" ? q.cabang : undefined, typeof q.lacak === "string" ? q.lacak : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Batch & Kedaluwarsa" page="/stok/batch" />;
  const w = d.watch;
  const branch = shownBranch(d);
  const filter = FILTERS.find((f) => f.key === q.tampil) ?? FILTERS[0];
  const item = (x: { item_id: string; branch: { id: string } }) => `/stok/item/${x.item_id}${branchQ(d.stock.role, x.branch.id)}`;
  const limit = d.watch.days.length > 1 ? `batas tiap cabang (${d.watch.days.join(" atau ")} hari)` : `${d.watch.days[0]} hari`;
  const cabang = d.all ? [{ id: "cabang", label: "Cabang", cell: (x: { branch: { name: string } }) => x.branch.name }] : [];
  const state = (b: Batch) => (b.unfit ? <StatusBadge tone="danger">{UNFIT_LABEL[b.unfit]}</StatusBadge>
    : b.state === "active" ? <StatusBadge tone={nearTone(b.days_left)}>{b.days_left === 0 ? "Kedaluwarsa hari ini" : `${b.days_left} hari lagi`}</StatusBadge>
      : <StatusBadge tone={BATCH_STATE[b.state].tone}>{BATCH_STATE[b.state].label}</StatusBadge>);
  // What may not be used stands first; the rest stays in the order of its date.
  const batches = w.batches.filter(filter.has).sort((a, b) => Number(!!b.unfit) - Number(!!a.unfit));
  const removes = (b: Batch) => d.stock.role === "pharmacist" && b.unfit !== null && b.quantity > 0;
  const traced = w.batches.find((b) => d.recalls[b.id]);
  const trace = d.stock.role === "pharmacist" && w.batches.some((b) => b.state === "recalled");
  const vials = w.vials.length > 0; // without one the batches have the whole row, and a line says so
  return (
    <ListPage as="section" title="Batch & Kedaluwarsa" subtitle="Batch yang perlu diperiksa dan vial yang sudah dibuka."
      {...otherPages(d.stock.role, "batch", branch)}
      filters={w.batches.length > 0 ? FILTERS.map((f) => ({ label: f.label, href: branchHref("/stok/batch", branch, { tampil: f.key }), active: f === filter, count: w.batches.filter(f.has).length })) : undefined}
      branch={<BranchSelect all={d.ctx.b === ""} ctx={d.ctx} branches={d.stock.branches} active={d.all ? "" : d.branch.id} path="/stok/batch" keep={{ tampil: filter.key }} />}
      state={w.batches.length === 0 && w.vials.length === 0 ? { kind: "empty", message: `Tidak ada batch yang ditahan, tidak layak pakai, atau kedaluwarsa dalam ${limit}, dan tidak ada vial terbuka.` } : { kind: "rows" }}>
      {traced && (
        <Section id="lacak" title={`Pelacakan ${traced.name}, batch ${traced.batch_no}`} description="Pasien yang sudah menerima batch yang ditarik ini.">
          <RecallRecipients trace={d.recalls[traced.id]} linkDispensing />
        </Section>
      )}
      {/* the vials beside the batches from t4; a sixth column (Penerima) takes the whole row until t5 */}
      <DashboardGrid>
      <DashboardCell span={{ t3: 12, t4: trace || !vials ? 12 : 8, t5: vials ? 8 : 12 }}>
      <Section id="batch" title={`Batch perlu perhatian (${batches.length})`}
        description={`${d.stock.near_expiry_raised_from ? `Pengaturan masih ${d.stock.near_expiry_raised_from} hari, tetapi peringatan selalu muncul paling lambat 90 hari sebelumnya. ` : ""}Kedaluwarsa dalam ${limit}, ditahan, atau tidak layak pakai. Semua batch ada di halaman itemnya.`}>
        {batches.length === 0 ? <CardNote>{filter.key && w.batches.length > 0 ? `Tidak ada batch "${filter.label}" sekarang.` : "Tidak ada batch yang perlu perhatian sekarang."}</CardNote> : (
          <DataTable caption="Batch perlu perhatian" rows={batches} rowKey={(b) => b.id} columns={[
            { id: "item", label: "Item", cell: (b) => <ItemCell href={item(b)} name={b.name} picture={d.photos[b.item_id] ?? null} /> },
            ...cabang,
            { id: "batch", label: "Batch", cell: (b) => b.batch_no },
            { id: "status", label: "Status", cell: (b) => <Badged badge={state(b)}>{(b.hold_reason || removes(b)) && <>
              {b.hold_reason && <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{b.hold_reason}</span>}
              {removes(b) && <Link href="/stok/pemusnahan" className={link}>Buka Pemusnahan<span className="sr-only">{` untuk batch ${b.batch_no}`}</span></Link>}
            </>}</Badged> },
            { id: "kedaluwarsa", label: "Kedaluwarsa", cell: (b) => date(b.expiry) },
            { id: "jumlah", label: "Sisa", numeric: true, cell: (b) => qty(b.quantity, b.unit) },
            ...(trace ? [{ id: "lacak", label: "Penerima", cell: (b: Batch) => (b.state === "recalled"
              ? <Link href={`${branchHref("/stok/batch", typeof q.cabang === "string" ? q.cabang : "", { lacak: b.id })}#lacak`} className={`${buttonVariants({ variant: "outline", size: "sm" })} whitespace-nowrap no-underline`} aria-label={`Lacak penerima batch ${b.batch_no}`}>Lacak Penerima</Link>
              : "Tidak perlu"), off: (b: Batch) => b.state !== "recalled" }] : []),
          ]} />
        )}
        {!vials && <CardNote>Tidak ada vial terbuka. Vial dibuka di halaman itemnya, tombol Buka Vial.</CardNote>}
      </Section>
      </DashboardCell>
      {vials && <DashboardCell span={{ t3: 12, t4: trace ? 12 : 4, t5: 4 }}>
      <Section id="vial" title={`Vial terbuka (${w.vials.length})`} description="Vial yang sudah dibuka, dengan batas pakainya.">
          <DataTable caption="Vial terbuka" from="32em" rows={w.vials} rowKey={(v) => v.id} columns={[
            { id: "item", label: "Item", cell: (v) => <ItemCell href={item(v)} name={v.name} picture={d.photos[v.item_id] ?? null} code={`Batch ${v.batch_no}`} /> },
            ...cabang,
            { id: "batas", label: "Batas pakai", cell: (v) => <Badged badge={v.lapsed ? <StatusBadge tone="danger">Lewat batas pakai</StatusBadge> : <StatusBadge tone="warning">Terbuka</StatusBadge>}><span className="text-xs text-muted-foreground">{when(v.use_by)}</span></Badged> },
            { id: "sisa", label: "Sisa", numeric: true, cell: (v) => qty(v.remaining, v.unit) },
          ]} />
      </Section>
      </DashboardCell>}
      </DashboardGrid>
    </ListPage>
  );
}

export default function BatchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
