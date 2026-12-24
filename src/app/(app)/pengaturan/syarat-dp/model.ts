// The state of the DP terms in plain words. Pure; tests/ui/hold-text.test.ts runs it.
import type { StatusTone } from "../../../../components/ui/status-badge";
import type { DepositLegal } from "../../../../modules/cashier/deposits/terms";
import { day, rp } from "../../kasir/labels";

type State = Pick<DepositLegal, "approved" | "practice" | "switched_on" | "forfeits" | "max_amount" | "responsible" | "approved_on">;
export function stateText(d: State): { tone: StatusTone; label: string; text: string } {
  if (d.approved) {
    return {
      tone: "success", label: "Aktif",
      text: `${d.forfeits ? "Teks dengan DP hangus" : "Teks tanpa DP hangus"} diaktifkan ${d.responsible ?? "Owner"}${d.approved_on ? ` pada ${day(d.approved_on)}` : ""}. DP boleh diminta sampai ${rp(d.max_amount)}. ${d.switched_on ? "DP sedang menyala." : "DP belum dinyalakan. Menyalakannya di Uang & Kasir."}`,
    };
  }
  return d.practice
    ? { tone: "warning", label: "Belum aktif", text: "Aplikasi ini berisi data latihan, jadi DP bisa dicoba tanpa aturan hangus. Untuk pasien sungguhan DP tertutup sampai teksnya diaktifkan." }
    : { tone: "warning", label: "Belum aktif", text: "DP tertutup untuk pasien sampai teksnya diaktifkan di sini. Janji tetap bisa dibuat tanpa DP." };
}
// DECIDED-q-privacy C2c: shown before the variant with a forfeit can be switched on.
export const FORFEIT_WARNING = "Aturan DP hangus berisiko. UU Perlindungan Konsumen melarang aturan yang membuat klinik boleh menolak mengembalikan uang yang sudah dibayar. Aturan seperti itu dapat dianggap batal, dan pelanggarannya diancam pidana. Pakai pilihan ini hanya setelah penasihat hukum klinik Anda menyetujuinya secara tertulis.";
/** The text as the patient reads it, with this clinic's hours. The amount and the contact differ per service and branch. */
export const asRead = (template: string, cutoff: number) =>
  (cutoff === 0 ? template.replaceAll("paling lambat {jam} jam sebelumnya", "sebelum jam janji") : template.replaceAll("{jam}", String(cutoff)))
    .replaceAll("Rp{jumlah}", "(jumlah DP layanan)").replaceAll("{kontak}", "(nama dan WhatsApp cabang)");
