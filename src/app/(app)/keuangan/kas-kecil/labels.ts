// Kas Kecil copy (P13): the places money moves between, and the states of a count.
import type { StatusTone } from "../../../../components/ui/status-badge";
import type { CashMove, CountState, MoveKind } from "../../../../modules/accounting/cash/cash";
export { day, instant, rp, termLabel } from "../kewajiban/labels";
import { rp } from "../kewajiban/labels";

export const TITLE = "Kas Kecil";
export const SUBTITLE = "Uang tunai untuk belanja kecil dan setoran kasir.";
export const PLACE: Record<CashMove["from"], string> = { drawer: "Laci kasir", petty_cash: "Kas kecil", transit: "Uang setoran", bank: "Bank" };
export const FILL: Partial<Record<MoveKind, string>> = { fill: "Diambil dari bank", fill_transit: "Dari uang yang menunggu disetor" };
export const OUT: Partial<Record<MoveKind, string>> = { deposit: "Uang kasir yang menunggu disetor", return: "Kelebihan kas kecil" };
export const COUNT_STATE: Record<CountState, { label: string; tone: StatusTone }> = {
  start: { label: "Saldo awal", tone: "neutral" }, matched: { label: "Cocok", tone: "success" }, pending: { label: "Menunggu persetujuan", tone: "warning" },
  approved: { label: "Selisih disetujui", tone: "success" }, rejected: { label: "Ditolak, hitung ulang", tone: "danger" }, cancelled: { label: "Dibatalkan", tone: "locked" },
};
// a finished slip reads as what happened, not as what is still to do
export const routeOf = (m: Pick<CashMove, "from" | "to">) =>
  m.from === "transit" && m.to === "bank" ? "Disetor ke bank" : m.from === "drawer" && m.to === "transit" ? "Laci kasir, disisihkan untuk setoran" : `${PLACE[m.from]} ke ${PLACE[m.to].toLowerCase()}`;
export const signedRp = (n: number) => `${n < 0 ? "−" : "+"}${rp(Math.abs(n))}`;
export const placeOf = (label: string | null) => (label && label in PLACE ? PLACE[label as CashMove["from"]] : label);
