// The two forms of a commission value (0255: both pay for every type) and what each one is for a type, in the words of the form. No server
// imports: the forms read it.
import type { ContributionType, RuleValue } from "./commission";

export type Kind = RuleValue["kind"];
/** The form a new rule starts with: a percentage for a sale, an amount for the performer (rule 49 and 70). */
export const FIRST_KIND: Record<ContributionType, Kind> = { closing_bc: "percent", guiding_bc: "percent", new_patient: "percent", performer: "fixed", assistant: "fixed" };
/** The assistant earns a fixed amount only (RULEBOOK 64, 0347: commission_kind_pays). */
export const FIXED_ONLY = (type: string) => type === "assistant";
/** Who performs or assists counts as doctor, nurse or therapist (commission_staff_role), so a rule of these kinds for another role would never pay. */
export const rolePays = (type: string, role: string) => role === "" || type !== "performer" && type !== "assistant" || ["doctor", "nurse", "therapist"].includes(role);
export const kindHelp = (type: string, kind: Kind) => type === "assistant" ? "Nominal per tindakan yang selesai dan lunas. Dibayar klinik di luar komisi pelaksana, tidak memotongnya." : type === "performer"
  ? kind === "fixed" ? "Nominal per tindakan yang selesai dan lunas." : "Persen dari harga tindakan tanpa PPN, setelah selesai dan lunas."
  : kind === "fixed" ? "Nominal per unit, setelah item dibayar lunas." : "Persen dari penjualan yang sudah dibayar, tanpa PPN.";
/** The working status in the tax adviser's file (0278): the three groups of PMK 168/2023. */
export const EMPLOYMENT = { permanent: "Pegawai tetap", non_permanent: "Pegawai tidak tetap", independent: "Bukan pegawai", company: "Lewat PT/CV sendiri" } as const;
export type Employment = keyof typeof EMPLOYMENT;
