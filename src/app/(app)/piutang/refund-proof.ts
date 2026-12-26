// Bukti Pengembalian (AU-money-11): what the patient signs when the clinic gives money back, on the paper of the cashier. Pure, so the words are tested.
// No name of a treatment on it. Not for money that a paylater or voucher provider sends back: the clinic hands nothing over then.
import type { Refund } from "../../../modules/cashier/refunds/refunds";
import { byWhom } from "../kasir/steps";
import { PAY } from "./refund-model";

export const hasProof = (f: Pick<Refund, "state" | "destination" | "paid_method">) =>
  f.state === "paid" && f.destination === "cash" && (f.paid_method === "cash" || f.paid_method === "transfer" || f.paid_method === "split");
const BLANK = "\u200b"; // room for the signature: an empty line would be drawn as a rule
export function refundProofLines(f: Refund, o: { clinic: string; branch: string; when: (iso: string) => string; rp: (n: number) => string }): string[] {
  const money = f.money ?? f.amount;
  const cash = f.cash ?? 0;
  return [o.clinic, o.branch, "", "Bukti Pengembalian Uang", [f.patient?.name, f.patient?.mrn].filter(Boolean).join(" · "),
    f.invoice ? `Tagihan ${f.invoice}` : "Pencairan saldo", o.when(f.paid_at!), "",
    ...(f.paid_method === "split" ? [`Tunai  ${o.rp(cash)}`, `Transfer  ${o.rp(money - cash)}`] : []),
    `Total dikembalikan  ${o.rp(money)}`,
    ...(f.paid_method === "split" ? [] : [`Cara: ${PAY[f.paid_method!]}`]),
    ...(f.paid_reference ? [`No. referensi: ${f.paid_reference}`] : []),
    ...(f.paid_by ? [`Dibayar oleh ${byWhom(f.paid_by)}`] : []),
    "", "Uang sudah diterima pasien:", BLANK, BLANK, BLANK, "", "Nama dan tanda tangan"].filter((l, i) => l !== "" || i > 0);
}
