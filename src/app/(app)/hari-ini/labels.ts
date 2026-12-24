import type { Visit } from "../../../modules/visits/visits";

// Hari Ini labels (T-047). A plain module: the server page imports values from here, never from the
// client forms module (T-036 lesson).
export const ZONE: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };
export const time = (d: Date, tz: string) => new Intl.DateTimeFormat("id-ID", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
// "Selasa, 1 Des 2026" (the house date format, one formatter for the board and the shift summary).
export const dayLabel = (d: string) => new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
// 19:52 "Semua · Menunggu · Belum Bayar · Selesai"; "menunggu" = an open visit (in progress), named for what it shows.
export const VIEWS = { semua: "Semua", menunggu: "Sedang Berjalan", "belum-bayar": "Belum Bayar", selesai: "Selesai" } as const;
export type View = keyof typeof VIEWS;

// The one main step of an open visit's row (APPLE-LAYER.md 3.1), the others stand behind "...": the bill when there is one; closing when all is
// paid and nothing waits, or when there is nobody to call; the call. `seen`: the patient is with the BC or the doctor now, or next, so closing is
// not what comes next (it stays behind "..." for a patient who goes home). null: it waits for somebody else, and the row says for what.
// Handing over medicine is the pharmacist's alone (apotek/labels.ts READERS), who does not read this board.
const CALLABLE = ["menunggu", "dipanggil", "dilewati"];
export function mainStep(v: { bill: boolean; blocked: boolean; paid: boolean; list: string | undefined; seen?: boolean; sale?: boolean }): "tagih" | "jual" | "tutup" | "panggil" | null {
  const callable = v.list !== undefined && CALLABLE.includes(v.list);
  if (v.bill) return "tagih";
  if (v.sale) return "jual"; // a package chosen with the BC and not sold yet
  if (!v.blocked && !v.seen && (v.paid || !callable)) return "tutup";
  return callable ? "panggil" : null;
}

export const beingSeen = (v: Pick<Visit, "intake" | "doctor">) => v.intake === "in_progress" || v.doctor === "in_progress" || (v.intake === "done" && v.doctor === "not_started");

// Where the money step of an open visit is done: the visit's own page of Kasir, which names its bill or lets it be made. null: nothing to bill yet.
export const billPage = (v: Pick<Visit, "id" | "payment" | "selection">): string | null =>
  v.payment === "in_progress" || v.payment === "blocked" || (v.selection === "done" && v.payment === "not_started") ? `/kasir/kunjungan/${v.id}` : null;
// The apotek hands over after the bill is paid, so a choice without its bill waits for the desk and not for the apotek.
export const boardBlocker = (v: Pick<Visit, "payment" | "selection" | "closedAt">, blocker: string | undefined, dispensing: string): string | undefined =>
  blocker === dispensing && v.closedAt === null && v.selection === "done" && v.payment === "not_started" ? "Belum ditagih di Kasir" : blocker;
