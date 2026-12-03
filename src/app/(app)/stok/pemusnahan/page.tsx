// Pemusnahan (19 §2.9 "Pemusnahan dengan saksi & persetujuan", UX-11 action, CD-21, SET-43; HYG-NAV-2, E2-04). Pharmacist and owner. Lists
// the disposal candidates of one branch (unfit batches with stock: expired, recalled, quarantined, temperature excursion) and those
// expiring soon, with the SET-43 approval thresholds. The pharmacist records a disposal on a candidate (witness, quantity, reason); the
// database posts it or opens a `disposal` approval. The branch's disposals are listed with their state.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { BranchChips, NotOkState } from "../frame";
import { DisposeForm } from "../forms";
import { date, UNFIT_LABEL, when } from "../labels";
import { loadPemusnahan } from "./data";
import { candidates, daysLabel, DISPOSAL_STATE, soon } from "./model";

export const metadata: Metadata = { title: "Pemusnahan — Stok — Clinic Dashboard" };
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const rp = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(n)}`;
const qf = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 });

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadPemusnahan(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Pemusnahan" />;
  const wide = d.role !== "pharmacist";
  const link = (item: string) => `/stok/item/${item}${wide ? `?cabang=${d.branch.id}` : ""}`;
  const cand = candidates(d.watch);
  const later = soon(d.watch);
  const pending = new Set(d.disposals.disposals.filter((x) => x.state === "pending_approval").map((x) => x.batch_id));
  const recorder = d.role === "pharmacist";
  return (
    <ListPage as="section" title={`Pemusnahan · ${d.branch.name}`}
      state={cand.length === 0 && later.length === 0 && d.disposals.disposals.length === 0 ? { kind: "empty", message: "Tidak ada batch tidak layak atau hampir kedaluwarsa di cabang ini." } : { kind: "rows" }}>
      {wide && <BranchChips path="/stok/pemusnahan" branches={d.stock.branches} active={d.branch.id} />}
      {d.thresholds && (
        <section aria-labelledby="ambang" className="grid min-w-0 gap-1 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
          <h2 id="ambang" className="m-0 text-base font-semibold text-foreground">Siapa yang menyetujui</h2>
          <p className={muted}>Persetujuan kedua mulai {rp(d.thresholds.musnah_kedua_kejadian)} per kejadian atau {rp(d.thresholds.musnah_kedua_bulan)} per bulan; Owner mulai {rp(d.thresholds.musnah_owner)}. Pengaju tidak pernah menyetujui permintaannya sendiri.</p>
          <p className={muted}>{d.role === "owner" ? <>Ambang diatur di <Link href="/pengaturan/uang" className="font-semibold text-[var(--tint)]">Pengaturan › Uang & Kasir</Link>.</> : "Ambang diatur Owner di Pengaturan › Uang & Kasir."}</p>
        </section>
      )}
      <section aria-labelledby="calon" className="grid min-w-0 gap-2">
          <h2 id="calon" className="m-0 text-base font-semibold text-foreground">Calon pemusnahan ({cand.length})</h2>
          {cand.length === 0 && <p className={muted}>Tidak ada batch yang perlu dimusnahkan sekarang.</p>}
          {cand.length > 0 && <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
            {cand.map((b) => (
              <li key={b.id} data-batch={b.id} className="grid min-w-0 gap-1 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Link href={link(b.item_id)} className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)] [overflow-wrap:anywhere]">{b.name}</Link>
                  <StatusBadge tone="danger">{UNFIT_LABEL[b.unfit ?? ""] ?? "Tidak layak"}</StatusBadge>
                </div>
                <span className={muted}>Batch {b.batch_no} · kedaluwarsa {date(b.expiry)} ({daysLabel(b)}) · sisa {qf.format(b.quantity)} {b.unit}{b.hold_reason ? ` · ${b.hold_reason}` : ""}</span>
                {pending.has(b.id) ? <p className={muted}>Pemusnahan batch ini menunggu persetujuan.</p>
                  : recorder && (d.disposals.witnesses.length > 0
                    ? <DisposeForm ctx={d.ctx} batch={b.id} label={b.batch_no} unit={b.unit} max={b.quantity} witnesses={d.disposals.witnesses} />
                    : <p className={muted}>Belum ada staf lain di cabang ini yang bisa menjadi saksi.</p>)}
              </li>
            ))}
          </ul>}
        </section>
      {d.disposals.disposals.length > 0 && (
        <section aria-labelledby="riwayat" className="grid min-w-0 gap-2">
          <h2 id="riwayat" className="m-0 text-base font-semibold text-foreground">Riwayat pemusnahan</h2>
          <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
            {d.disposals.disposals.map((x) => (
              <li key={x.id} data-disposal={x.id} className="grid min-w-0 gap-1 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="font-semibold [overflow-wrap:anywhere]">{x.name}</span>
                  <StatusBadge tone={DISPOSAL_STATE[x.state]?.tone ?? "neutral"}>{DISPOSAL_STATE[x.state]?.label ?? x.state}</StatusBadge>
                </div>
                <span className={muted}>{x.vial ? "Sisa vial · " : ""}Batch {x.batch_no}{x.depot_name ? ` · ${x.depot_name}` : ""} · {qf.format(x.quantity)} {x.unit} · perkiraan {rp(x.value)} · {UNFIT_LABEL[x.cause] ?? x.cause}</span>
                <span className={muted}>{when(x.requested_at)} · dicatat {x.requested_by_name ?? "—"} · saksi {x.witness_name ?? "—"} · {x.reason}</span>
                {x.state === "pending_approval" && x.approval_id && d.role === "owner" && (
                  <Link href={`/persetujuan/${x.approval_id}`} className="inline-flex min-h-[var(--target)] items-center self-start font-semibold text-[var(--tint)]">Buka di Persetujuan</Link>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {later.length > 0 && (
        <section aria-labelledby="segera" className="grid min-w-0 gap-2">
          <h2 id="segera" className="m-0 text-base font-semibold text-foreground">Segera kedaluwarsa ({later.length})</h2>
          <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
            {later.map((b) => (
              <li key={b.id} className="grid min-w-0 gap-1 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
                <div className="flex min-w-0 flex-wrap items-center gap-2"><Link href={link(b.item_id)} className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)] [overflow-wrap:anywhere]">{b.name}</Link>
                  <StatusBadge tone="warning">{daysLabel(b)}</StatusBadge></div>
                <span className={muted}>Batch {b.batch_no} · kedaluwarsa {date(b.expiry)} · sisa {qf.format(b.quantity)} {b.unit}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </ListPage>
  );
}

export default function PemusnahanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat calon pemusnahan" />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
