// Kasir ▸ Struk ▸ Koreksi Metode (0356): a payment recorded with the wrong method. The cashier who took it asks while the shift is open, a manager or the
// owner approves. Everyone else who reads receipts sees what was asked and decided.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FormColumns, FormGuide, FormSection } from "../../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../../components/ui/states";
import { StatusBadge } from "../../../../../../components/ui/status-badge";
import { correctionSheet } from "../../../../../../modules/cashier/corrections/corrections";
import { getReceipt, type Receipt } from "../../../../../../modules/cashier/kasir/kasir";
import { frame, receiptZone } from "../../../data";
import { Main, muted, NotOkState, pair } from "../../../frame";
import { rp, when } from "../../../labels";
import { CORRECTION_BLOCKED, CORRECTION_STATE, tenderName } from "../../correction";
import { CorrectionForm, WithdrawCorrection } from "./form";

export const metadata: Metadata = { title: "Koreksi Metode" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function Body({ params }: { params: Promise<{ receiptId: string }> }) {
  const { receiptId } = await params;
  const d = UUID.test(receiptId) ? await frame(async (db) => ({ sheet: await correctionSheet(db, receiptId), receipt: (await getReceipt(db, receiptId)) as Receipt, tz: await receiptZone(db, receiptId) })) : { kind: "not-found" as const };
  if (d.kind !== "ok") return <NotOkState d={d} title="Koreksi Metode" missing="Struk tidak ditemukan di cabang ini." />;
  const tz = d.tz ?? "Asia/Jakarta";
  const { sheet: s, receipt: r } = d;
  // AU-money-23: before the money of the shift is counted the whole payment can be taken back; after that a wrong amount is a refund
  const wrongAmount = r.invoice_id && !r.cancel_blocked && r.cancel?.state !== "approved";
  const waiting = s.payments.filter((p) => p.corrections[0]?.state === "pending");
  const open = s.payments.filter((p) => p.mine && !p.blocked && !waiting.includes(p));
  const history = s.payments.flatMap((p) => p.corrections.map((c) => ({ ...c, mine: p.mine, amount: p.amount })));
  // why nothing can be asked: somebody else's payment first, then what stops the payment itself
  const other = s.payments.find((p) => !p.blocked && !p.mine);
  const stopped = s.payments.find((p) => p.blocked);
  return (
    <>
      <PageTitle title="Koreksi Metode" subtitle={`Struk ${s.number} · ${when(s.issued_at, tz)}`} back={{ label: "Struk", href: `/kasir/struk/${s.receipt_id}` }} />
      <FormColumns side={(
        <>
          <FormSection title="Pembayaran di struk ini" stacked>
            <dl className="m-0 grid min-w-0 gap-2 text-sm tabular-nums">
              {s.payments.map((p) => <div key={p.id} className={pair}><dt className="text-muted-foreground">{tenderName(p.method)}</dt><dd className="m-0 font-medium">{rp(p.amount)}</dd></div>)}
            </dl>
          </FormSection>
          <FormGuide title="Yang perlu diketahui" items={[
            wrongAmount ? <>Hanya metodenya yang berubah, bukan jumlahnya. Jumlahnya salah? Selama shift belum dihitung, pakai <Link href={`/kasir/struk/${s.receipt_id}/batal`} prefetch={false} className="font-medium text-primary underline underline-offset-2">Batalkan Pembayaran</Link>, lalu terima lagi dengan jumlah yang benar.</>
              : "Hanya metodenya yang berubah, bukan jumlahnya. Uang shift ini sudah dihitung atau pembayarannya tidak bisa dibatalkan lagi, jadi jumlah yang salah diperbaiki lewat refund.", "Berlaku setelah disetujui Manajer atau Owner, dan hanya sebelum uang shift dihitung.", "Struk lama tetap tersimpan, dengan catatan koreksi di bawahnya."]} />
        </>
      )}>
        {open.length > 0 ? <CorrectionForm ctx={d.ctx} receipt={s.receipt_id} payments={open} methods={s.methods} />
          : waiting.length > 0 ? null
          : other ? <BlockedState reason={`Pembayaran ini diterima ${other.cashier ?? "kasir lain"}`} unblock="Hanya kasir yang menerimanya yang mengajukan koreksi" />
          : <BlockedState reason="Metode tidak bisa dikoreksi" unblock={CORRECTION_BLOCKED[stopped?.blocked ?? ""] ?? "Muat ulang halaman"} />}
        {history.length > 0 && (
          <FormSection title="Koreksi yang diajukan" stacked>
            <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0 text-sm">
              {history.map((c) => (
                <li key={c.id} className="grid min-w-0 gap-1.5 py-3 first:pt-0 last:pb-0">
                  <span className={pair}><span className="font-medium">{`${tenderName(c.from)} menjadi ${tenderName(c.to)}`}</span><span className="tabular-nums">{rp(c.amount)}</span></span>
                  <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"><StatusBadge tone={CORRECTION_STATE[c.state].tone}>{CORRECTION_STATE[c.state].label}</StatusBadge>
                    <span className={muted}>{[`Diajukan ${when(c.requested_at, tz)}`, c.decided_by && c.state !== "cancelled" && `diputuskan ${c.decided_by}`].filter(Boolean).join(" · ")}</span></span>
                  {c.reason && <span className={muted}>{`Alasan: ${c.reason}`}</span>}
                  {c.decision_reason && <span className={muted}>{`Catatan keputusan: ${c.decision_reason}`}</span>}
                  {c.state === "pending" && c.mine && <WithdrawCorrection ctx={d.ctx} approval={c.approval_id} />}
                </li>
              ))}
            </ul>
          </FormSection>
        )}
      </FormColumns>
    </>
  );
}

export default function CorrectionPage({ params }: { params: Promise<{ receiptId: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
