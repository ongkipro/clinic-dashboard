// Pelimpahan Tindakan labels (0231; CLINICAL-31). The page gate is READERS; the database checks again.
import { momentAt } from "../branch-time";

export const READERS = new Set(["doctor", "facility_head", "nurse"]);
type Tone = "neutral" | "warning" | "success" | "danger";
export const STATE: Record<string, { tone: Tone; label: string }> = {
  valid: { tone: "success", label: "Berlaku" }, ending: { tone: "warning", label: "Hampir habis" }, future: { tone: "neutral", label: "Belum mulai" },
  expired: { tone: "danger", label: "Sudah habis" }, doctor_left: { tone: "danger", label: "Dokter tidak bertugas lagi" }, doctor_unlicensed: { tone: "danger", label: "Izin dokter tidak berlaku" }, revoked: { tone: "neutral", label: "Dicabut" },
};
const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
export const date = (d: string) => fmt.format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
export const when = (iso: string, tz = "Asia/Jakarta") => momentAt(iso, tz);
