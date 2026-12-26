// The toolbar of Rekonsiliasi, Ringkasan Keuangan and Ekspor (UX4C-06), in a row of its own under the page head or in the toolbar row of a list, never on the title line (it would push the tabs down): the branch (for a page that can
// show every branch), Bulan ini or Bulan lalu, or a range. A link or the GET form sets ?dari / ?sampai / ?cabang and keeps the others.
import { TabMenu } from "../../../components/dashboard/tab-menu";
import { BranchSelect } from "../../../components/shell/branch-select";
import { buttonVariants } from "../../../components/ui/button";
import { FormDateRangePicker } from "../../../components/ui/form-date-range";
import { PeriodNotice } from "../../../components/ui/period-notice";
import { jakartaToday, lastMonth, monthToDate, type Period, periodHref } from "./period";

export function PeriodBar({ action, from, to, branches = [], branch = null, today = jakartaToday() }: Period & {
  action: string; branches?: readonly { id: string; name: string }[]; branch?: string | null; today?: string; // branch null = Semua Cabang
}) {
  const keep: Record<string, string> = branch ? { cabang: branch } : {};
  const chip = (label: string, p: Period) => ({ label, href: periodHref(action, p, keep), active: p.from === from && p.to === to });
  const months = [chip("Bulan ini", monthToDate(today)), chip("Bulan lalu", lastMonth(today))];
  return (
    <div data-slot="toolbar" className="flex min-w-0 flex-wrap items-center gap-2 print:hidden">
      <BranchSelect all ctx={{ b: "" }} branches={branches} active={branch ?? ""} path={action} keep={{ dari: from, sampai: to }} />
      {/* always one button: these pages have the tabs of their sisters above, and two tracks never stand one above the other (DECIDED-q-ux UX-4) */}
      <TabMenu named label="Periode" items={months} />
      <form method="get" action={action} aria-label="Pilih periode" className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        {branch && <input type="hidden" name="cabang" value={branch} />}
        <label className="w-64 max-w-full">
          <span className="sr-only">Periode</span>
          <FormDateRangePicker key={`${from}:${to}`} defaultFrom={from} defaultTo={to} max={today} className="text-sm" />
        </label>
        <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>Terapkan</button>
      </form>
      <PeriodNotice from={from} to={to} />
    </div>
  );
}
