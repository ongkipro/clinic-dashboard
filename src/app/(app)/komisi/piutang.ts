// Words of a staff debt (0269), for the case page, the list and Kewajiban.
import type { StatusTone } from "../../../components/ui/status-badge";
import type { DebtMethod } from "../../../modules/commission/commission";

export const DEBT_METHOD: Record<DebtMethod, string> = { transfer: "Transfer ke bank klinik", petty_cash: "Tunai ke kas kecil", salary: "Dipotong dari gaji" };
type Case = { state: "open" | "settled" | "waived"; closed_as: "decided" | "recovered" | null; deferred?: boolean };
export const debtState = (r: Case): [string, StatusTone] =>
  // deferred: the owner let the rest wait for bills that can still earn
  r.state === "open" ? (r.deferred ? ["Dipotong dari komisi berikutnya", "neutral"] : ["Menunggu keputusan", "warning"]) : r.closed_as === "recovered" ? ["Lunas dari komisi", "success"] : r.state === "settled" ? ["Selesai", "success"] : ["Dihapuskan", "neutral"];
