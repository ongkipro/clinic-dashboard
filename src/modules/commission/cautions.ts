// Warnings on a commission rule (RULEBOOK 70 COMMISSION-CLINICAL-ETHICS, 49). They warn and never refuse: whether these rules are allowed waits for the
// responsible doctor and a lawyer (FUTURE-CHANGES). Pure: the form and the list use the same function.
import type { ContributionType, RuleCautions, RuleValue } from "./commission";

export type Caution = "clinical_sales" | "percent_performer" | "medicine";
const CLINICAL = ["doctor", "nurse", "therapist", "pharmacist"];
export const CAUTION: Record<Caution, string> = {
  clinical_sales: "Tenaga medis sebaiknya hanya mendapat komisi dari tindakan yang dikerjakan sendiri, bukan dari penjualan. Tanyakan dulu ke dokter penanggung jawab dan penasihat hukum.",
  percent_performer: "Untuk pelaksana, nominal tetap lebih aman daripada persen. Persen perlu persetujuan dokter penanggung jawab dan penasihat hukum.",
  medicine: "Item ini obat. Obat dengan resep tidak menghasilkan komisi untuk siapa pun.",
};
export function cautions(r: { type: string; kind: RuleValue["kind"] | null; role?: string | null; staffId?: string | null; itemId?: string | null }, c: RuleCautions): Caution[] {
  const out: Caution[] = [];
  if ((r.type as ContributionType) !== "performer" && r.type !== "assistant" && (r.role && CLINICAL.includes(r.role) || r.staffId && c.clinical_staff.includes(r.staffId))) out.push("clinical_sales");
  if (r.type === "performer" && r.kind === "percent") out.push("percent_performer");
  if (r.itemId && c.medicine_items.includes(r.itemId)) out.push("medicine");
  return out;
}
