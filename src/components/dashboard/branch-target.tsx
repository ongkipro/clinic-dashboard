// Target cabang on Ringkasan Cabang and Ringkasan Owner (q-market-6): sales of the month against the owner's amount, what is left, and how much that is per day the
// branch is still open. Branches stand by name, never by result. It is not shown at Kasir, Pendampingan or Pemeriksaan: a target must not press anyone to sell a
// treatment a doctor did not advise.
import { SALES_BASIS, targetShare, targetWords } from "../../modules/commission/targets/branch-words";
import type { BranchTargets } from "../../modules/commission/targets/targets";
import { cn } from "cn";
import { SectionCard } from "./section-card";

const nf = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
const rp = (n: number) => `${n < 0 ? "−" : ""}Rp${nf.format(Math.abs(n))}`;
const month = (m: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));

export function BranchTargetCard({ data, one = false }: { data: BranchTargets | null | undefined; /** the page is about one branch: its name stands in the header already */ one?: boolean }) {
  if (!data || data.rows.length === 0) return null;
  return (
    <SectionCard id="target-cabang" title={`Target penjualan ${month(data.month)}`} description={`${SALES_BASIS}. Refund dan pembatalan menguranginya.`}
      link={{ label: data.can_set ? "Atur Target" : "Target & Scorecard", href: "/staf/target" }}>
      <ul aria-label="Target cabang" className={cn("m-0 grid min-w-0 list-none gap-x-8 gap-y-4 p-0", data.rows.length > 1 && "@min-[44em]:grid-cols-2")}>
        {data.rows.map((t) => {
          const share = targetShare(t);
          return (
            <li key={t.branch_id} data-branch-target={t.branch_id} className="grid min-w-0 content-start gap-1.5">
              <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{one ? "Penjualan bulan ini" : t.target === null ? `Penjualan ${t.name}` : t.name}</span>
                <span className="tabular"><span className="font-semibold">{rp(t.actual)}</span>{t.target !== null && <span className="text-muted-foreground">{` dari ${rp(t.target)}`}</span>}</span>
              </div>
              {share !== null && (
                <span role="img" aria-label={`${share}% dari target`} className="block h-2 overflow-hidden rounded-full bg-muted">
                  {share > 0 && <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(2, share)}%` }} />}
                </span>
              )}
              <span className="tabular text-xs text-muted-foreground [overflow-wrap:anywhere]">{targetWords(t, data.over)}{share !== null && share < 100 ? `. Baru ${share}%.` : "."}</span>
            </li>
          );
        })}
      </ul>
    </SectionCard>
  );
}
