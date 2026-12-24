// The toolbar of Rekonsiliasi, Ringkasan Keuangan and Ekspor (UX4C-06), in the page head or a toolbar row: the branch (for a page that can
// show every branch), Bulan ini, Bulan lalu, or a range. A link or the GET form sets ?dari / ?sampai / ?cabang and keeps the others.
import { TabMenu } from "../../../components/dashboard/tab-menu";
import { BranchSelect } from "../../../components/shell/branch-select";
import { buttonVariants } from "../../../components/ui/button";
import { FormDateRangePicker } from "../../../components/ui/form-date";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { jakartaToday, lastMonth, monthToDate, type Period, periodHref } from "./period";

export function PeriodBar({ action, from, to, branches = [], branch = null, today = jakartaToday(), head = false }: Period & {
  action: string; head?: boolean; branches?: readonly { id: string; name: string }[]; branch?: string | null; today?: string; // branch null = Semua Cabang
  // head: beside a title that also has the tabs of the sibling pages. Where the bar goes under the title, Bulan ini / Bulan lalu fold into
  // one button, so two tracks never stand one above the other (DESIGN.md, Tabs).
}) {
  const keep: Record<string, string> = branch ? { cabang: branch } : {};
  const chip = (label: string, p: Period) => ({ label, href: periodHref(action, p, keep), active: p.from === from && p.to === to });
  const months = [chip("Bulan ini", monthToDate(today)), chip("Bulan lalu", lastMonth(today))];
  return (
    <div data-slot="toolbar" className="flex min-w-0 flex-wrap items-center gap-2 print:hidden">
      <BranchSelect all ctx={{ b: "" }} branches={branches} active={branch ?? ""} path={action} keep={{ dari: from, sampai: to }} />
      <LinkTabs label="Periode" ariaCurrent="true" items={months} className={head ? "@max-[74em]:hidden" : undefined} />
      {head && <TabMenu label="Periode" items={months} className="hidden @max-[74em]:inline-flex" />}
      <form method="get" action={action} aria-label="Pilih periode" className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        {branch && <input type="hidden" name="cabang" value={branch} />}
        <label className="w-64 max-w-full">
          <span className="sr-only">Periode</span>
          <FormDateRangePicker key={`${from}:${to}`} defaultFrom={from} defaultTo={to} max={today} className="text-sm" />
        </label>
        <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>Terapkan</button>
      </form>
    </div>
  );
}
