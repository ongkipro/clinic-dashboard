// Pelimpahan Tindakan labels (0231; CLINICAL-31). The page gate is READERS; the database checks again.
export const READERS = new Set(["doctor", "facility_head", "nurse"]);
type Tone = "neutral" | "warning" | "success" | "danger";
export const STATE: Record<string, { tone: Tone; label: string }> = {
  valid: { tone: "success", label: "Berlaku" }, ending: { tone: "warning", label: "Hampir habis" }, future: { tone: "neutral", label: "Belum mulai" },
  expired: { tone: "danger", label: "Sudah habis" }, doctor_left: { tone: "danger", label: "Dokter tidak bertugas lagi" }, revoked: { tone: "neutral", label: "Dicabut" },
};
const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
export const date = (d: string) => fmt.format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
const fmtAt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
export const when = (iso: string) => `${fmtAt.format(new Date(iso))} WIB`;
