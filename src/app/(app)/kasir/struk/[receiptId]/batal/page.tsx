// Kasir ▸ Struk ▸ Batalkan Pembayaran (0490): a receipt that should not have been taken is taken back in its own shift. The cashier who took it asks, a manager or
// the owner approves; the bill is open again and the receipt stays, marked. When it can no longer be taken back, the page says why and leads to the refund.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { activeZone } from "../../../../active-zone";
import { FormColumns, FormGuide, FormSection } from "../../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../../components/ui/button";
import { BlockedState, LoadingList } from "../../../../../../components/ui/states";
import { StatusBadge } from "../../../../../../components/ui/status-badge";
import { loadReceipt } from "../../../data";
import { Main, muted, NotOkState, pair } from "../../../frame";
import { PAYERS, rp, when } from "../../../labels";
import { CANCEL_BLOCKED, CANCEL_STATE, REFUND_INSTEAD, tenderName } from "../../correction";
import { CancelPaymentForm, WithdrawCancel } from "./form";

export const metadata: Metadata = { title: "Batalkan Pembayaran" };

async function Body({ params }: { params: Promise<{ receiptId: string }> }) {
  const { receiptId } = await params;
  const d = await loadReceipt(receiptId);
  const tz = await activeZone();
  if (d.kind !== "ok") return <NotOkState d={d} title="Batalkan Pembayaran" missing="Struk tidak ditemukan di cabang ini." />;
  const r = d.r, c = r.cancel, blocked = r.cancel_blocked;
  const cash = r.payments.filter((p) => p.method === "cash").reduce((t, p) => t + p.amount, 0);
  const before = [
    cash > 0 && `Kembalikan ${rp(cash)} tunai ke pasien, kecuali uangnya memang tidak pernah diterima.`,
    r.payments.some((p) => p.method === "edc") && "Batalkan juga transaksinya (void) di mesin EDC.",
    r.payments.some((p) => p.method === "paylater") && "Batalkan juga transaksinya di aplikasi paylater.",
    r.payments.some((p) => p.method === "voucher") && "Kembalikan juga kode vouchernya di aplikasi platform bila sudah ditandai terpakai.",
    r.payments.some((p) => p.method === "transfer" || p.method === "qris_manual") && "Uang yang sudah masuk ke rekening klinik dikembalikan ke pasien, atau dicatat lagi di tagihan yang benar dengan nomor referensi yang sama.",
  ].filter((x) => typeof x === "string");
  return (
    <>
      <PageTitle title="Batalkan Pembayaran" subtitle={`Struk ${r.number} · ${when(r.issued_at, tz)}`} back={{ label: "Struk", href: `/kasir/struk/${r.id}` }} />
      <FormColumns side={(
        <>
          <FormSection title="Yang dibatalkan" stacked>
            <dl className="m-0 grid min-w-0 gap-2 text-sm tabular-nums">
              {r.payments.map((p) => <div key={p.seq} className={pair}><dt className="text-muted-foreground">{tenderName(p.method)}</dt><dd className="m-0 font-medium">{rp(p.amount)}</dd></div>)}
              <div className={`${pair} border-t border-border pt-2`}><dt className="font-medium">Total struk</dt><dd className="m-0 font-bold">{rp(r.total)}</dd></div>
            </dl>
          </FormSection>
          <FormGuide title="Yang perlu diketahui" items={["Tagihannya terbuka lagi, jadi bisa dibayar ulang dengan benar atau dibatalkan.", "Berlaku setelah disetujui Manajer atau Owner, dan hanya sebelum uang shift dihitung.", "Struk lama tetap tersimpan dengan tanda dibatalkan. Komisi dan PPN dari pembayaran ini ikut ditarik."]} />
        </>
      )}>
        {c?.state === "pending" ? null
          : blocked ? (
            <>
              {blocked === "cancelled" ? <BlockedState reason="Pembayaran ini sudah dibatalkan" unblock="Tagihannya terbuka lagi" /> : <BlockedState reason="Pembayaran ini tidak bisa dibatalkan" unblock={CANCEL_BLOCKED[blocked] ?? "Muat ulang halaman"} />}
              {r.invoice_id && REFUND_INSTEAD.has(blocked) && PAYERS.has(d.role) && <Link href={`/piutang/refund/baru?tagihan=${r.invoice_id}`} className={`${buttonVariants({ variant: "outline" })} justify-self-start no-underline`}>Ajukan Refund</Link>}
            </>
          )
          : r.taken_by?.mine ? <CancelPaymentForm ctx={d.ctx} receipt={r.id} before={before} />
          : <BlockedState reason={`Pembayaran ini diterima ${r.taken_by?.name ?? "kasir lain"}`} unblock="Hanya kasir yang menerimanya yang mengajukan pembatalan" />}
        {c && (
          <FormSection title="Pengajuan pembatalan" stacked>
            <div className="grid min-w-0 gap-1.5 text-sm">
              <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"><StatusBadge tone={CANCEL_STATE[c.state].tone}>{CANCEL_STATE[c.state].label}</StatusBadge>
                <span className={muted}>{[`Diajukan ${when(c.requested_at, tz)}`, c.decided_by && c.state !== "cancelled" && `diputuskan ${c.decided_by}`].filter(Boolean).join(" · ")}</span></span>
              {c.reason && <span className={muted}>{`Alasan: ${c.reason}`}</span>}
              {c.decision_reason && <span className={muted}>{`Catatan keputusan: ${c.decision_reason}`}</span>}
              {c.state === "pending" && c.mine && <WithdrawCancel ctx={d.ctx} approval={c.approval_id} />}
              {c.state === "approved" && r.invoice_id && <Link href={`/kasir/${r.invoice_id}`} className={`${buttonVariants({ variant: "default" })} mt-2 justify-self-start no-underline`}>Buka Tagihan</Link>}
            </div>
          </FormSection>
        )}
      </FormColumns>
    </>
  );
}

export default function CancelPaymentPage({ params }: { params: Promise<{ receiptId: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
