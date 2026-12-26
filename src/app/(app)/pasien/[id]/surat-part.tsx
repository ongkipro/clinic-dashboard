// Surat on the profile (AU-clinical-10): every letter written for this patient at the active branch, however old. letter_list decides who reads them.
import "server-only";
import { WorkRow } from "../../../../components/templates/rows";
import { RowList } from "../../../../components/templates/templates";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { listLetters } from "../../../../modules/documents/documents";
import { ownRead } from "../../pemeriksaan/own-read";
import { LETTER_TYPE_LABEL } from "../../templat/labels";

const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground";
export async function LettersPart({ patient, at }: { patient: string; at: (iso: string) => string }) {
  const d = await ownRead("patient-letters", (db) => listLetters(db, { patientId: patient }));
  if (!d) return <p className={muted}>Surat belum dapat ditampilkan. Pastikan Anda sudah memilih cabang di Saya › Ganti Cabang, lalu muat ulang halaman.</p>;
  if (d.letters.length === 0) return <p className={muted}>Belum ada surat untuk pasien ini di cabang ini. Dokter membuatnya di menu Surat.</p>;
  return (
    <RowList label="Surat pasien">
      {d.letters.map((l) => (
        <WorkRow key={l.id} name={LETTER_TYPE_LABEL[l.letter_type]} href={`/templat/surat/${l.id}`} detail={[at(l.signed_at ?? l.created_at), l.author_name, (l.version ?? 1) > 1 && "sudah dikoreksi"].filter(Boolean).join(" · ")}
          badge={<StatusBadge tone={l.state === "signed" ? "locked" : "draft"}>{l.state === "signed" ? "Ditandatangani" : "Draf"}</StatusBadge>} />
      ))}
    </RowList>
  );
}
