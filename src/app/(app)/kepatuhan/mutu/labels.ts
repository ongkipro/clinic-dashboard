// Words of Mutu Layanan (Permenkes 30/2022, profiles of the clinic). Shared by the page, the form and the printed sheets.
import type { Indicator, QualityResult } from "../../../../modules/safety/quality";
import { HAND_MINIMUM, reached, score, surveySize, TARGET } from "../../../../modules/safety/quality-figures";

export const MONTHLY = ["hand_hygiene", "protective_equipment", "identification"] as const satisfies readonly Indicator[];
export const NAME: Record<Indicator, string> = {
  hand_hygiene: "Kebersihan tangan", protective_equipment: "Pemakaian alat pelindung diri", identification: "Identifikasi pasien", satisfaction: "Kepuasan pasien",
};
export const COUNTED: Record<Indicator, { observed: string; met: string; about: string }> = {
  hand_hygiene: { observed: "Kesempatan yang diamati", met: "Tangan dibersihkan", about: `Hitung kesempatan, bukan orang. Paling sedikit ${HAND_MINIMUM} kesempatan sebulan.` },
  protective_equipment: { observed: "Petugas yang diamati", met: "Memakai dengan benar", about: "Hanya petugas yang tindakannya memang memerlukan alat pelindung diri." },
  identification: { observed: "Petugas yang diamati", met: "Mengenali pasien dengan benar", about: "Benar bila memakai paling sedikit dua penanda, misalnya nama lengkap dan tanggal lahir, pada semua tindakannya." },
  satisfaction: { observed: "Jumlah jawaban terisi", met: "Jumlah semua nilai", about: "Setiap jawaban bernilai 1 sampai 4. Jawaban yang kosong tidak dihitung." },
};
const num = (hundredths: number, digits: number) => new Intl.NumberFormat("id-ID", { minimumFractionDigits: 0, maximumFractionDigits: digits }).format(hundredths / 100);
export const count = (n: number) => new Intl.NumberFormat("id-ID").format(n);
/** "87,5%" or the index "81,94". */
export const scoreText = (r: Pick<QualityResult, "indicator" | "observed" | "met">) => (r.indicator === "satisfaction" ? num(score(r), 2) : `${num(Math.floor(score(r) / 10) * 10, 1)}%`);
export const targetText = (i: Indicator) => (i === "satisfaction" ? `paling sedikit ${num(TARGET[i], 2)}` : TARGET[i] === 10000 ? "100%" : `paling sedikit ${num(TARGET[i], 0)}%`);
/** `patients`: too few counted, so the target cannot be called reached yet. */
export function mark(r: QualityResult, patients = 0): { tone: "success" | "warning"; label: string } {
  if (few(r, patients)) return { tone: "warning", label: "Belum cukup data" };
  return reached(r) ? { tone: "success", label: "Tercapai" } : { tone: "warning", label: "Belum tercapai" };
}
/** Too little was counted for the result to stand; `patients` of the half year for the survey. */
export const few = (r: QualityResult, patients = 0) => r.indicator === "hand_hygiene" && r.observed < HAND_MINIMUM ? `Baru ${count(r.observed)} dari ${HAND_MINIMUM} kesempatan`
  : r.indicator === "satisfaction" && r.respondents! < surveySize(patients) ? `Baru ${count(r.respondents!)} dari ${count(surveySize(patients))} pasien` : null;
export const READERS: ReadonlySet<string> = new Set(["facility_head", "manager", "owner", "admin_pusat", "auditor"]);
// The nine parts of the survey the annex names (a to i), as a plain question with four answers, the best worth 4.
export const QUESTIONS: readonly { part: string; ask: string; answers: readonly [string, string, string, string] }[] = [
  { part: "Persyaratan", ask: "Apakah syarat untuk dilayani mudah dipenuhi?", answers: ["Tidak mudah", "Kurang mudah", "Mudah", "Sangat mudah"] },
  { part: "Prosedur", ask: "Apakah alur pelayanan di klinik ini mudah diikuti?", answers: ["Tidak mudah", "Kurang mudah", "Mudah", "Sangat mudah"] },
  { part: "Waktu", ask: "Apakah pelayanan diberikan dengan cepat?", answers: ["Tidak cepat", "Kurang cepat", "Cepat", "Sangat cepat"] },
  { part: "Biaya", ask: "Apakah biaya pelayanan wajar?", answers: ["Tidak wajar", "Kurang wajar", "Wajar", "Sangat wajar"] },
  { part: "Hasil pelayanan", ask: "Apakah pelayanan yang diterima sesuai dengan penjelasannya?", answers: ["Tidak sesuai", "Kurang sesuai", "Sesuai", "Sangat sesuai"] },
  { part: "Kemampuan petugas", ask: "Apakah petugas mampu melayani dengan baik?", answers: ["Tidak mampu", "Kurang mampu", "Mampu", "Sangat mampu"] },
  { part: "Sikap petugas", ask: "Apakah petugas sopan dan ramah?", answers: ["Tidak ramah", "Kurang ramah", "Ramah", "Sangat ramah"] },
  { part: "Pengaduan dan saran", ask: "Apakah keluhan dan saran ditanggapi dengan baik?", answers: ["Tidak baik", "Kurang baik", "Baik", "Sangat baik"] },
  { part: "Sarana dan prasarana", ask: "Apakah ruang dan peralatan klinik bersih dan nyaman?", answers: ["Tidak nyaman", "Kurang nyaman", "Nyaman", "Sangat nyaman"] },
];
