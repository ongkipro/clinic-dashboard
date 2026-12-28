// Logbook labels (UX-9 ▸ Logbook, 17:189, 19:105, PR-82; T-068): shared by the page, the actions and the forms.
import { ROLE_LABEL } from "../../../components/shell/nav";

type Tone = "neutral" | "warning" | "success" | "danger";
export const SEG = [
  { key: "sterilization", label: "Sterilisasi" },
  { key: "calibration", label: "Kalibrasi & Perawatan" },
  { key: "b3_waste", label: "Limbah B3" },
  { key: "emergency_kit", label: "Kit Darurat" },
  { key: "temperature", label: "Suhu Penyimpanan" },
] as const;
export type Seg = (typeof SEG)[number]["key"];
export const KIND_LABEL: Record<string, string> = { sterilization: "Sterilisasi", calibration: "Kalibrasi", maintenance: "Perawatan", b3_waste: "Limbah B3", waste_stored: "Limbah disimpan", emergency_kit: "Kit darurat", temperature: "Suhu" };
export const METHOD: Record<string, string> = { autoclave: "Autoklaf", chemical: "Kimia", uv: "Sinar UV", other: "Lainnya" };
export const RESULT: Record<string, { tone: Tone; label: string }> = {
  ok: { tone: "success", label: "Baik" },
  adjusted: { tone: "warning", label: "Disetel ulang" },
  out_of_service: { tone: "danger", label: "Tidak dipakai" },
};
export const WASTE: Record<string, string> = { infectious: "Infeksius", sharps: "Benda tajam", pharmaceutical: "Farmasi", chemical: "Kimia", other: "Lainnya" };
export const DEVICE_TYPE: Record<string, string> = {
  laser: "Laser", laser_ablative: "Laser ablatif", laser_non_ablative: "Laser non-ablatif", ipl: "IPL", rf: "RF", hifu: "HIFU",
  microneedling_device: "Microneedling", centrifuge: "Sentrifus", facial_machine: "Mesin facial",
};
// One role vocabulary for the app (nav.ts is canonical, D-36).
export const roleLabel = (role: string) => (ROLE_LABEL as Record<string, string>)[role] ?? role;
export const READERS = new Set(["doctor", "nurse", "therapist", "manager", "facility_head", "pharmacist", "owner", "admin_pusat", "auditor"]);
// Who records an opened kit (logbook_writes, 0227); a check is o.can_write, the decision o.can_decide.
export const KIT_OPENERS = new Set(["doctor", "nurse", "therapist", "pharmacist"]);
export const WIDE = new Set(["owner", "admin_pusat", "auditor"]);
const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
export const date = (d: string) => fmt.format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
const fmtAt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
export const when = (iso: string) => `${fmtAt.format(new Date(iso))}\u00a0WIB`;
export const grams = (g: number) => (g >= 1000 ? `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(g / 1000)}\u00a0kg` : `${g}\u00a0g`);
export const STORAGE: Record<string, string> = { normal: "Suhu ruang atau dingin", frozen: "Beku, 0 °C atau di bawahnya" };
export const PLACE_KIND: Record<string, string> = { fridge: "Kulkas", room: "Ruang", freezer: "Freezer" };
export const SLOT: Record<string, string> = { morning: "Pagi", evening: "Sore" };
export const KIT_PROBLEM: Record<string, string> = {
  never: "Kit darurat belum pernah diperiksa",
  late: "Pemeriksaan bulanan terlambat", incomplete: "Isi kit tidak lengkap", seal_broken: "Segel kit tidak utuh", expired: "Ada isi kit yang kedaluwarsa", opened: "Kit sudah dibuka dan belum diperiksa lagi",
};
// Temperatures travel in tenths of a degree: 45 is 4,5 °C. The unit stays on the line of its number.
export const degrees = (t: number) => `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 }).format(t / 10)}\u00a0°C`;
export const tenthsText = (t: number | null | undefined) => (t === null || t === undefined ? "" : String(t / 10).replace(".", ","));
export function parseTenths(s: string): number | null {
  if (!/^-?\d{1,2}([.,]\d)?$/.test(s)) return null;
  return Math.round(Number(s.replace(",", ".")) * 10);
}
export const limits = (low?: number | null, high?: number | null) =>
  typeof low === "number" && typeof high === "number" ? `${degrees(low)} sampai ${degrees(high)}` : typeof high === "number" ? `paling tinggi ${degrees(high)}` : typeof low === "number" ? `paling rendah ${degrees(low)}` : "";
