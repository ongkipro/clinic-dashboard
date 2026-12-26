// Ajukan Refund (UX-14): pick a paid patient invoice (or open one by link), then a line, amount, Tujuan and reason.
import type { Metadata } from "next";
import { Suspense } from "react";
import { activeZone } from "../../../active-zone";
import { FormColumns, FormSection } from "../../../../../components/templates/form-page";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { EmptyState, LoadingList } from "../../../../../components/ui/states";
import { ASKERS, loadRefundOptions } from "../../data";
import { RefundForm } from "../../refund-forms";
import { date, Main, NotOkState, Person, rp } from "../../frame";
import { RefundPicks } from "./picks";
import { paidWith } from "../../refund-model";
import { PackageLine } from "../../../kasir/frame";

export const metadata: Metadata = { title: "Ajukan Refund" };
const BLOCKED: Record<string, string> = {
  line_on_receivable: "Sudah menjadi piutang", line_unpaid: "Masih ada sisa tagihan. Batalkan item di tagihannya",
  nothing_to_refund: "Sudah direfund seluruhnya", invoice_not_issued: "Tagihan tidak aktif", invoice_without_patient: "Tanpa nama pasien", consultation_line: "Biaya konsultasi tidak direfund",
};

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const d = await loadRefundOptions(typeof sp.tagihan === "string" ? sp.tagihan : undefined);
  const tz = await activeZone();
  if (d.kind !== "ok") return <NotOkState d={d} title="Ajukan Refund" roles={ASKERS} />;
  if (d.role === "auditor") return <NotOkState d={{ kind: "forbidden", role: d.role }} title="Ajukan Refund" roles={ASKERS} />;
  if (!d.opts) {
    return (
      <ListPage as="section" title="Ajukan Refund" subtitle="Pilih tagihan pasien yang sudah dibayar." back={{ label: "Refund", href: "/piutang?lihat=refund" }} state={{ kind: "rows" }}>
        <RefundPicks tz={tz} ctx={d.ctx} newest={d.picks} />
      </ListPage>
    );
  }
  const o = d.opts;
  // from a bill with an item the pharmacist stopped: that line stands first, and the form opens on the first line it can refund
  const lines = [...o.lines].sort((a, b) => Number(b.id === sp.baris) - Number(a.id === sp.baris));
  return (
    <>
      <PageTitle title={`Ajukan Refund ${o.number ?? ""}`} subtitle="Kembalikan uang pasien untuk satu item tagihan." back={{ label: "Pilih tagihan lain", href: "/piutang/refund/baru" }} />
      <FormColumns side={(
        <FormSection title="Item di tagihan" stacked>
          <Person p={o.patient} />
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border border-t border-border p-0 text-sm">
            {o.lines.map((l) => (
              <li key={l.id} className="grid min-w-0 gap-0.5 py-2.5 last:pb-0">
                <span className="font-medium [overflow-wrap:anywhere]">{l.name}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{l.blocked === "package_line" ? <PackageLine patient={o.patient?.id} role={d.role} /> : l.blocked ? BLOCKED[l.blocked] ?? "Tidak dapat direfund" : `Dapat direfund ${rp(l.room)}`}</span>
                {!l.blocked && <span className="text-xs tabular-nums text-muted-foreground">{paidWith(l.methods)}</span>}
              </li>
            ))}
          </ul>
        </FormSection>
      )}>
        {o.lines.some((l) => !l.blocked) ? <RefundForm tz={tz} ctx={d.ctx} invoice={o.invoice_id} lines={lines} complaints={o.complaints.map((c) => ({ id: c.id, label: `Keluhan ${date(c.at, tz)}` }))} cashApprover={d.cashApprover} owner={d.role === "owner"} now={new Date().toISOString()} />
          : <EmptyState message="Tidak ada item yang dapat direfund. Alasannya ada di setiap item." />}
      </FormColumns>
    </>
  );
}

export default function NewRefundPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={3} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
