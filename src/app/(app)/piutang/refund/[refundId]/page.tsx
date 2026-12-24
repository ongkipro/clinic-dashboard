// Refund detail (UX-14; P02, P05): what it is, who caused it, its deadline, the approval link; when approved, how the money leaves; and Tarik Refund.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FormSection } from "../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { LoadingList } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { refundDeadline } from "../../../../../modules/cashier/refunds/deadline";
import { loadRefund } from "../../data";
import { date, link, Main, muted, NotOkState, REFUND_STATE, rp } from "../../frame";
import { PayRefundForm, WithdrawForm } from "../../refund-forms";
import { causeLabel, DEADLINE, KIND, PAY, plainDay } from "../../refund-model";

export const metadata: Metadata = { title: "Refund — Clinic Dashboard" };
const FAILED: Record<string, string> = {
  rejected: "Pengajuannya ditolak.", cancelled: "Pengajuannya ditarik.", withdrawn: "Refund ditarik sebelum dibayar.", absorbed_by_fee: "Refund ini habis untuk biaya konsultasi.",
};

async function Body({ params }: { params: Promise<{ refundId: string }> }) {
  const { refundId } = await params;
  const d = await loadRefund(refundId);
  if (d.kind !== "ok") return <NotOkState d={d} title="Refund" />;
  const { f } = d;
  const name = f.patient?.name ?? "Pasien";
  const payout = f.kind === "balance";
  const writer = d.role !== "auditor";
  const open = f.state === "requested" || f.state === "approved";
  const t = open ? refundDeadline(f.requested_at, new Date(), f.timezone) : null;
  const mark = t && DEADLINE[t.state];
  const cause = causeLabel(f.cause);
  const fact = (label: string, value: string | null | undefined): [string, string][] => (value ? [[label, value]] : []);
  return (
    <>
      <PageTitle
        title={`${payout ? "Pencairan saldo" : "Refund"} ${rp(f.amount)}`}
        avatar={name}
        subtitle={[name, f.patient?.mrn, f.item, f.invoice].filter(Boolean).join(" · ")}
        back={{ label: "Refund", href: "/piutang?lihat=refund" }}
        status={{ tone: REFUND_STATE[f.state][1], label: REFUND_STATE[f.state][0] }}
        facts={[
          ["Dikembalikan ke", f.destination === "balance" ? "Saldo pasien" : "Uang ke pasien"],
          ...fact("Jenis", f.kind && !payout ? KIND[f.kind] : null), ...fact("Penyebab", cause), ["Diajukan", date(f.requested_at)],
          ...fact("Dibayar", f.paid_at && `${date(f.paid_at)}${f.paid_method ? `, ${(PAY as Record<string, string>)[f.paid_method] ?? "Lainnya"}` : ""}`),
          ...fact("Barang kembali", f.returned_quantity ? `${f.returned_quantity}, ${f.goods_left === false ? "belum keluar dari klinik" : "disimpan terpisah"}` : null),
          ...fact("Alasan", f.reason),
        ]}
      />
      {t && (
        <FormSection title="Tenggat" stacked>
          <dl className="m-0 grid min-w-0 gap-2 text-sm">
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4"><dt className="text-muted-foreground">Diputuskan paling lambat</dt><dd className="m-0">{plainDay(t.decideBy)}</dd></div>
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4"><dt className="text-muted-foreground">Dibayar paling lambat</dt><dd className="m-0 inline-flex flex-wrap items-center gap-2 font-medium">{plainDay(t.payBy)}{mark && <StatusBadge tone={mark.tone}>{mark.label}</StatusBadge>}</dd></div>
          </dl>
        </FormSection>
      )}
      {f.state === "requested" && f.approval_id && (
        <FormSection title="Persetujuan" description={payout ? "Pencairan saldo disetujui orang lain sebelum dibayar." : "Refund ini perlu persetujuan orang lain."} stacked>
          <Link href={`/persetujuan/${f.approval_id}`} className={`${buttonVariants({ variant: "outline" })} justify-self-start no-underline`}>Buka Persetujuan</Link>
        </FormSection>
      )}
      {f.account && (
        <FormSection title="Rekening tujuan" stacked>
          <p className="m-0 text-sm font-medium tabular-nums [overflow-wrap:anywhere]">{[f.account.bank, f.account.number ?? `berakhir ${f.account.last4}`, f.account.holder].filter(Boolean).join(" · ")}</p>
          <p className={muted}>{!open ? "Nama pemilik dan nomor lengkapnya sudah dihapus dari catatan." : f.account.number ? "Nama dan nomor lengkap dihapus setelah refund dibayar." : "Nomor lengkap hanya terlihat oleh Owner, Manajer dan Keuangan."}</p>
        </FormSection>
      )}
      {f.state === "approved" && writer && <PayRefundForm ctx={d.ctx} refund={f.id} money={f.money} cash={f.cash} />}
      {f.state === "approved" && writer && <WithdrawForm ctx={d.ctx} refund={f.id} amount={f.amount} />}
      {f.state === "failed" && (
        <FormSection title={payout ? "Pencairan tidak jadi" : "Refund tidak jadi"} description={FAILED[f.failure_code ?? ""] ?? "Refund ini tidak dibayar."} stacked>
          {writer && !payout && <p className={muted}>Masih perlu? <Link href={f.invoice_id ? `/piutang/refund/baru?tagihan=${f.invoice_id}` : "/piutang/refund/baru"} className={link}>Ajukan Refund lagi</Link></p>}
          {writer && payout && f.patient && <p className={muted}>Saldo pasien tidak berubah. <Link href={`/kasir/paket-saldo/${f.patient.id}`} className={link}>Buka saldo</Link></p>}
        </FormSection>
      )}
    </>
  );
}

export default function RefundPage({ params }: { params: Promise<{ refundId: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={3} />}><Body params={params} /></Suspense></Main>;
}
