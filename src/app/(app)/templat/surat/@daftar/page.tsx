// The list of Surat (19:92, PR-74; T-058), beside the open letter from t4 (../layout.tsx): the letters at the active branch of the last 30 days: the doctor's own, every
// letter for the facility head and records officer. ?dari and ?sampai choose another period, ?pasien one patient with every letter of any doctor (AU-clinical-10).
// The name is searched in a POST body and never stands in the address (PR-76). "Buat Surat" for doctors.
import { Plus } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PatientPick } from "../../../../../components/patients/patient-pick";
import type { DataColumn } from "../../../../../components/templates/data-table";
import { type AppliedFilter, FILTER_FORM, FilterFields } from "../../../../../components/templates/list-toolbar";
import { PersonCell } from "../../../../../components/templates/person";
import { TableOrRows } from "../../../../../components/templates/rows";
import { ListPage, Row } from "../../../../../components/templates/templates";
import { Disclosure } from "../../../../../components/ui/disclosure";
import { FormDateRangePicker } from "../../../../../components/ui/form-date-range";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { isCalendarDate } from "../../../../../modules/accounting/ledger/ledger";
import { longDay } from "../../../../../modules/clinical/plans/words";
import type { LetterRow } from "../../../../../modules/documents/documents";
import { NO_BRANCH } from "../../../ruang/labels";
import { loadLetters } from "../../data";
import { LETTER_TYPE_LABEL, when } from "../../labels";

// A short badge word: "Ditandatangani" alone overflowed the row at 390 px with 200 % text (the row keeps a fixed right gutter).
const status = (l: LetterRow) => <StatusBadge tone={l.state === "signed" ? "locked" : "draft"}>{l.state === "signed" ? "Ditandatangani" : "Draf"}</StatusBadge>;
const kind = (l: LetterRow) => `${LETTER_TYPE_LABEL[l.letter_type]}${(l.version ?? 1) > 1 ? ", sudah dikoreksi" : ""}`;
const columns = (tz: string, doctor: boolean): [DataColumn<LetterRow>, ...DataColumn<LetterRow>[]] => [
  { id: "pasien", label: "Pasien", cell: (l) => <PersonCell href={`/templat/surat/${l.id}`} name={l.patient_name} detail={l.patient_mrn} /> },
  { id: "jenis", label: "Jenis surat", cell: kind },
  ...(doctor ? [] : [{ id: "dokter", label: "Dokter", cell: (l: LetterRow) => <PersonCell name={l.author_name} staffId={l.author_id} role="Dokter" /> }]),
  { id: "waktu", label: "Dibuat atau ditandatangani", cell: (l) => when(l.signed_at ?? l.created_at, tz) },
  { id: "status", label: "Status", cell: status },
];

const LIST = "/templat/surat";
type SP = Record<string, string | string[] | undefined>;
const one = (sp: SP, k: string) => (typeof sp[k] === "string" && sp[k] ? (sp[k] as string) : null);
const dayOf = (sp: SP, k: string) => { const v = one(sp, k); return v && isCalendarDate(v) && v > "2000" && v < "2200" ? v : null; };

async function Body({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const d = await loadLetters({ patient: one(sp, "pasien"), from: dayOf(sp, "dari"), to: dayOf(sp, "sampai") });
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Surat" state={{ kind: "permission", object: "surat", page: "/templat/surat", role: d.role }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title="Surat" state={NO_BRANCH} />;
  const doctor = d.role === "doctor";
  const own = doctor && !d.patient; // the letters of one patient are those of every doctor here
  const period = d.to && (d.from ? `${longDay(d.from)} – ${longDay(d.to)}` : `sampai ${longDay(d.to)}`);
  const at = (p: Record<string, string | null | undefined>) => { const q = new URLSearchParams(Object.entries(p).filter((e): e is [string, string] => !!e[1])).toString(); return q ? `${LIST}?${q}` : LIST; };
  const applied: AppliedFilter[] = [
    ...(d.patient ? [{ label: `Pasien: ${d.patient.name}`, clearHref: at({ dari: d.from, sampai: d.to }) }] : []),
    ...(period ? [{ label: `Periode: ${period}`, clearHref: at({ pasien: d.patient?.id }) }] : []),
  ];
  const scope = period ? `periode ${period}` : d.patient ? "" : "dalam 30 hari terakhir";
  const subtitle = [d.patient ? `Surat ${d.patient.name} di cabang ini` : own ? "Surat yang Anda buat" : "Surat di cabang ini", scope].filter(Boolean).join(" ");
  return (
    <ListPage noun="surat" pane as="section" title="Surat" primaryAction={doctor ? { label: "Buat Surat", href: "/templat/surat/baru", icon: <Plus /> } : undefined}
      subtitle={`${subtitle}.${d.more ? " Yang tampil 200 surat terbaru; persempit periodenya untuk yang lain." : ""}`}
      toolbar={
        <div className="grid min-w-0 gap-2">
          <form method="get" action={LIST} aria-label="Filter surat" className={FILTER_FORM}>
            {d.patient && <input type="hidden" name="pasien" value={d.patient.id} />}
            <FilterFields applied={applied} resetHref={d.letters.length > 0 && applied.length > 0 ? LIST : undefined}>
              <div className="grid min-w-0 content-start gap-1.5">
                <label className="text-sm font-medium text-foreground" htmlFor="periode-surat">Periode</label>
                <FormDateRangePicker id="periode-surat" defaultFrom={d.from ?? ""} defaultTo={d.to ?? ""} max={d.today} maxDays={null} />
              </div>
            </FilterFields>
          </form>
          <Disclosure key={d.patient?.id ?? ""} summary={d.patient ? "Cari surat pasien lain" : "Cari surat satu pasien"}><div className="min-w-0 max-w-xl pt-1 pb-3"><PatientPick href={at({ dari: d.from, sampai: d.to })} /></div></Disclosure>
        </div>
      }
      // "Buat Surat" stays the one tinted action in the header; the empty state does not repeat it.
      state={d.letters.length > 0 ? { kind: "rows" } : applied.length > 0 ? { kind: "filtered-empty", message: "Tidak ada surat untuk pilihan ini di cabang ini.", clearHref: LIST }
        : { kind: "empty", message: doctor ? "Belum ada surat yang Anda buat dalam 30 hari terakhir. Untuk yang lebih lama, pilih periode atau pasiennya." : "Belum ada surat dalam 30 hari terakhir. Untuk yang lebih lama, pilih periode atau pasiennya." }}>
      <TableOrRows label="Surat" columns={columns(d.timezone, own)} rows={d.letters} rowKey={(l) => l.id} row={(l) => (
        <Row key={l.id} href={`/templat/surat/${l.id}`} title={l.patient_name} badge={status(l)}
          subtitle={[l.patient_mrn, kind(l), !own && l.author_name, when(l.signed_at ?? l.created_at, d.timezone)].filter(Boolean).join(" · ")} />
      )} />
    </ListPage>
  );
}

export default function DaftarSurat(p: { searchParams: Promise<SP> }) {
  return (
    <Suspense fallback={<ListPage pane as="section" title="Surat" state={{ kind: "loading" }} />}>
      <Body {...p} />
    </Suspense>
  );
}
