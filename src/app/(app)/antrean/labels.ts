// Antrean labels (T-048). A plain module: the server page imports values from here, never from the client
// forms module (T-036 lesson).
import type { StatusTone } from "../../../components/ui/status-badge";

export const ZONE: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };
export const time = (d: Date, tz: string) => new Intl.DateTimeFormat("id-ID", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
// Menunggu = a pending state (clock), Selesai = done (check): the purple lock is the signed-record token, the pencil the draft token.
export const STATE: Record<string, { label: string; tone: StatusTone }> = {
  waiting: { label: "Menunggu", tone: "warning" },
  called: { label: "Dipanggil", tone: "success" },
  skipped: { label: "Dilewati", tone: "neutral" },
  done: { label: "Selesai", tone: "success" },
};
export const dayLabel = (d: string) => new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
