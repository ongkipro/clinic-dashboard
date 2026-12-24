// The state of the lawyer's lock in plain words. Pure; tests/ui/hold-text.test.ts runs it.
import type { StatusTone } from "../../../../components/ui/status-badge";
import type { DepositLegal } from "../../../../modules/cashier/deposits/terms";
import { rp } from "../../kasir/labels";

type State = Pick<DepositLegal, "approved" | "practice" | "switched_on" | "forfeits" | "max_amount">;
export function stateText(d: State): { tone: StatusTone; label: string; text: string } {
  if (d.approved) {
    return {
      tone: "success", label: "Disetujui advokat",
      text: `DP boleh diminta sampai ${rp(d.max_amount)}, ${d.forfeits ? "dengan" : "tanpa"} aturan DP hangus. ${d.switched_on ? "DP sedang aktif." : "DP belum diaktifkan. Mengaktifkannya di Uang & Kasir."}`,
    };
  }
  return d.practice
    ? { tone: "warning", label: "Belum ada persetujuan", text: "Aplikasi ini berisi data latihan, jadi DP bisa dicoba. Untuk pasien sungguhan DP tertutup sampai jawaban advokat dicatat." }
    : { tone: "warning", label: "Belum ada persetujuan", text: "DP tertutup untuk pasien sampai jawaban advokat dicatat di sini. Janji tetap bisa dibuat tanpa DP." };
}
