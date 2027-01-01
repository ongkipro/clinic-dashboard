// Tutup Kasir copy (UX-15; T-085): states, payment methods and the variance in Bahasa Indonesia; money in integer rupiah.
import type { StatusTone } from "../../../../components/ui/status-badge";
import type { UndividedDrawer } from "../../../../modules/accounting/cash/cash";

// One rupiah formatter and one date format for the money pages (kasir/labels.ts).
export { rp, when } from "../labels";
import { rp } from "../labels";
import { dayAt, todayAt } from "../../branch-time";
export const signed = (n: number) => (n === 0 ? "Tidak ada selisih" : `Selisih ${n < 0 ? "−" : "+"}${rp(Math.abs(n))}`);
// "Rina Oktaviani (FO/Kasir Kemang)": the name, and the role and branch that go to the muted line under it.
export const nameParts = (name: string): [name: string, role: string | undefined] => {
  const m = /^(.+?)\s*\(([^)]*)\)\s*$/.exec(name);
  return m ? [m[1], m[2]] : [name, undefined];
};
/** "08.55" today, "Jumat 21.15" within the week, "12 Des 2026 21.15" before that, in the zone of the branch. */
export function drawerTime(iso: string, tz: string, now = new Date()): string {
  const at = new Date(iso), clock = new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: tz }).format(at);
  const days = Math.round((Date.parse(todayAt(tz, now)) - Date.parse(todayAt(tz, at))) / 86_400_000);
  return days === 0 ? clock : `${days < 7 ? new Intl.DateTimeFormat("id-ID", { weekday: "long", timeZone: tz }).format(at) : dayAt(iso, tz)} ${clock}`;
}
/** One waiting float, by who left it and when: a clinic keeps no list of drawers. handover_id null: the own drawer, counted and not divided yet. */
export const floatName = (f: { handover_id?: string | null; own: boolean; from_cashier: string; handed_at: string; left: number }, tz: string, now?: Date) =>
  `${f.handover_id === null ? "Laci saya yang belum dibagi" : f.own ? "Laci saya" : `Ditinggalkan ${nameParts(f.from_cashier)[0]}`}, ${drawerTime(f.handed_at, tz, now)}, ${rp(f.left)}`;
export const OTHER_DRAWER = "Laci lain dengan uang terpisah";
/** A shift goes on with a drawer whose money is not divided yet: which one, what was counted in it, and what comes first. `whose`: null for the reader's own one.
 *  The false difference of the next count arises where this is not read, so the receipt, the shift and the closing form all say it. */
export const undividedText = (u: UndividedDrawer, whose: string | null) => `melanjutkan laci ${whose ? nameParts(whose)[0] : "Anda"} yang belum dibagi, hitungan terakhir ${rp(u.counted)}. ${{
  none: "Bagi uangnya dulu, baru hitung laci yang sekarang.", recount: "Selesaikan hitungan laci itu dulu, lalu bagi uangnya.",
  second: "Selisihnya di atas batas, jadi manajer cabang atau Owner yang menghitung sekali lagi dan membagi uangnya.",
  role: "Kasir pemilik laci, manajer cabang, atau Owner membagi uangnya dulu.",
}[u.blocked ?? "none"]}`;
/** The way to it for who can go it: divide, or count again first. */
export const undividedWay = (u: UndividedDrawer) => (u.blocked === null ? "Bagi Uang" : u.blocked === "recount" ? "Hitung Ulang" : null);
export const SHIFT_STATE: Record<string, { label: string; tone: StatusTone }> = {
  open: { label: "Terbuka", tone: "warning" }, pending_approval: { label: "Menunggu persetujuan", tone: "warning" },
  recount: { label: "Hitung ulang", tone: "danger" }, closed: { label: "Selesai", tone: "success" },
};
export const TENDER: Record<string, string> = { cash: "Tunai", qris: "QRIS Online", qris_manual: "QRIS", edc: "EDC", transfer: "Transfer", va: "VA", payment_link: "Link", balance: "Saldo", paylater: "Paylater", voucher: "Voucher Platform" };
// Non-cash methods are expected, not counted (owner decision 2).
export const TENDER_NOTE: Record<string, string> = {
  cash: "Hitung uang di laci",
  edc: "Cocokkan dengan slip EDC", transfer: "Cocokkan dengan mutasi bank", qris: "Dicocokkan Keuangan", qris_manual: "Cocokkan dengan mutasi aplikasi QRIS", va: "Dicocokkan Keuangan", payment_link: "Dicocokkan Keuangan",
  balance: "Bukan uang laci", paylater: "Cocokkan dengan aplikasi penyedia", voucher: "Cocokkan dengan aplikasi platform",
};
export const ROLE: Record<string, string> = { owner: "Owner", manager: "Manajer", fo_cashier: "Kasir", finance: "Keuangan" };
export const SEGMENTS = [["", "Semua"], ["open", "Terbuka"], ["pending_approval", "Menunggu Persetujuan"], ["recount", "Hitung Ulang"], ["closed", "Selesai"]] as const;
