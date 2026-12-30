// The words of Daftar Cadangan (DR-3). Pure. A plain paper reader has no colour and no link, so "not asked", "does not know" and "none" are written out.
import type { Role } from "../../../auth/policy";
import type { DayListRow } from "../../../modules/visits/day-list";
import { PURPOSE } from "../antrean/labels";
import { isNegated } from "../pemeriksaan/labels";
import { medicineLines } from "../pemeriksaan/medicine-words";

export const READERS: readonly Role[] = ["doctor", "nurse", "therapist", "pharmacist", "facility_head"];

/** `strong`: an allergy to watch, printed bold. An unclear answer is never shortened to "none". */
export function allergyWords(r: Pick<DayListRow, "allergies" | "allergy_answer">): { text: string; strong: boolean } {
  const real = r.allergies.filter((a) => !isNegated(a));
  if (real.length > 0) return { text: real.join("; "), strong: true };
  if (r.allergies.length > 0 || r.allergy_answer === "none") return { text: "Tidak ada alergi", strong: false };
  return { text: r.allergy_answer === "unknown" ? "Pasien tidak tahu. Tanyakan lagi." : "Belum ditanyakan. Tanyakan dulu.", strong: false };
}
export const medicineWords = (r: Pick<DayListRow, "medicines">, now: string, tz: string): string[] => medicineLines(r.medicines, now, tz).map((l) => l.text);
export const serviceWords = (r: Pick<DayListRow, "booked" | "service" | "purpose">): string =>
  r.booked ? r.service ?? "" : `Datang tanpa janji${PURPOSE[r.purpose ?? ""] ? `: ${PURPOSE[r.purpose ?? ""]}` : ""}`;
