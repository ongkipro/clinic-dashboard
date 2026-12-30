// One line under a found patient's name: No. RM, birth year, masked phone, branch, and the tagihan that was searched for.
import type { FoundPatient } from "../../modules/patients/search/search";

export const MORE_PATIENTS = "Masih ada hasil lain. Ketik lebih lengkap untuk mempersempit.";

const rp = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(n)}`;
export const patientLine = (p: FoundPatient) => [
  p.mrn, String(p.birthYear), p.maskedPhone, p.branch,
  p.invoice ? `${p.invoice.number.startsWith("KW-") ? "Struk" : "Tagihan"} ${p.invoice.number}${p.invoice.total === null ? "" : ` ${rp(p.invoice.total)}`}` : null,
].filter(Boolean).join(" · ");
