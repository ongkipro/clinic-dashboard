// Why the patient came, under the name on the lists of the doctor and the Beauty Consultant (AU-clinical-5): the booked treatments, else the purpose the front office
// chose for a walk-in. Null when neither is known.
import { PURPOSE } from "../antrean/labels";

export const cameFor = (v: { service?: string | null; purpose?: string | null }): string | null => v.service || (v.purpose ? PURPOSE[v.purpose] ?? null : null);
