// The warnings of a commission rule (RULEBOOK 70): said beside the rule, never in the way of saving it.
import { TriangleAlert } from "lucide-react";
import { CAUTION, cautions } from "../../../modules/commission/cautions";
import type { RuleCautions } from "../../../modules/commission/commission";

export function CautionList({ rule, lists }: { rule: Parameters<typeof cautions>[0]; lists: RuleCautions }) {
  const found = cautions(rule, lists);
  if (found.length === 0) return null;
  return (
    <ul aria-label="Perlu diperhatikan" className="m-0 grid min-w-0 list-none gap-1.5 p-0 text-sm font-medium text-warning [overflow-wrap:anywhere]">
      {found.map((c) => <li key={c} className="flex min-w-0 items-start gap-2"><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{CAUTION[c]}</li>)}
    </ul>
  );
}
