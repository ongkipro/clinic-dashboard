// The outside reports of an incident on its page (0227): party, date, number and what is still open.
import { StatusBadge } from "../../../../components/ui/status-badge";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ItemCell } from "../../../../components/templates/person";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { IncidentDetail, ReportLine } from "../../../../modules/safety/safety";
import { CHANNEL, day } from "./labels";
import { AddReportForm, LineForms } from "./report-forms";

const State = ({ l, today }: { l: ReportLine; today: string }) => l.withdrawn_at ? <StatusBadge tone="neutral">Dibatalkan</StatusBadge>
  : l.reference ? <StatusBadge tone="success">Terkirim</StatusBadge>
  : l.sent_on ? <StatusBadge tone="warning">Nomor belum ada</StatusBadge>
  : l.due_on && l.due_on.slice(0, 10) < today ? <StatusBadge tone="danger">Lewat batas waktu</StatusBadge>
  : <StatusBadge tone="warning">Belum dikirim</StatusBadge>;
const facts = (l: ReportLine) => [l.batch_no && `Batch ${l.batch_no}`, l.due_on && `Batas ${day(l.due_on)}`, l.sent_on && `Dikirim ${day(l.sent_on)}`, l.reference && `Nomor ${l.reference}`, l.withdraw_reason].filter(Boolean).join(" · ");

export function ReportsSection({ incident: i, ctx }: { incident: IncidentDetail; ctx: RenderedContext }) {
  const p = { ctx, incident: i.id };
  const lines = i.reports ?? [];
  const forms = (l: ReportLine) => i.can_add_report && <LineForms {...p} line={l} today={i.today} />;
  return (
    <div className="grid min-w-0 gap-4">
      {lines.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Belum ada laporan ke pihak luar.</p> : (
        <TableOrRows label="Laporan ke luar" rows={lines} rowKey={(l) => l.id} columns={[
          { id: "pihak", label: "Pihak", cell: (l) => <ItemCell name={l.recipient} code={CHANNEL[l.channel].label} /> },
          { id: "catatan", label: "Catatan", cell: (l) => facts(l) || "Belum ada tanggal" },
          { id: "status", label: "Status", cell: (l) => <State l={l} today={i.today} /> },
          ...(i.can_add_report ? [{ id: "aksi", label: "Tindakan", cell: forms }] : []),
        ]} row={(l) => <WorkRow key={l.id} name={l.recipient} badge={<State l={l} today={i.today} />} detail={[CHANNEL[l.channel].label, facts(l)].filter(Boolean).join(" · ")} next={forms(l)} />} />
      )}
      {i.can_add_report && <AddReportForm {...p} />}
    </div>
  );
}
