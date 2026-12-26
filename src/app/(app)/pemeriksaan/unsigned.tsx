// "Belum Ditandatangani" on Antrean Dokter (PLAN.md rank 10): the drafts of earlier days or of closed visits, until they are signed. The doctor
// sees their own, with a count of those at their other branches; the facility head sees the branch's, with the doctor who has to sign. A row opens the sheet, where its
// author signs; the records officer sees the same names without a way into the draft (the reader leaves the visit out, 0248).
import { PersonCell, PersonName } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { Unsigned } from "../../../modules/clinical/exam/unsigned";
import { RowLink } from "./row-link";
import { Section } from "./section";

// In the branch's zone, the one `days` is counted in.
const day = (iso: string, timeZone: string) => new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone }).format(new Date(iso));
const age = (days: number) => (days < 1 ? "Hari ini" : days === 1 ? "Kemarin" : `${days} hari lalu`);

/** Whether there is something to say: a list that could not be read is not an empty one. */
export const hasUnsigned = (list: Unsigned | null): boolean => !list || list.total > 0 || list.elsewhere.length > 0;

export function UnsignedSection({ list, isDoctor }: { list: Unsigned | null; isDoctor: boolean }) {
  if (!hasUnsigned(list)) return null;
  type Draft = Unsigned["exams"][number];
  const href = (x: Draft) => (x.visit_id ? `/pemeriksaan/${x.visit_id}` : undefined);
  const opens = !!list?.exams.some((x) => x.visit_id);
  const badge = (x: Draft) => <StatusBadge tone={x.days >= 1 ? "warning" : "draft"}>{age(x.days)}</StatusBadge>;
  const next = (x: Draft) => (x.visit_id ? <RowLink href={`/pemeriksaan/${x.visit_id}`} name={x.patient_name} step={isDoctor ? "Buka Draf" : undefined} /> : undefined);
  const examined = (x: Draft) => day(x.checked_in_at, list!.timezone);
  return (
    <Section id="belum-ditandatangani" title={`Belum Ditandatangani${list && list.total > 0 ? ` (${list.total})` : ""}`}
      description={!list || list.total === 0 ? undefined : isDoctor ? "Pemeriksaan Anda yang masih draf dari hari sebelumnya atau kunjungan yang sudah selesai." : "Pemeriksaan yang masih draf dari hari sebelumnya atau kunjungan yang sudah selesai. Hanya dokter pemeriksa yang dapat menandatangani."}>
      {list === null ? <p role="status" className="m-0 text-sm text-muted-foreground">Daftar ini belum bisa dibaca. Muat ulang halaman untuk mencoba lagi.</p> : (
        <>
          {list.total > 0 && <TableOrRows label="Belum Ditandatangani" rows={list.exams} rowKey={(x) => x.exam_id}
            columns={[
              { id: "pasien", label: "Pasien", cell: (x) => <PersonCell name={x.patient_name} detail={x.patient_mrn} href={href(x)} /> },
              { id: "diperiksa", label: "Diperiksa", cell: examined },
              ...(isDoctor ? [] : [{ id: "dokter", label: "Dokter", cell: (x: Draft) => <PersonName name={x.author_name} role="Dokter" /> }]),
              { id: "umur", label: "Umur draf", cell: badge },
              ...(opens ? [{ id: "aksi", label: "Aksi", numeric: true, cell: next }] : []),
            ]}
            row={(x) => <WorkRow key={x.exam_id} person name={x.patient_name} href={href(x)} badge={badge(x)} next={next(x)}
              detail={[x.patient_mrn, `diperiksa ${examined(x)}`, isDoctor ? "" : x.author_name].filter(Boolean).join(" · ")} />} />}
          {list.total > list.exams.length && <p className="m-0 text-xs text-muted-foreground">{`Tampil ${list.exams.length} yang paling lama dari ${list.total}.`}</p>}
          {/* Signing needs the examination's branch to be active, so the drafts elsewhere are a count with the way there. */}
          {list.elsewhere.length > 0 && <p className="m-0 text-sm text-muted-foreground">{`Draf Anda di cabang lain: ${list.elsewhere.map((o) => `${o.branch_name} (${o.total})`).join(", ")}. Buka Saya › Ganti Cabang untuk menandatangani.`}</p>}
        </>
      )}
    </Section>
  );
}
