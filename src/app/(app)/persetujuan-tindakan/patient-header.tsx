// Who signs and what they are allergic to, above the consent text (PLAN.md rank 9): birth date, age and the allergy cautions in the words of
// Ruang Tindakan and Lembar Pemeriksaan. An allergy list that could not be read says so; it never reads as "none".
import type { Caution } from "../../../modules/clinical/intake/intake";
import { AllergyAnswer } from "../pemeriksaan/allergy-answer";
import { ageAt } from "../pemeriksaan/labels";
import { CautionBox } from "../pemeriksaan/section";

const born = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

// `today`: the branch's calendar date (YYYY-MM-DD); as a date it is the same day in every Indonesian zone, so the age turns at the branch's midnight.
export function PatientHeader({ patient, birthDate, today, cautions }: { patient?: string; birthDate: string | null; today: string; cautions: Caution[] | null }) {
  const age = ageAt(birthDate, today);
  return (
    <section aria-label="Identitas dan alergi pasien" className="grid min-w-0">
      <CautionBox cautions={cautions} none={patient && <AllergyAnswer patient={patient} />} unread="Alergi belum dapat ditampilkan. Tanyakan ke pasien sebelum tanda tangan.">
        <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{birthDate ? `Lahir ${born(birthDate)}${age === null ? "" : ` (${age} tahun)`}` : "Tanggal lahir belum tercatat"}</p>
      </CautionBox>
    </section>
  );
}
