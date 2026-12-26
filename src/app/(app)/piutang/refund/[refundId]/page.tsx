// Refund detail (UX-14; P02, P05): what it is, who caused it, its deadline, the approval link; when approved, how the money leaves; and Tarik Refund.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { activeZone } from "../../../active-zone";
import { FormColumns, FormSection } from "../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { LoadingList } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import type { Role } from "../../../../../auth/policy";
import { INBOX_READERS } from "../../../../../modules/approvals/inbox";
import { refundDeadline } from "../../../../../modules/cashier/refunds/deadline";
import { loadRefund } from "../../data";
import { Steps, type Step } from "../../../kasir/steps";
import { PrintReceipt } from "../../../kasir/struk/[receiptId]/print";
import { Slip } from "../../../kasir/struk/slip";
import { date, link, Main, muted, NotOkState, refundState, rp, when } from "../../frame";
import { PayRefundForm, WithdrawForm } from "../../refund-forms";
import { hasProof, refundProofLines } from "../../refund-proof";
import { bothParts, causeLabel, DEADLINE, GIVEN, IN_DOUBT, KIND, PAY, plainDay, providerWords, UNUSED } from "../../refund-model";

export const metadata: Metadata = { title: "Refund" };
const FAILED: Record<string, string> = {
  rejected: "Pengajuannya ditolak.", cancelled: "Pengajuannya ditarik.", withdrawn: "Refund ditarik sebelum dibayar.", absorbed_by_fee: "Refund ini habis untuk biaya konsultasi.",
};

type Props = { params: Promise<{ refundId: string }>; searchParams: Promise<{ lebar?: string | string[] }> };
async function Body({ params, searchParams }: Props) {
  const { refundId } = await params;
  const { lebar } = await searchParams;
  const width = lebar === "58" || lebar === "80" ? lebar : undefined;
  const d = await loadRefund(refundId);
  const tz = await activeZone();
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
  // AU-money-13: Batalkan Item moved this part on to the other items of the bill; it never left the clinic
  const covered = Math.min(f.covered, f.amount);
  const moved = covered > 0 && covered === f.amount;
  const decided = f.decision && f.decision.state !== "cancelled" ? f.decision : null;
  const paidHow = f.paid_method ? (PAY as Record<string, string>)[f.paid_method] ?? "Lainnya" : null;
  const steps: Step[] = [
    { label: "Diajukan", note: when(f.requested_at, tz), by: f.requested_by, reason: f.reason, done: true },
    ...(decided?.state === "approved" ? [{ label: "Disetujui", note: when(decided.at, tz), by: decided.by, reason: decided.reason, done: true }] : []),
    ...(f.state === "failed" ? [
      f.withdrawn_at ? { label: "Ditarik sebelum dibayar", note: when(f.withdrawn_at, tz), by: f.withdrawn_by, done: true }
        : f.failure_code === "rejected" && decided ? { label: "Ditolak", note: when(decided.at, tz), by: decided.by, reason: decided.reason, done: true }
        : { label: payout ? "Pencairan tidak jadi" : "Refund tidak jadi", note: FAILED[f.failure_code ?? ""], by: f.decision?.state === "cancelled" ? f.decision.by : null, done: true },
    ] : [
      ...(f.state === "requested" ? [{ label: "Disetujui", note: t ? `Diputuskan paling lambat ${plainDay(t.decideBy)}` : undefined, done: false }] : []),
      { label: moved ? "Dipindah ke item lain" : f.destination === "balance" ? "Masuk saldo pasien" : "Dibayar", by: f.paid_by, done: f.state === "paid",
        note: f.paid_at ? [when(f.paid_at, tz), paidHow, f.paid_reference].filter(Boolean).join(" · ")
          : t ? <>{`Dibayar paling lambat ${plainDay(t.payBy)}`}{mark && <StatusBadge tone={mark.tone}>{mark.label}</StatusBadge>}</> : undefined },
    ]),
  ];
  const journey = <FormSection title={payout ? "Perjalanan pencairan" : moved ? "Perjalanan uangnya" : "Perjalanan refund"} stacked><Steps items={steps} /></FormSection>;
  const account = f.account && (
    <FormSection title="Rekening tujuan" stacked>
      <p className="m-0 text-sm font-medium tabular-nums [overflow-wrap:anywhere]">{[f.account.bank, f.account.number ?? `berakhir ${f.account.last4}`, f.account.holder].filter(Boolean).join(" · ")}</p>
      <p className={muted}>{!open ? "Nama pemilik dan nomor lengkapnya sudah dihapus dari catatan." : f.account.number ? "Nama dan nomor lengkap dihapus setelah refund dibayar." : "Nomor lengkap hanya terlihat oleh Owner, Manajer dan Keuangan."}</p>
    </FormSection>
  );
  const proof = writer && hasProof(f);
  // what still has to be done stands first; a refund that is finished shows how it went
  const todo = (f.state === "requested" && f.approval_id) || (f.state === "approved" && writer) || f.state === "failed";
  const parts = bothParts(f.amount, f.unused);
  const related = (
    <FormSection title="Data terkait" stacked>
      <div className="flex min-w-0 flex-wrap gap-2">
        {f.invoice_id && <Link href={`/kasir/${f.invoice_id}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Lihat Tagihan</Link>}
        {f.patient && <Link href={`/kasir/paket-saldo/${f.patient.id}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Buka Paket &amp; Saldo</Link>}
      </div>
    </FormSection>
  );
  return (
    <>
      <PageTitle
        title={`${payout ? "Pencairan saldo" : moved ? "Dipindah ke item lain" : "Refund"} ${rp(f.amount)}`}
        avatar={name}
        subtitle={[name, f.patient?.mrn, f.item, f.invoice].filter(Boolean).join(" · ")}
        back={{ label: "Refund", href: "/piutang?lihat=refund" }}
        status={refundState(f)}
        actionSlot={proof && <PrintReceipt label="Cetak Bukti Pengembalian" second />}
        facts={[
          ["Dikembalikan ke", moved ? "Item lain di tagihan yang sama" : f.destination === "balance" ? "Saldo pasien" : f.by_paylater ? providerWords(f.provider_method).replace(/^./, (c) => c.toUpperCase()) : "Uang ke pasien"],
          ...fact("Dipindah ke item lain", covered > 0 && !moved ? rp(covered) : null),
          ...fact(UNUSED, parts && rp(parts.unused)), ...fact(GIVEN, parts && rp(parts.given)),
          ...fact("Jenis", f.kind && !payout ? KIND[f.kind] : null), ...fact("Penyebab", cause), ["Diajukan", date(f.requested_at, tz)],
          ...fact(f.destination === "cash" ? "Dibayar" : "Selesai", f.paid_at && [date(f.paid_at, tz), paidHow].filter(Boolean).join(", ")),
          ...fact("Barang kembali", f.returned_quantity ? `${f.returned_quantity}, ${f.goods_left === false ? "belum keluar dari klinik" : "disimpan terpisah"}` : null),
          ...fact("Alasan", f.reason),
        ]}
      />
      {/* AU-money-11: only on paper. A direct child of <main>: the print rules count on it. */}
      {proof && <Slip paperOnly width={width} label="Bukti pengembalian" lines={refundProofLines(f, { clinic: d.clinic, branch: d.branch, when: (x) => when(x, tz), rp })} />}
      <FormColumns side={todo ? <>{journey}{account}</> : <>{account}{related}</>}>
        {f.state === "requested" && f.approval_id && (
          <FormSection title="Persetujuan" description={payout ? "Pencairan saldo disetujui orang lain sebelum dibayar." : f.in_doubt ? IN_DOUBT : "Refund ini perlu persetujuan orang lain."} stacked>
            {INBOX_READERS.includes(d.role as Role) ? <Link href={`/persetujuan/${f.approval_id}`} className={`${buttonVariants({ variant: "outline" })} justify-self-start no-underline`}>Buka Persetujuan</Link> : null}
          </FormSection>
        )}
        {f.state === "approved" && writer && <PayRefundForm held={d.held} ctx={d.ctx} refund={f.id} money={f.money} cash={f.cash} provider={f.by_paylater ? f.provider_method ?? "paylater" : null} />}
        {d.mine && writer && f.approval_id && <WithdrawForm ctx={d.ctx} refund={f.id} approval={f.approval_id} amount={f.amount} />}
        {f.state === "approved" && writer && <WithdrawForm ctx={d.ctx} refund={f.id} amount={f.amount} />}
        {f.state === "failed" && (
          <FormSection title={payout ? "Pencairan tidak jadi" : "Refund tidak jadi"} description={FAILED[f.failure_code ?? ""] ?? "Refund ini tidak dibayar."} stacked>
            {writer && !payout && <p className={muted}>Masih perlu? <Link href={f.invoice_id ? `/piutang/refund/baru?tagihan=${f.invoice_id}` : "/piutang/refund/baru"} className={link}>Ajukan Refund lagi</Link></p>}
            {writer && payout && f.patient && <p className={muted}>Saldo pasien tidak berubah. <Link href={`/kasir/paket-saldo/${f.patient.id}`} className={link}>Buka saldo</Link></p>}
          </FormSection>
        )}
        {!todo && journey}
      </FormColumns>
    </>
  );
}

export default function RefundPage({ params, searchParams }: Props) {
  return <Main><Suspense fallback={<LoadingList rows={3} record />}><Body params={params} searchParams={searchParams} /></Suspense></Main>;
}
