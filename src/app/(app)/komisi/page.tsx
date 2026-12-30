// Rekap Komisi & Batch (UX-16, 17:214-217, PR-23; T-087): month batches by state with their recipients and net payable; the commission
// accrued and not yet in a batch; staff receivables of members who left (B-21). Buat Batch and Tandai Dibayar (finance); Setujui Batch
// in Persetujuan (owner; never the requester). Readers: owner, finance, auditor (DEC-099). No patient data.
import { cn } from "cn";
import { ListChecks } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../auth/policy";
import { UntilTier } from "../../../components/templates/data-table";
import { ItemCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { ListPage, RowList } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "../../../components/ui/card";
import { SecondTrack } from "../../../components/templates/own-tabs";
import { EmptyState, LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { BatchSummary } from "../../../modules/commission/commission";
import { BATCH_READERS, lastMonth, loadBatches, siblings, thisMonth } from "./data";
import { OpenBatchForm } from "./forms";
import { BATCH, closes, day, month, overdue, rp } from "./labels";
import { debtState } from "./piutang";

export const metadata: Metadata = { title: "Rekap Komisi" };
const TITLE = "Rekap Komisi";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

// The recipients of a draft are fixed when it is submitted (0102), so its figures are not Rp0; the batch itself shows them as they stand (0269).
const paid = (b: BatchSummary) => (b.paid_at ? day(b.paid_at) : b.pay_on ? `${day(b.pay_on)}${overdue(b) ? " (sudah lewat)" : ""}` : "Belum ditentukan");
const pending = (b: BatchSummary) => b.state === "draft" && b.recipients === 0;

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const d = await loadBatches();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "rekap komisi", page: "/komisi", roles: [...BATCH_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "error", message: "Rekap komisi belum bisa dimuat.", retryHref: "/komisi" }} />;
  const l = d.d;
  const state = typeof sp.status === "string" && Object.hasOwn(BATCH, sp.status) ? sp.status : null;
  const rows = state ? l.batches.filter((b) => b.state === state) : l.batches;
  const chips = [{ label: "Semua", href: "/komisi", active: !state, count: l.batches.length },
    ...Object.entries(BATCH).map(([k, [label]]) => ({ label, href: `/komisi?status=${k}`, active: state === k, count: l.batches.filter((b) => b.state === k).length }))];
  const open = l.receivables.filter((r) => r.state === "open" && !r.deferred);
  const adj = Number(l.unbatched.adjustments);
  return (
    <ListPage as="section" title={TITLE} subtitle="Komisi staf per bulan dalam satu batch, disetujui Owner, lalu dibayar." tabs={siblings(l.role, "rekap-komisi")} state={{ kind: "rows" }}
      actionSlot={l.can_open && <OpenBatchForm ctx={d.ctx} period={lastMonth()} max={thisMonth()} />}>
      {l.role === "auditor" && <p className={muted}>Mode baca: auditor melihat batch tanpa mengubahnya.</p>}
      {d.asked > 0 && (
        <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
          <span>{`${d.asked} pertanyaan staf tentang komisi menunggu jawaban.`}</span>
          <Link href="/komisi/pertanyaan" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Buka Pertanyaan</Link>
        </p>
      )}
      <Card role="region" aria-label="Komisi belum masuk batch">
        <CardContent className="flex min-w-0 flex-wrap items-center gap-x-10 gap-y-3">
          <dl className="m-0 grid min-w-0 gap-1">
            <dt className="text-sm font-medium text-foreground">Komisi berjalan, belum masuk batch</dt>
            <dd className="m-0 text-2xl font-bold leading-8 tracking-tight tabular-nums [overflow-wrap:anywhere]">{rp(Number(l.unbatched.gross) + adj)}</dd>
            <dd className="m-0 text-xs tabular-nums text-muted-foreground">{adj !== 0 ? `Komisi ${rp(Number(l.unbatched.gross))} · Penyesuaian ${rp(adj)}` : "Masuk batch saat bulannya ditutup"}</dd>
          </dl>
          <p className={`${muted} max-w-[65ch] flex-[1_1_20rem]`}>Komisi dihitung saat pembayaran diterima dan tindakan selesai. Refund, hapus buku dan paket yang ditutup dicatat sebagai penyesuaian.</p>
        </CardContent>
      </Card>
      <Card role="region" aria-labelledby="batch-komisi" className="gap-4">
        <CardHeader>
          <CardTitle><h2 id="batch-komisi" className="m-0 text-base font-semibold">Batch per bulan</h2></CardTitle>
          <CardDescription className="text-xs tabular-nums">{`Menampilkan ${rows.length} batch`}</CardDescription>
          {l.role === "owner" && l.batches.some((b) => b.state === "pending_approval") && (
            <CardAction><Link href="/persetujuan" className={cn(buttonVariants({ variant: "outline" }), "no-underline")}><ListChecks aria-hidden="true" />Setujui di Persetujuan</Link></CardAction>
          )}
        </CardHeader>
        <CardContent className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          {l.batches.length > 0 && (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <SecondTrack label="Status batch" short="Status" items={chips} />
              {state && <Link href="/komisi" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "no-underline")}>Hapus Filter</Link>}
            </div>
          )}
          {rows.length > 0 ? (
            <TableOrRows label="Batch komisi" rows={rows} rowKey={(b) => b.id} columns={[
              { id: "bulan", label: "Bulan", cell: (b) => <ItemCell name={month(b.period)} code={<><UntilTier at="t4">{[`Tutup ${closes(b.period_end)}`, b.submitted_by && `diajukan ${b.submitted_by}`].filter(Boolean).join(" · ")}</UntilTier><UntilTier at="t3">{`Tanggal bayar: ${paid(b)}`}</UntilTier></>} href={`/komisi/batch/${b.id}`} /> },
              { id: "status", label: "Status", cell: (b) => <StatusBadge tone={BATCH[b.state][1]}>{BATCH[b.state][0]}</StatusBadge> },
              { id: "tutup", label: "Tanggal tutup", at: "t4", cell: (b) => closes(b.period_end) },
              { id: "penerima", label: "Penerima", numeric: true, off: pending, cell: (b) => (pending(b) ? "Masih berubah" : b.recipients) },
              { id: "nilai", label: "Dibayarkan", numeric: true, off: pending, cell: (b) => (pending(b) ? "Belum pasti, lihat batch" : rp(Number(b.net_payable))) },
              { id: "bayar", label: "Tanggal bayar", at: "t3", off: (b) => !b.paid_at && !b.pay_on, cell: paid },
              { id: "pengaju", label: "Diajukan oleh", at: "t4", off: (b) => !b.submitted_by, cell: (b) => b.submitted_by ?? "Belum diajukan" },
            ]} row={(b) => (
              <WorkRow key={b.id} href={`/komisi/batch/${b.id}`} name={month(b.period)} badge={<StatusBadge tone={BATCH[b.state][1]}>{BATCH[b.state][0]}</StatusBadge>}
                detail={[`Tutup ${closes(b.period_end)}`, pending(b) ? "jumlahnya belum pasti" : `${b.recipients} penerima · ${rp(Number(b.net_payable))}`, b.pay_on && b.state !== "paid" && `bayar ${day(b.pay_on)}${overdue(b) ? ", sudah lewat" : ""}`, b.submitted_by && `diajukan ${b.submitted_by}`].filter(Boolean).join(" · ")} />
            )} />
          ) : (
            // the card is the box of this state
            <div className="[&>*]:border-0">
              <EmptyState message={state && l.batches.length > 0 ? "Tidak ada batch dengan status ini."
                : l.can_open ? "Belum ada batch komisi. Buat batch bulan lalu setelah tanggal tutupnya lewat." : "Belum ada batch komisi."} />
            </div>
          )}
        </CardContent>
      </Card>
      {l.receivables.length > 0 && (
        <section aria-labelledby="piutang-staf" className="grid min-w-0 gap-2">
          <div className="grid min-w-0 gap-0.5">
            <h2 id="piutang-staf" className="m-0 text-base font-semibold text-foreground">Piutang Staf</h2>
            <p className={muted}>{`Komisi yang harus dikembalikan staf yang sudah keluar. ${open.length > 0 && l.role !== "owner" ? "Menunggu keputusan Owner." : "Owner memutuskan berapa yang diterima dan berapa yang dihapuskan."}`}</p>
          </div>
          <RowList label="Piutang staf">
            {l.receivables.map((r) => (
              <WorkRow key={r.id} person name={r.staff} href={`/komisi/piutang/${r.id}`} badge={<StatusBadge tone={debtState(r)[1]}>{debtState(r)[0]}</StatusBadge>}
                detail={r.state === "open" ? `Sisa ${rp(Number(r.open))}` : [`Awalnya ${rp(Number(r.amount))}`, r.decision_reason].filter(Boolean).join(" · ")} />
            ))}
          </RowList>
        </section>
      )}
    </ListPage>
  );
}

export default function KomisiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
