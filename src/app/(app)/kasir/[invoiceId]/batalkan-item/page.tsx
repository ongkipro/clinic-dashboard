// Kasir ▸ Tagihan ▸ Batalkan Item (P05, rulebook 30): an item not given yet leaves an issued, part-paid bill. The rules are in invoice_line_take_off (0249).
import type { Metadata } from "next";
import { Suspense } from "react";
import { FormColumns, FormSection } from "../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { ASKERS, loadTakeOff } from "../../../piutang/data";
import { Person } from "../../../piutang/frame";
import { TakeOffForm } from "../../../piutang/refund-forms";
import { paidWith } from "../../../piutang/refund-model";
import { Main, muted, NotOkState, PackageLine } from "../../frame";
import { rp } from "../../labels";

export const metadata: Metadata = { title: "Batalkan Item" };
const BLOCKED: Record<string, string> = {
  invoice_not_issued: "Tagihan ini sudah tidak berlaku", invoice_without_patient: "Penjualan tanpa nama pasien", consultation_line: "Biaya konsultasi tidak dibatalkan di sini",
  line_on_receivable: "Sudah menjadi piutang", discount_pending: "Diskon masih menunggu persetujuan",
  void_pending: "Pembatalan tagihan sedang diajukan", charge_pending: "Ada pembayaran online yang belum selesai", refund_pending: "Refund item ini belum selesai",
  line_paid: "Sudah lunas. Gunakan Ajukan Refund", delivered: "Sudah diberikan ke pasien", treatment_running: "Tindakan sedang berjalan",
};

async function Body({ params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await params;
  const d = await loadTakeOff(invoiceId);
  if (d.kind !== "ok") return <NotOkState d={d} title="Batalkan Item" roles={ASKERS} />;
  if (d.role === "auditor") return <NotOkState d={{ kind: "forbidden", role: d.role }} title="Batalkan Item" roles={ASKERS} />;
  const o = d.opts;
  return (
    <>
      <PageTitle title="Batalkan Item" subtitle={`Keluarkan item yang belum diberikan dari tagihan ${o.number ?? ""}.`} back={{ label: "Tagihan", href: `/kasir/${invoiceId}` }} />
      <FormColumns side={(
        <FormSection title="Item di tagihan" stacked>
          <Person p={o.patient} />
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border border-t border-border p-0 text-sm">
            {o.lines.map((l) => (
              <li key={l.id} className="grid min-w-0 gap-0.5 py-2.5 last:pb-0">
                <span className="font-medium [overflow-wrap:anywhere]">{l.name}</span>
                <span className={`${muted} tabular-nums`}>{`${rp(l.line_total)}${l.paid - l.moved > 0 ? ` · dibayar ${rp(l.paid - l.moved)}` : ""}${Object.keys(l.methods).length ? ` (${paidWith(l.methods)})` : ""}`}</span>
                {l.take_off && <span className={muted}>{l.take_off === "package_line" ? <PackageLine patient={o.patient?.id} role={d.role} /> : BLOCKED[l.take_off] ?? "Tidak dapat dibatalkan"}</span>}
              </li>
            ))}
          </ul>
        </FormSection>
      )}>
        <TakeOffForm ctx={d.ctx} invoice={invoiceId} lines={o.lines} outstanding={d.outstanding} approver={d.approver} owner={d.role === "owner"} />
      </FormColumns>
    </>
  );
}

export default function TakeOffPage({ params }: { params: Promise<{ invoiceId: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
