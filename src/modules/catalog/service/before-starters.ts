// Starting texts for "Petunjuk sebelum tindakan": what the patient avoids before the treatment, only for the kinds where published advice was found (Halodoc:
// fractional laser; Alodokter: peeling; Hello Sehat after the AAD: laser hair removal). No number of days stands in a text: the sources differ, and the
// clinic's responsible doctor sets the days in the field beside it. Always a draft (lib/draft-text.ts). Change a text here; stored texts stay.
import { asDraft } from "../../../lib/draft-text";

const TELL = "Beri tahu klinik sebelum datang bila Anda sedang hamil, sedang minum obat, atau kulit di area itu sedang luka, iritasi, atau terinfeksi.";
const CREAM = "Tanyakan ke dokter apakah krim retinol atau krim asam perlu dihentikan dulu.";
export const BEFORE: Record<string, string> = {
  peeling_chemical: `Hindari matahari langsung dan pakai tabir surya setiap hari. Jangan melakukan lulur, pijat, atau waxing di area yang akan dirawat. ${CREAM}`,
  laser_non_ablative: `Hindari matahari langsung dan jangan menggelapkan kulit. Jangan menggosok atau mengelupas kulit di area itu. ${CREAM} Untuk laser bulu: jangan mencabut atau waxing. Tanyakan ke klinik kapan boleh mencukur.`,
  laser_ablative: `Hindari matahari langsung dan pakai tabir surya setiap hari. ${CREAM} Atur waktu istirahat, karena kulit perlu dirawat setelah tindakan.`,
};
export const beforeStarter = (category: string): string | null => (Object.hasOwn(BEFORE, category) ? asDraft(`${BEFORE[category]}\n\n${TELL}`) : null);
