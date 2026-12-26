// Riwayat Tanda on the item page (N08, STOCK-12).
import type { ItemDetail } from "../../../../modules/inventory/stock";
import { dayOf } from "../labels";

const MARK_LABEL = { toxin: "Toksin", high_value: "Nilai tinggi" } as const;
/** Who set or removed 'toksin' and 'nilai tinggi', newest first, with the reason (STOCK-12). */
export function MarkHistory({ marks }: { marks: ItemDetail["marks"] }) {
  return (
    <ul aria-label="Riwayat tanda" className="m-0 grid min-w-0 list-none gap-3 p-0">
      {marks.map((m) => (
        <li key={`${m.mark}${m.at}`} className="grid min-w-0 gap-0.5 text-sm [overflow-wrap:anywhere]">
          <span>{`${MARK_LABEL[m.mark]} ${m.active ? "dipasang" : "dicabut"}`}</span>
          <span className="text-xs text-muted-foreground">{[m.by_name, dayOf(m.at), m.reason].filter(Boolean).join(" · ")}</span>
        </li>
      ))}
    </ul>
  );
}
