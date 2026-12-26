// "Obat yang sedang dipakai" beside the allergies (ACCESS-02): on the examination sheet, the consent, the room and the hand-over, at every branch where
// the patient has an open visit. patient_medicines decides who may read; when it could not be read the box says so, never "none".
import { patientMedicines } from "../../../modules/clinical/intake/medicines";
import { Skeleton } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { activeZone } from "../active-zone";
import { medicineLines } from "./medicine-words";
import { ownRead } from "./own-read";
import { CLINICAL_CALM } from "./section";

const Box = ({ children }: { children: React.ReactNode }) => (
  <section aria-label="Obat yang sedang dipakai" className={`grid min-w-0 content-start gap-2 print:hidden ${CLINICAL_CALM}`}>
    <h2 className="m-0 text-base font-semibold">Obat yang sedang dipakai</h2>
    {children}
  </section>
);
/** The box while it is read, so what stands beside it keeps its width. */
export const MedicinesLoading = () => <Box><Skeleton className="h-5 w-64 max-w-full" /></Box>;

export async function CurrentMedicines({ visit, patient }: { visit: string; patient?: string | null }) {
  const m = await ownRead("patient-medicines", async (db) => {
    if (patient) return patientMedicines(db, patient); // the pharmacist and the facility head may not read the visit itself (visits_read), and have the patient already
    const p = (await db.query<{ patient_id: string }>(`select patient_id from visits where id = $1`, [visit])).rows[0];
    return p ? patientMedicines(db, p.patient_id) : null;
  });
  const lines = m && medicineLines(m, undefined, await activeZone());
  return (
    <Box>
      {!lines ? <StatusBadge tone="warning" className="justify-self-start whitespace-normal text-left">Belum dapat ditampilkan. Tanyakan ke pasien.</StatusBadge> : (
        <ul className="m-0 grid min-w-0 list-none gap-1 p-0 text-sm [overflow-wrap:anywhere]">
          {lines.map((l, i) => <li key={i} className={l.tone === "plain" ? "text-muted-foreground" : l.tone === "ask" ? "text-warning" : "font-medium"}>{l.text}</li>)}
        </ul>
      )}
    </Box>
  );
}
