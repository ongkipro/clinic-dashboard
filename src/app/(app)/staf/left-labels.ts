// The words for the work left in someone's name (staff_work_items, 0241). Client-safe.
import type { LeavingCount, LeftKind } from "../../../modules/org/staff/leaving";

export const LEFT_LABEL: Record<LeftKind, string> = {
  appointment: "janji temu mendatang", waiting: "pasien yang sedang di klinik", exam: "pemeriksaan belum ditandatangani", cash: "kas yang belum ditutup",
  plan: "rencana perawatan yang didampingi", doctor_plan: "rencana perawatan yang dipegang sebagai dokter", chat: "percakapan", lead: "calon pasien", followup: "tindak lanjut",
};
/** What the person who hands over copies into a chat. No treatment and no name of the patient: a phone is read by others. `{petugas}` is the chosen one. */
export const replacedMessage = (x: { clinic: string; branch: string; day: string; at: string }) =>
  `Halo, kami dari ${x.clinic}, ${x.branch}. Janji Anda pada ${x.day} pukul ${x.at} tetap berjalan. Petugas yang melayani Anda berganti menjadi {petugas}. Bila Anda ingin petugas atau waktu lain, balas pesan ini.`;
const ORDER = Object.keys(LEFT_LABEL) as LeftKind[];
/** "Klinik Kemang: 6 janji temu mendatang, 1 pemeriksaan belum ditandatangani", one line per branch. */
export function leavingLines(rows: readonly LeavingCount[]): string[] {
  const by = new Map<string, LeavingCount[]>();
  for (const r of rows) by.set(r.branch ?? "Tanpa cabang", [...(by.get(r.branch ?? "Tanpa cabang") ?? []), r]);
  return [...by].map(([branch, list]) => `${branch}: ${[...list].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)).map((x) => `${x.count} ${LEFT_LABEL[x.kind]}`).join(", ")}`);
}
