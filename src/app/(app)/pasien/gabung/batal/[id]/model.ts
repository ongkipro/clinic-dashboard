// Batalkan Penggabungan, pure (P19, rulebook 33): what a row is called, and the officer's answers between the form, the action and
// patient_unmerge_money. Tested in tests/ui/merge-undo.test.ts; the database computes every amount.
import type { Choice, MergeItem, MergeRow, MergeView } from "../../../../../../modules/patients/merge/merge";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ROW = new RegExp(`^([a-z_]{3,40}):(${UUID})$`);
export type Answers = Record<string, string>; // "visit:<id>" → "survivor" | "merged" | "" (not answered)

export const rowKey = (r: { kind: string; id: string }) => `${r.kind}:${r.id}`;
/** The rows the form showed with their answers; anything that is not a row of the form is dropped. */
export function answersOf(f: FormData): Answers {
  const rows = f.getAll("row").filter((x): x is string => typeof x === "string" && ROW.test(x));
  return Object.fromEntries(rows.map((k) => { const v = f.get(`who:${k}`); return [k, v === "merged" || v === "survivor" ? v : ""]; }));
}
export const choicesOf = (a: Answers): Choice[] =>
  Object.entries(a).filter(([, v]) => v === "merged").map(([k]) => { const m = ROW.exec(k)!; return { kind: m[1], id: m[2] }; });
export const unanswered = (a: Answers) => Object.values(a).filter((v) => v === "").length;
/** The answers a computed result stands for: a result shown for other answers is never confirmed. */
export const seenOf = (a: Answers) => Object.entries(a).map(([k, v]) => `${k}=${v}`).sort().join(",");

export const ROW_NAME: Record<string, string> = {
  visit: "Kunjungan", appointment: "Janji", invoice: "Tagihan tanpa kunjungan", balance_top_up: "Isi saldo", refund: "Pencairan saldo", receivable: "Piutang", package: "Paket", booking_deposit: "DP",
};
const ENTRY: Record<string, string> = {
  top_up: "Isi saldo", use: "Bayar pakai saldo", from_expiry: "Saldo dari paket kedaluwarsa", from_cancel: "Saldo dari paket dibatalkan", from_interrupted_treatment: "Saldo dari tindakan terhenti",
  from_substitution: "Saldo dari tukar sesi", from_refund: "Saldo dari refund", dp_transfer: "Saldo dari DP", dp_correction_undo: "Koreksi DP dibatalkan", cash_refund: "Saldo dicairkan", to_package_restore: "Saldo dipakai memulihkan sesi",
  from_session_reversal: "Saldo dari koreksi sesi",
};
const ITEM: Record<MergeItem["item"], string> = {
  balance_entry: "Saldo", package: "Beli paket", booking_deposit: "DP yang masih ditahan", receivable: "Piutang belum lunas", refund: "Refund menunggu", package_session: "Sesi paket terpakai",
};
const SESSION: Record<string, string> = { reserved: "Sesi paket disiapkan untuk kunjungan ini", started: "Sesi paket sedang dipakai" };
export const itemName = (i: MergeItem) =>
  (i.item === "balance_entry" ? ENTRY[i.kind] : i.item === "package_session" ? SESSION[i.kind] : undefined) ?? ITEM[i.item];
export const rp = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(Math.abs(n))}`;
export function rowDay(r: Pick<MergeRow, "day" | "timezone">): string {
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: r.timezone ?? "Asia/Jakarta" }).format(new Date(r.day));
}
const MOVED: [("package" | "booking_deposit" | "receivable" | "refund"), string][] = [["package", "paket"], ["booking_deposit", "DP"], ["receivable", "piutang"], ["refund", "refund yang menunggu"]];
/** The computed result beside the buttons: on a tablet or phone its card stands below them. */
export function outcomeText(o: NonNullable<MergeView["outcome"]>, survivor: string, merged: string): string {
  return `Saldo ${rp(o.moved)} kembali ke ${merged}. ${o.short ? `Kekurangan ${rp(o.short)} untuk ${o.short_person === "merged" ? merged : survivor}, diputuskan Owner.` : "Tidak ada kekurangan."}`;
}
/** What still carries the kept name and belongs to the front desk: "1 kunjungan yang masih berjalan dan 2 janji yang akan datang"; null when nothing does. */
export function openText(v: { open_visits: number; appointments: number }): string | null {
  return [v.open_visits && `${v.open_visits} kunjungan yang masih berjalan`, v.appointments && `${v.appointments} janji yang akan datang`].filter(Boolean).join(" dan ") || null;
}
/** "1 paket, 2 DP"; null when nothing but the balance moved. */
export function movedText(counts: Partial<Record<string, number>>): string | null {
  const xs = MOVED.flatMap(([k, label]) => (counts[k] ? [`${counts[k]} ${label}`] : []));
  return xs.length ? xs.join(", ") : null;
}
