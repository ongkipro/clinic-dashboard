// Paket & Saldo ▸ Cairkan Saldo (P02, rulebook 32): the patient's balance leaves as money after another person approved it. Rules: balance_payout_request (0249).
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { activeZone } from "../../../../active-zone";
import { FormColumns, FormSection } from "../../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../../components/templates/templates";
import { EmptyState, LoadingList } from "../../../../../../components/ui/states";
import { StatusBadge } from "../../../../../../components/ui/status-badge";
import { ASKERS, loadPayout } from "../../../../piutang/data";
import { REFUND_STATE } from "../../../../piutang/frame";
import { PayoutForm } from "../../../../piutang/refund-forms";
import { link, Main, muted, NotOkState, pair } from "../../../frame";
import { day, rp } from "../../../labels";

export const metadata: Metadata = { title: "Cairkan Saldo" };

async function Body({ params }: { params: Promise<{ patientId: string }> }) {
  const { patientId } = await params;
  const d = await loadPayout(patientId);
  const tz = await activeZone();
  if (d.kind !== "ok") return <NotOkState d={d} title="Cairkan Saldo" page="/kasir/paket-saldo" roles={ASKERS} missing="Pasien tidak ditemukan di cabang ini." />;
  if (d.role === "auditor") return <NotOkState d={{ kind: "forbidden", role: d.role }} title="Cairkan Saldo" page="/kasir/paket-saldo" roles={ASKERS} />;
  const { o } = d;
  const stop = d.role === "owner" ? "Owner yang menyetujui pencairan. Minta kasir, manajer, atau Keuangan mengajukannya."
    : o.room <= 0 ? (o.waiting > 0 ? "Seluruh saldo sudah diajukan untuk dicairkan." : "Pasien ini tidak punya saldo.")
    : d.role === "finance" && !d.ctx.b ? "Pilih cabang dulu untuk mengajukan pencairan." : null;
  return (
    <>
      <PageTitle title="Cairkan Saldo" subtitle={[o.patient.name ?? "Pasien", o.patient.mrn].join(" · ")} back={{ label: "Paket & Saldo", href: `/kasir/paket-saldo/${patientId}` }} />
      <FormColumns side={(
        <FormSection title="Saldo pasien" stacked>
          <dl className="m-0 grid min-w-0 gap-2 text-sm tabular-nums">
            <div className={pair}><dt className="text-muted-foreground">Saldo</dt><dd className="m-0 text-lg font-bold">{rp(o.balance)}</dd></div>
            {o.waiting > 0 && <div className={pair}><dt className="text-muted-foreground">Sedang diajukan</dt><dd className="m-0">{rp(o.waiting)}</dd></div>}
            <div className={pair}><dt className="text-muted-foreground">Berasal dari uang tunai</dt><dd className="m-0">{rp(o.cash)}</dd></div>
            {(o.paylater ?? 0) > 0 && <div className={pair}><dt className="text-muted-foreground">{o.provider_method === "voucher" ? "Berasal dari voucher platform" : "Berasal dari paylater"}</dt><dd className="m-0">{rp(o.paylater!)}</dd></div>}
          </dl>
          <p className={muted}>Saldo tidak kedaluwarsa, jadi pasien boleh menyimpannya.</p>
          {d.member && <p className="m-0 rounded-[var(--radius-field)] bg-warning-soft px-3 py-2 text-sm text-warning [overflow-wrap:anywhere]">{`Pasien ini member ${d.member.name} sampai ${day(d.member.ends_on)}. Begitu Saldo dicairkan, keanggotaannya berhenti.`}</p>}
          {o.requests.length > 0 && (
            <ul aria-label="Pencairan yang belum selesai" className="m-0 grid min-w-0 list-none divide-y divide-border border-t border-border p-0 text-sm">
              {o.requests.map((r) => (
                <li key={r.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2.5 last:pb-0">
                  <Link href={`/piutang/refund/${r.id}`} className={link}>{`${rp(r.amount)}, ${day(r.requested_at, tz)}`}</Link>
                  <StatusBadge tone={REFUND_STATE[r.state][1]}>{REFUND_STATE[r.state][0]}</StatusBadge>
                </li>
              ))}
            </ul>
          )}
        </FormSection>
      )}>
        {stop ? <EmptyState message={stop} /> : <PayoutForm ctx={d.ctx} patient={patientId} branch={d.ctx.b || null} room={o.room} cash={Math.max(0, Math.min(o.cash, o.room))} paylater={o.paylater ?? 0} provider={o.provider_method} waiting={o.waiting > 0} approver={d.approver} />}
      </FormColumns>
    </>
  );
}

export default function PayoutPage({ params }: { params: Promise<{ patientId: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
