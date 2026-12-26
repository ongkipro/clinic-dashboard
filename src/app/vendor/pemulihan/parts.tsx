// Shared by the list and the form of Pemulihan Akses.
import { formatPhone } from "../../../lib/phone";
import { type ClinicContact, MET, REACHED } from "../../../modules/vendor/recovery/labels";

export const WAY = (reached: string | null, met: string | null) =>
  [reached && (REACHED[reached as keyof typeof REACHED] ?? reached), met && met !== reached && (MET[met as keyof typeof MET] ?? met)].filter(Boolean).join(", lalu ").replace(/, lalu (.)/, (_, c: string) => `, lalu ${c.toLowerCase()}`);

export const ContactLine = ({ c }: { c: ClinicContact }) => <>{[`${c.name} (${c.position})`, c.whatsapp && formatPhone(c.whatsapp), c.email].filter(Boolean).join(" · ")}</>;
