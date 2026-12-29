// The Harga Cabang tab shown on Katalog and Master Layanan item pages (UX-25, PR-42, T-035): the price
// today per branch and the next scheduled change, with a link to the editor (Owner) or the read view.
import Link from "next/link";
import { Button } from "../../../../components/ui/button";
import type { BranchSummary, PriceBranch } from "../../../../modules/catalog/prices/prices";
import { rupiah } from "../labels";
import { Facts } from "../../../../components/templates/facts";

export type BranchPrices = { branches: PriceBranch[]; summary: BranchSummary[] };

export function BranchPriceTab({ itemId, prices, canEdit }: { itemId: string; prices: BranchPrices; canEdit: boolean }) {
  const day = (d: Date, tz: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: tz }).format(d);
  return (
    <div className="grid min-w-0 gap-3">
      <Facts rows={prices.branches.map((b) => {
        const s = prices.summary.find((x) => x.branchId === b.id)!;
        return [b.name, `${rupiah(s.now)}${s.overridden ? " (harga khusus)" : " (ikut harga normal)"}${s.next ? `, mulai ${day(s.next.effectiveFrom, b.timezone)}: ${s.next.price === null ? "harga normal" : rupiah(s.next.price)}` : ""}`];
      })} />
      <Button asChild variant="outline" size="sm" className="justify-self-start">
        <Link href={`/katalog/harga-cabang/${itemId}`} className="no-underline">{canEdit ? "Atur Harga Cabang" : "Lihat Harga Cabang"}</Link>
      </Button>
    </div>
  );
}
