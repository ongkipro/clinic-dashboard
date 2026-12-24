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
import { Badged, branchQ, link, NotOkState, otherPages, RecallRecipients, Section } from "../frame";
import { BATCH_STATE, date, nearTone, qty, UNFIT_LABEL, when } from "../labels";

export const metadata: Metadata = { title: "Batch & Kedaluwarsa · Stok" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadWatch(typeof q.cabang === "string" ? q.cabang : undefined, typeof q.lacak === "string" ? q.lacak : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Batch & Kedaluwarsa" page="/stok/batch" />;
  const w = d.watch;
  const item = (id: string) => `/stok/item/${id}${branchQ(d.stock.role, d.branch.id)}`;
  type Batch = (typeof w.batches)[number];
  const state = (b: Batch) => (b.unfit ? <StatusBadge tone="danger">{UNFIT_LABEL[b.unfit]}</StatusBadge>
    : b.state === "active" ? <StatusBadge tone={nearTone(b.days_left)}>{b.days_left === 0 ? "Kedaluwarsa hari ini" : `${b.days_left} hari lagi`}</StatusBadge>
      : <StatusBadge tone={BATCH_STATE[b.state].tone}>{BATCH_STATE[b.state].label}</StatusBadge>);
  // What may not be used stands first; the rest stays in the order of its date.
  const batches = [...w.batches].sort((a, b) => Number(!!b.unfit) - Number(!!a.unfit));
  const removes = (b: Batch) => d.stock.role === "pharmacist" && b.unfit !== null && b.quantity > 0;
  const traced = w.batches.find((b) => d.recalls[b.id]);
  const trace = d.stock.role === "pharmacist" && w.batches.some((b) => b.state === "recalled");
  return (
    <ListPage as="section" title="Batch & Kedaluwarsa" subtitle="Batch yang perlu diperiksa dan vial yang sudah dibuka."
      {...otherPages(d.stock.role, "batch", d.branch.id)}
      branch={<BranchSelect ctx={d.ctx} branches={d.stock.branches} active={d.branch.id} path="/stok/batch" />}
      state={w.batches.length === 0 && w.vials.length === 0 ? { kind: "empty", message: `Tidak ada batch yang ditahan, tidak layak pakai, atau kedaluwarsa dalam ${w.near_expiry_days} hari, dan tidak ada vial terbuka.` } : { kind: "rows" }}>
      {traced && (
        <Section id="lacak" title={`Pelacakan ${traced.name}, batch ${traced.batch_no}`} description="Pasien yang sudah menerima batch yang ditarik ini.">
          <RecallRecipients trace={d.recalls[traced.id]} linkDispensing />
        </Section>
      )}
      {/* the vials beside the batches from t4; a sixth column (Penerima) takes the whole row until t5 */}
      <DashboardGrid>
      <DashboardCell span={{ t3: 12, t4: trace ? 12 : 8, t5: 8 }}>
      <Section id="batch" title={`Batch perlu perhatian (${w.batches.length})`}
        description={`${d.stock.near_expiry_raised_from ? `Pengaturan masih ${d.stock.near_expiry_raised_from} hari, tetapi peringatan selalu muncul paling lambat 90 hari sebelumnya. ` : ""}Kedaluwarsa dalam ${w.near_expiry_days} hari, ditahan, atau tidak layak pakai. Semua batch ada di halaman itemnya.`}>
        {w.batches.length === 0 ? <CardNote>Tidak ada batch yang perlu perhatian sekarang.</CardNote> : (
          <DataTable caption="Batch perlu perhatian" rows={batches} rowKey={(b) => b.id} columns={[
            { id: "item", label: "Item", cell: (b) => <ItemCell href={item(b.item_id)} name={b.name} /> },
            { id: "batch", label: "Batch", cell: (b) => b.batch_no },
            { id: "status", label: "Status", cell: (b) => <Badged badge={state(b)}>{(b.hold_reason || removes(b)) && <>
              {b.hold_reason && <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{b.hold_reason}</span>}
              {removes(b) && <Link href="/stok/pemusnahan" className={link}>Buka Pemusnahan<span className="sr-only">{` untuk batch ${b.batch_no}`}</span></Link>}
            </>}</Badged> },
            { id: "kedaluwarsa", label: "Kedaluwarsa", cell: (b) => date(b.expiry) },
            { id: "jumlah", label: "Sisa", numeric: true, cell: (b) => qty(b.quantity, b.unit) },
            ...(trace ? [{ id: "lacak", label: "Penerima", cell: (b: Batch) => (b.state === "recalled"
              ? <Link href={`${branchHref("/stok/batch", typeof q.cabang === "string" ? q.cabang : "", { lacak: b.id })}#lacak`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`} aria-label={`Lacak penerima batch ${b.batch_no}`}>Lacak penerima</Link>
              : "Tidak perlu"), off: (b: Batch) => b.state !== "recalled" }] : []),
          ]} />
        )}
      </Section>
      </DashboardCell>
      <DashboardCell span={{ t3: 12, t4: trace ? 12 : 4, t5: 4 }}>
      <Section id="vial" title={`Vial terbuka (${w.vials.length})`} description="Vial yang sudah dibuka, dengan batas pakainya.">
        {w.vials.length === 0 ? <CardNote>Tidak ada vial terbuka.</CardNote> : (
          <DataTable caption="Vial terbuka" from="32em" rows={w.vials} rowKey={(v) => v.id} columns={[
            { id: "item", label: "Item", cell: (v) => <ItemCell href={item(v.item_id)} name={v.name} code={`Batch ${v.batch_no}`} /> },
            { id: "batas", label: "Batas pakai", cell: (v) => <Badged badge={v.lapsed ? <StatusBadge tone="danger">Lewat batas pakai</StatusBadge> : <StatusBadge tone="warning">Terbuka</StatusBadge>}><span className="text-xs text-muted-foreground">{when(v.use_by)}</span></Badged> },
            { id: "sisa", label: "Sisa", numeric: true, cell: (v) => qty(v.remaining, v.unit) },
          ]} />
        )}
      </Section>
      </DashboardCell>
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
