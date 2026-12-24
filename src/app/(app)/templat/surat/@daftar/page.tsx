// The list of Surat (19:92, PR-74; T-058), beside the open letter from t4 (../layout.tsx): the letters at the active branch — the doctor's own in the last 30 days, every
// letter for the facility head and records officer — with draft or signed state; "Buat Surat" for doctors.
import { Plus } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { DataColumn } from "../../../../../components/templates/data-table";
import { PersonCell } from "../../../../../components/templates/person";
import { TableOrRows } from "../../../../../components/templates/rows";
import { ListPage, Row } from "../../../../../components/templates/templates";
import { StatusBadge } from "../../../../../components/ui/status-badge";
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
  ...(doctor ? [] : [{ id: "dokter", label: "Dokter", cell: (l: LetterRow) => <PersonCell name={l.author_name} role="Dokter" /> }]),
  { id: "waktu", label: "Dibuat atau ditandatangani", cell: (l) => when(l.signed_at ?? l.created_at, tz) },
  { id: "status", label: "Status", cell: status },
];

async function Body() {
  const d = await loadLetters();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Surat" state={{ kind: "permission", object: "surat", page: "/templat/surat", role: d.role }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title="Surat" state={NO_BRANCH} />;
  const doctor = d.role === "doctor";
  return (
    <ListPage pane as="section" title="Surat" primaryAction={doctor ? { label: "Buat Surat", href: "/templat/surat/baru", icon: <Plus /> } : undefined}
      subtitle={doctor ? "Surat yang Anda buat dalam 30 hari terakhir." : "Surat di cabang ini dalam 30 hari terakhir."}
      // "Buat Surat" stays the one tinted action in the header; the empty state does not repeat it.
      state={d.letters.length === 0 ? { kind: "empty", message: doctor ? "Belum ada surat yang Anda buat dalam 30 hari terakhir." : "Belum ada surat dalam 30 hari terakhir." } : { kind: "rows" }}>
      <TableOrRows label="Surat" columns={columns(d.timezone, doctor)} rows={d.letters} rowKey={(l) => l.id} row={(l) => (
        <Row key={l.id} href={`/templat/surat/${l.id}`} title={l.patient_name} badge={status(l)}
          subtitle={[l.patient_mrn, kind(l), !doctor && l.author_name, when(l.signed_at ?? l.created_at, d.timezone)].filter(Boolean).join(" · ")} />
      )} />
    </ListPage>
  );
}

export default function DaftarSurat() {
  return (
    <Suspense fallback={<ListPage pane as="section" title="Surat" state={{ kind: "loading" }} />}>
      <Body />
    </Suspense>
  );
}
