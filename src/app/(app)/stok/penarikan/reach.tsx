// What a recall touches (0558): it holds the batch in every branch of the clinic at once, so the form says where it lies before it is pressed.
import type { RecallReach } from "../../../../modules/inventory/recall";
import { date, qty } from "../labels";

const STATE: Record<RecallReach["branches"][number]["state"], string> = { active: "masih bisa dipakai", quarantined: "sedang ditahan", recalled: "sudah ditarik" };
/** "Menteng 5 pcs, masih bisa dipakai" */
export const branchLine = (b: RecallReach["branches"][number], unit: string) => `${b.branch} ${qty(b.quantity, unit)}, ${STATE[b.state]}`;

export function ReachNote({ reach, unit, here }: { reach?: RecallReach; unit: string; /** the batch itself: its branch and what is left there */ here: { branch: string; quantity: number } }) {
  const others = reach?.branches ?? [];
  const near = reach?.near ?? [];
  const text = "m-0 [overflow-wrap:anywhere]";
  return (
    <div className="grid min-w-0 gap-2 rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground">
      <p className={`${text} font-medium`}>Ditarik di semua cabang klinik sekaligus. Tidak bisa dibatalkan.</p>
      <ul aria-label="Cabang yang terkena" className="m-0 grid min-w-0 gap-1 pl-5">
        <li className={text}>{`${here.branch} ${qty(here.quantity, unit)}`}</li>
        {others.map((b) => <li key={b.branch} className={text}>{branchLine(b, unit)}</li>)}
      </ul>
      <p className={text}>{others.length > 0 ? "Apoteker dan Manajer cabang lain langsung diberi tahu. Batch ini juga tidak bisa diterima lagi." : "Cabang lain tidak punya batch ini, dan tidak bisa menerimanya lagi."}</p>
      {near.length > 0 && <p className={text}>{`Nomor sama, tanggal kedaluwarsa lain, tidak ikut ditarik: ${near.map((n) => `${n.branch} ${qty(n.quantity, unit)} (${date(n.expiry)})`).join(", ")}. Cocokkan dengan surat penarikan. Kalau termasuk, tarik juga batch itu.`}</p>}
    </div>
  );
}
