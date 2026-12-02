// Stok ▸ Batch & Kedaluwarsa (19 §2.9): batches holding stock that are unfit (expired, recalled, quarantined), or
// expire within the SET-27 days, and the open vials with their use-by (CLIN-019).
import type { Metadata } from "next";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadWatch } from "../data";
import { BranchChips, NotOkState, RecallRecipients, segments } from "../frame";
import { BATCH_STATE, date, qty, UNFIT_LABEL, when } from "../labels";

export const metadata: Metadata = { title: "Batch & Kedaluwarsa — Stok — Clinic Dashboard" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadWatch(typeof q.cabang === "string" ? q.cabang : undefined, typeof q.lacak === "string" ? q.lacak : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Batch & Kedaluwarsa" />;
  const wide = !["manager", "pharmacist"].includes(d.stock.role);
  const w = d.watch;
  const link = (item: string) => `/stok/item/${item}${wide ? `?cabang=${d.branch.id}` : ""}`;
  return (
    <>
      <ListPage as="section" title={`Batch & Kedaluwarsa · ${d.branch.name}`} filters={segments("batch", d.branch.id, wide)}
        state={w.batches.length === 0 && w.vials.length === 0 ? { kind: "empty", message: `Tidak ada batch tak layak, ditahan, atau kedaluwarsa dalam ${w.near_expiry_days} hari, dan tidak ada vial terbuka.` } : { kind: "rows" }}>
        <div className="grid min-w-0 gap-5">
          <p className="m-0 text-sm text-muted-foreground">{`Batch yang kedaluwarsa dalam ${w.near_expiry_days} hari, tidak layak pakai, atau vial terbuka. Semua batch ada di halaman item.`}</p>
          {w.vials.length === 0 && <p className="m-0 text-sm text-muted-foreground">Tidak ada vial terbuka.</p>}
          {w.vials.length > 0 && (
            <section aria-labelledby="vial-h" className="grid min-w-0 gap-2">
              <h2 id="vial-h" className="m-0 text-base font-semibold text-foreground">Vial Terbuka (Batas Pakai)</h2>
              <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
                {w.vials.map((v) => (
                  <li key={v.id} className="min-w-0 rounded-[var(--radius-group)] border border-border bg-card shadow-xs">
                    <Link href={link(v.item_id)} className="flex min-h-[var(--target)] min-w-0 items-center gap-3 p-4 text-[var(--label)] no-underline"><span className="grid min-w-0 flex-1 gap-1">
                      <span className="flex min-w-0 flex-wrap items-center gap-2"><span className="font-semibold [overflow-wrap:anywhere]">{v.name}</span>
                        {v.lapsed ? <StatusBadge tone="danger">Lewat batas pakai</StatusBadge> : <StatusBadge tone="warning">Terbuka</StatusBadge>}</span>
                      <span className="text-[0.94rem] tabular-nums">{`Batch ${v.batch_no} · sisa ${qty(v.remaining, v.unit)} · batas ${when(v.use_by)}`}</span>
                    </span><ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /></Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {w.batches.length === 0 && <p className="m-0 text-sm text-muted-foreground">{`Tidak ada batch yang perlu perhatian dalam ${w.near_expiry_days} hari.`}</p>}
          {w.batches.length > 0 && (
            <section aria-labelledby="batch-h" className="grid min-w-0 gap-2">
              <h2 id="batch-h" className="m-0 text-base font-semibold text-foreground">{`Batch perlu perhatian (≤ ${w.near_expiry_days} hari)`}</h2>
              <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
                {w.batches.map((b) => (
                  <li key={b.id} className="min-w-0 rounded-[var(--radius-group)] border border-border bg-card shadow-xs">
                    <Link href={link(b.item_id)} className="flex min-h-[var(--target)] min-w-0 items-center gap-3 p-4 text-[var(--label)] no-underline"><span className="grid min-w-0 flex-1 gap-1">
                      <span className="flex min-w-0 flex-wrap items-center gap-2"><span className="font-semibold [overflow-wrap:anywhere]">{b.name}</span>
                        {b.unfit ? <StatusBadge tone="danger">{UNFIT_LABEL[b.unfit]}</StatusBadge> : <StatusBadge tone={b.state === "active" ? "warning" : BATCH_STATE[b.state].tone}>{b.state === "active" ? `${b.days_left} hari lagi` : BATCH_STATE[b.state].label}</StatusBadge>}</span>
                      <span className="text-[0.94rem] tabular-nums">{`Batch ${b.batch_no} · kedaluwarsa ${date(b.expiry)} · ${qty(b.quantity, b.unit)}`}</span>
                      {b.hold_reason && <span className="text-[0.88rem] text-[var(--label-2)] [overflow-wrap:anywhere]">{b.hold_reason}</span>}
                    </span><ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /></Link>
                    {d.recalls[b.id] ? <div className="min-w-0 px-4 pb-4"><RecallRecipients trace={d.recalls[b.id]} linkDispensing /></div>
                      : b.state === "recalled" && d.stock.role === "pharmacist" && (
                        <Link href={`/stok/batch?${new URLSearchParams({ ...(typeof q.cabang === "string" ? { cabang: q.cabang } : {}), lacak: b.id })}`}
                          className="mx-4 mb-4 inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Lacak penerima</Link>
                      )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </ListPage>
      {wide && <BranchChips path="/stok/batch" branches={d.stock.branches} active={d.branch.id} />}
    </>
  );
}

export default function BatchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
