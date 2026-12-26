// What Bayar Minggu Ini puts together (GF-9): the open invoices due until a day, one group per supplier and branch, the earliest due first.
import type { SupplierAccount } from "../../../../modules/purchasing/accounts";
import type { Due } from "../data";
import { date } from "../labels";
import type { AccountRow } from "./pay-forms";

export const WITHIN = [["7", "7 hari"], ["14", "14 hari"], ["30", "30 hari"], ["semua", "Semua"]] as const;
export const withinOf = (v: unknown) => (WITHIN.some(([k]) => k === v) ? (v as string) : "7");
export const lastDay = (today: string, within: string) => (within === "semua" ? null : new Date(Date.parse(today) + Number(within) * 86_400_000).toISOString().slice(0, 10));
export type Group = { supplier_id: string; supplier: string; branch_id: string; branch: string; lines: Due[]; held: Due[]; total: number };
export function weekGroups(invoices: Due[], today: string, within: string): Group[] {
  const last = lastDay(today, within), out = new Map<string, Group>();
  for (const i of invoices) {
    if (last && i.due_date.slice(0, 10) > last) continue;
    const k = `${i.supplier_id}:${i.branch_id}`;
    const g = out.get(k) ?? { supplier_id: i.supplier_id, supplier: i.supplier_name, branch_id: i.branch_id, branch: i.branch, lines: [], held: [], total: 0 };
    (i.blocked ? g.held : g.lines).push(i);
    if (!i.blocked) g.total += Number(i.outstanding);
    out.set(k, g);
  }
  return [...out.values()];
}
export const activeAccount = (xs: SupplierAccount[], supplier: string) => xs.find((x) => x.supplier_id === supplier && x.state === "active") ?? null;
export const accountRows = (xs: SupplierAccount[]): AccountRow[] => xs.map((x) => ({ id: x.id, bank: x.bank, number: x.number, holder: x.holder, note: x.note, state: x.state, own: x.own, may_decide: x.may_decide,
  asked: `Diajukan ${x.proposed_by}, ${date(x.proposed_at)}`,
  decided: x.decided_at ? `${x.state === "rejected" ? "ditolak" : x.state === "withdrawn" ? "ditarik" : "disetujui"} ${x.decided_by}, ${date(x.decided_at)}${x.decide_note ? `: ${x.decide_note}` : ""}` : null }));
