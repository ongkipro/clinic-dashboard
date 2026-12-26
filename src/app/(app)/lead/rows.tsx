// One lead in a list (UX-18): the list of /lead and the answer of its search draw the same rows.
import { type DataColumn, UntilTier } from "../../../components/templates/data-table";
import { PersonCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { LeadRow as Lead } from "../../../modules/crm/leads/leads";
import { momentAt } from "../branch-time";
import { waited } from "../pesan/labels";
import { answered, CONTACT_RESULT, dayText, SOURCE, STAGE } from "./labels";

const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
type LeadRow = Lead & { tz: string }; // the zone of its branch
const nameOf = (x: LeadRow) => x.patient_name ?? x.contact_name ?? `Lead ${SOURCE[x.source] ?? x.source} · ${momentAt(x.created_at, x.tz)}`;
const isHidden = (x: LeadRow) => x.consent_masked && !x.patient_name && !x.contact_name;
const response = (x: LeadRow) => answered(x);
const stageBadge = (x: LeadRow) => { const [label, tone] = STAGE[x.stage] ?? STAGE.new; return <StatusBadge tone={tone}>{label}</StatusBadge>; };
const lateText = (x: LeadRow) => `Belum dibalas ${waited(x.created_at, new Date().toISOString())}`;
const lateBadge = (x: LeadRow) => x.sla_overdue && <StatusBadge tone="danger">{lateText(x)}</StatusBadge>;
// Hubungi Lagi (0366): the day written in Catat Kontak, and what came of the last contact.
const again = (x: LeadRow) => (x.contact_next_on ? `Hubungi lagi ${dayText(x.contact_next_on)}` : null);
const lastContact = (x: LeadRow) => (x.last_contact ? `Kontak terakhir: ${CONTACT_RESULT[x.last_contact.result] ?? x.last_contact.result}` : null);
// beside an open lead a row is a name, one badge (what is late or due, else the stage) and one line
const urgent = (x: LeadRow) => x.sla_overdue || x.contact_due === "late" || x.contact_due === "today";
const age = (x: LeadRow) => (x.sla_overdue ? null : `masuk ${waited(x.created_at, new Date().toISOString())} lalu`);
const dueBadge = (x: LeadRow) => (x.contact_due === "late" ? <StatusBadge tone="danger">Terlambat dihubungi</StatusBadge> : x.contact_due === "today" ? <StatusBadge tone="warning">Hubungi hari ini</StatusBadge> : null);
// The treatment the person asks for (0577), a name of the price list.
const wanted = (x: LeadRow) => (x.wanted_name ? `Minta ${x.wanted_name}` : null);
const handled = (x: LeadRow) => x.assignee_name ?? "Belum ditugaskan";
// A tablet only: beside an open lead, from t4, the list is rows.
const COLUMNS: [DataColumn<LeadRow>, ...DataColumn<LeadRow>[]] = [
  { id: "lead", label: "Lead", cell: (x) => (
    <PersonCell name={nameOf(x)} href={`/lead/${x.id}`} detail={<>
      {isHidden(x) && <span className="block">Kontak tersembunyi</span>}
      {x.wanted_name && <span className="block">{wanted(x)}</span>}
      {again(x) && <span className={`block ${x.contact_due === "late" ? "font-medium text-destructive" : ""}`}>{again(x)}</span>}
      <UntilTier at="t3">{SOURCE[x.source] ?? x.source}</UntilTier><UntilTier at="t4">{x.branch_name ?? "Belum diarahkan"}</UntilTier>
    </>} />
  ) },
  { id: "tahap", label: "Tahap", cell: (x) => <span className="grid min-w-0 justify-items-start gap-1">{stageBadge(x)}{/* words, not a badge: a badge in a cell keeps one line and would run over the next column at 200% text */}
    <UntilTier at="t3">{x.sla_overdue && <span className="font-medium text-destructive">{lateText(x)}</span>}</UntilTier></span> },
  { id: "sumber", label: "Sumber", at: "t3", cell: (x) => <>{SOURCE[x.source] ?? x.source}{x.campaign_name && <span className={`block ${muted}`}>{x.campaign_name}</span>}</> },
  { id: "cabang", label: "Cabang", at: "t4", cell: (x) => x.branch_name ?? "Belum diarahkan" },
  { id: "penanganan", label: "Ditangani", cell: handled },
  { id: "dibuat", label: "Dibuat", at: "t3", cell: (x) => <>{momentAt(x.created_at, x.tz)}{lateBadge(x) ? <span className="mt-1 block">{lateBadge(x)}</span> : response(x) && <span className={`block ${muted}`}>{response(x)}</span>}</> },
];

export function LeadRows({ label, rows, zoneOf }: { label: string; rows: Lead[]; list?: { label: string; count?: number }; zoneOf: (branchId: string | null) => string }) {
  return (
    <TableOrRows label={label} rows={rows.map((x) => ({ ...x, tz: zoneOf(x.branch_id) }))} rowKey={(x) => x.id} columns={COLUMNS} row={(x) => (
      <WorkRow key={x.id} person name={nameOf(x)} href={`/lead/${x.id}`} badge={<><span className={urgent(x) ? "contents beside:hidden" : "contents"}>{stageBadge(x)}</span>{lateBadge(x)}{dueBadge(x)}</>}
        detail={<><span className="hidden beside:block">{[SOURCE[x.source] ?? x.source, x.contact_due ? again(x) : age(x)].filter(Boolean).join(" · ")}</span><span className="beside:hidden">{[wanted(x), SOURCE[x.source] ?? x.source, x.campaign_name, x.branch_name ?? "Belum diarahkan ke cabang", x.assignee_name ? `Ditangani ${x.assignee_name}` : "Belum ditugaskan",
          // an unnamed lead already carries its time in the title
          x.patient_name || x.contact_name ? `Dibuat ${momentAt(x.created_at, x.tz)}` : null, response(x), again(x), lastContact(x), isHidden(x) ? "Kontak tersembunyi" : null].filter(Boolean).join(" · ")}</span></>} />
    )} />
  );
}
