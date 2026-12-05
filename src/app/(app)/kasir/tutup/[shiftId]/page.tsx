// One shift (UX-15; T-085): the shift summary (K23: sales vs money received), what should be in hand per payment method (cash
// counted; EDC/transfer against slips and bank; QRIS/VA/link by Finance; balance not drawer money), the count form for the cashier or
// a branch manager while open or in recount, the counts with their approval state, the payments in the shift and the branch's open
// tagihan. Cetak Ringkasan prints the summary without the app shell (19:118).
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DetailPage, KpiRow, ListPage } from "../../../../../components/templates/templates";
import { LoadingList, SuccessNotice } from "../../../../../components/ui/states";
import { loadShift } from "../data";
import { CountForm } from "../forms";
import { ROLE, rp, SHIFT_STATE, signed, TENDER, TENDER_NOTE, when } from "../labels";
import { PrintSummary } from "../print";

export const metadata: Metadata = { title: "Shift Kasir — Clinic Dashboard" };
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const card = "grid min-w-0 gap-1 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3";
const APPROVAL: Record<string, string> = { pending: "Menunggu persetujuan", approved: "Disetujui", rejected: "Ditolak", cancelled: "Dibatalkan" };
const th = "px-2 py-1.5 text-left text-xs font-semibold text-muted-foreground";
const td = "px-2 py-1.5 align-top";
// "Rina Oktaviani (FO/Kasir Kemang)" → "Rina Oktaviani": a role/branch suffix in a display name moves to the meta line.
const bare = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, "") || name;

async function Body({ params, searchParams }: { params: Promise<{ shiftId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { shiftId } = await params;
  const sent = (await searchParams).dikirim === "1";
  const r = await loadShift(shiftId);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title="Shift Kasir" state={{ kind: "permission", object: "tutup kasir" }} />;
  if (r.kind !== "ok") return <ListPage as="section" title="Shift Kasir" state={{ kind: "empty", message: "Shift tidak ditemukan.", action: "Kembali ke Tutup Kasir", actionHref: "/kasir/tutup" }} />;
  const d = r.d;
  const s = d.shift;
  const cash = d.expected.find((e) => e.method === "cash");
  const last = d.counts[d.counts.length - 1];
  const waitingOwner = s.state === "pending_approval" && last?.escalated;
  // K23 reconciliation line: payments without a tagihan in this shift (balance top-ups, receivable collections, booking deposits —
  // their writers insert payments with invoice_id NULL) are money received but not sales; sales are also counted without PPN.
  const noInvoice = d.payments.filter((p) => !p.invoice_id && p.method !== "balance").reduce((t, p) => t + p.amount, 0);
  return (
    <DetailPage as="section" title={`Shift ${bare(s.cashier.name)}`}
      subtitle={`${s.cashier.name !== bare(s.cashier.name) ? `${s.cashier.name.slice(bare(s.cashier.name).length).trim().replace(/^\(|\)$/g, "")} · ` : ""}${s.branch.name} · dibuka ${when(s.opened_at)}${s.closed_at ? ` · ditutup ${when(s.closed_at)}` : ""}`}
      status={{ tone: SHIFT_STATE[s.state].tone, label: SHIFT_STATE[s.state].label }}
      sections={[
        { id: "ringkasan", label: "Ringkasan shift", content: (
          <div className="grid min-w-0 gap-3">
            {sent && <SuccessNotice message={s.state === "closed" ? "Hitungan dikirim. Kasir ditutup." : "Hitungan dikirim. Menunggu persetujuan."} />}
            <KpiRow items={[
              { label: "Penjualan (tanpa PPN)", value: rp(d.k23.sales), basis: "Tagihan yang diterbitkan kasir ini di shift" },
              { label: "Uang diterima", value: rp(d.k23.received),
                basis: noInvoice > 0 ? `Termasuk ${rp(noInvoice)} tanpa tagihan (isi saldo, pelunasan piutang, DP) dan PPN` : "Semua metode kecuali saldo; termasuk PPN" },
            ]} />
            <p className={`${muted} tabular-nums`}>{`Tagihan terbuka di cabang: ${d.open_tagihan.count} (${rp(d.open_tagihan.total)})`}</p>
            {s.state === "closed" && <p className={muted}>Shift sudah ditutup. Pembayaran baru masuk ke shift berikutnya.</p>}
            <PrintSummary />
          </div>
        ) },
        { id: "metode", label: "Seharusnya per metode bayar", content: (
          <div className="grid min-w-0 gap-2">
            <p className={`${muted} tabular-nums`}>{`Modal awal ${rp(s.opening_float)}${s.auto_opened ? " · kasir dibuka otomatis oleh pembayaran pertama" : ""}`}</p>
            <ul className="m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] gap-2 p-0 min-[700px]:grid-cols-2">
              {d.expected.map((e) => (
                <li key={e.method} className={card}>
                  <span className="font-semibold tabular-nums">{`${TENDER[e.method] ?? e.method} · ${rp(e.expected)}`}</span>
                  <span className={`${muted} tabular-nums`}>{e.method === "cash"
                    ? `${e.payments} pembayaran${e.paid_out ? ` · keluar ${rp(e.paid_out)}` : ""}${e.counted != null ? ` · dihitung ${rp(e.counted)}` : ` · ${TENDER_NOTE.cash}`}`
                    : `${e.payments} pembayaran · ${TENDER_NOTE[e.method] ?? ""}`}</span>
                </li>
              ))}
            </ul>
          </div>
        ) },
        ...(d.can_count && cash ? [{ id: "hitung", label: s.state === "recount" ? "Hitung ulang" : "Tutup kasir", content: (
          <div className="grid min-w-0 gap-2 print:hidden">
            {s.state === "recount" && last?.approval?.state === "rejected" && (
              <p role="status" className="m-0 font-semibold [overflow-wrap:anywhere]">{`Hitungan ditolak${last.approval.decision_reason ? `: ${last.approval.decision_reason}` : ""}. Hitung ulang uang di laci.`}</p>
            )}
            <CountForm ctx={r.ctx} shift={s.id} expected={cash.expected} threshold={d.threshold} recount={s.state === "recount"} />
          </div>
        ) }] : []),
        ...(s.state === "pending_approval" ? [{ id: "persetujuan", label: "Persetujuan", content: (
          <div className="grid min-w-0 content-start gap-1">
            <p className="m-0 [overflow-wrap:anywhere]">{waitingOwner ? "Menunggu persetujuan Owner." : "Menunggu persetujuan manajer."}</p>
            {waitingOwner && <p className={`${muted} tabular-nums`}>{`Selisih di atas ${rp(last.threshold)} — diteruskan ke Owner.`}</p>}
            {r.role === "manager" && !d.manager_decides && <p className={muted}>Di atas batas Anda — diteruskan ke Owner.</p>}
            {(r.role === "owner" || (r.role === "manager" && d.manager_decides)) && last?.approval && (
              <Link href={`/persetujuan/${last.approval.id}`} className="inline-flex min-h-[var(--target)] items-center self-start font-semibold text-[var(--tint)] print:hidden">Buka di Persetujuan</Link>
            )}
          </div>
        ) }] : []),
        ...(d.counts.length ? [{ id: "riwayat", label: "Riwayat hitungan", content: (
          <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
            {d.counts.map((c) => (
              <li key={c.id} className={card}>
                <span className="font-semibold tabular-nums">{`Hitungan ${c.seq} · ${rp(c.counted_cash)} · ${signed(c.variance)}`}</span>
                <span className={muted}>{`${c.counted_by} (${ROLE[c.counted_as] ?? c.counted_as}) · ${when(c.counted_at)}${c.reason ? ` · ${c.reason}` : ""}`}</span>
                {c.approval && (
                  <span className={muted}>{`${APPROVAL[c.approval.state]}${c.approval.decided_by ? ` oleh ${c.approval.decided_by} sebagai ${ROLE[c.approval.decided_as ?? ""] ?? c.approval.decided_as}` : ""}`}</span>
                )}
              </li>
            ))}
          </ul>
        ) }] : []),
        { id: "pembayaran", label: "Pembayaran di shift ini", content: d.payments.length === 0 ? <p className={muted}>Belum ada pembayaran.</p> : (
          <>
            {/* Regular width: a table (amounts aligned, the reference labelled); compact: a two-line row per payment. */}
            <table className="hidden w-full min-w-0 border-collapse text-sm min-[700px]:table">
              <caption className="sr-only">Pembayaran di shift ini</caption>
              <thead><tr className="border-b border-border"><th scope="col" className={th}>Metode</th><th scope="col" className={`${th} text-right`}>Jumlah</th>
                <th scope="col" className={th}>Waktu</th><th scope="col" className={th}>Pasien</th><th scope="col" className={th}>Ref.</th></tr></thead>
              <tbody>
                {d.payments.map((p) => (
                  <tr key={p.id} className="border-b border-[var(--separator)] last:border-b-0">
                    <td className={td}><Link href={`/kasir/struk/${p.receipt_id}`} className="inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center font-semibold text-[var(--tint)]">{TENDER[p.method] ?? p.method}</Link></td>
                    <td className={`${td} text-right tabular-nums`}>{rp(p.amount)}</td>
                    <td className={`${td} whitespace-nowrap`}>{when(p.received_at)}</td>
                    <td className={`${td} [overflow-wrap:anywhere]`}>{p.patient ? <>{p.patient.name ?? "Pasien"} <span className="whitespace-nowrap text-muted-foreground">{p.patient.mrn}</span></> : "—"}</td>
                    <td className={`${td} tabular-nums text-muted-foreground`}>{p.reference ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="m-0 grid min-w-0 list-none gap-0 p-0 min-[700px]:hidden">
              {d.payments.map((p) => (
                <li key={p.id} className="grid min-w-0 gap-0.5 border-b border-[var(--separator)] py-2 last:border-b-0">
                  <span className="flex min-w-0 items-baseline justify-between gap-2">
                    <Link href={`/kasir/struk/${p.receipt_id}`} className="inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center font-semibold text-[var(--tint)]">{TENDER[p.method] ?? p.method}</Link>
                    <span className="font-semibold tabular-nums">{rp(p.amount)}</span>
                  </span>
                  <span className={muted}>{[p.patient && `${p.patient.name ?? "Pasien"} ${p.patient.mrn}`, when(p.received_at), p.reference && `Ref. ${p.reference}`].filter(Boolean).join(" · ")}</span>
                </li>
              ))}
            </ul>
          </>
        ) },
      ]}
      related={[{ label: "Semua shift", href: "/kasir/tutup" }, { label: "Tagihan terbuka", href: "/kasir/terbuka" }]} />
  );
}

export default function ShiftPage(props: { params: Promise<{ shiftId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={4} />}><Body {...props} /></Suspense></main>;
}
