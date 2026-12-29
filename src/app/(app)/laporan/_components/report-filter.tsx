// The one toolbar of a report (UX-38): the period (its presets include Bulan ini and Bulan lalu) and, for a role that sees more than one
// branch, the branch. The period is a GET form that carries the branch; the branch menu keeps the period.
import { BranchSelect } from "../../../../components/shell/branch-select";
import { Button } from "../../../../components/ui/button";
import { FormDateRangePicker } from "../../../../components/ui/form-date-range";
import { PeriodNotice } from "../../../../components/ui/period-notice";

export type ReportFilterProps = {
  path: string;
  from: string;
  to: string;
  max: string;
  branches?: readonly { id: string; name: string }[]; // absent for a role bound to its own branch
  branchId: string | null; // null = Semua Cabang
  note?: React.ReactNode; // at the right: when the figures were read; the applied period only on paper, the picker says it on the screen
  carry?: Record<string, string>; // what the period form takes along beside the branch
  refused?: boolean; // the page shows no figures and says itself why, so nothing here says what is shown
  keep?: Record<string, string>; // the period in the address, for the branch menu; empty for the default period
};

export function ReportFilter({ path, from, to, max, branches, branchId, keep, carry, note, refused }: ReportFilterProps) {
  const controls = (
    <div data-slot="toolbar" className="flex min-w-0 flex-wrap items-center gap-2 print:hidden">
      {/* the key: the branch menu and Hapus Filter are soft navigations, and the picker keeps its first dates; with the branch in it, dates
          picked but not applied do not stay above figures of the old period */}
      <form key={`${from}|${to}|${branchId ?? ""}`} method="get" action={path} aria-label="Pilih periode laporan" className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        {branchId && <input type="hidden" name="cabang" value={branchId} />}
        {Object.entries(carry ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <label className="w-64 max-w-full">
          <span className="sr-only">Periode</span>
          <FormDateRangePicker defaultFrom={from} defaultTo={to} max={max} className="text-sm" />
        </label>
        <Button type="submit" variant="outline" size="sm">Terapkan</Button>
      </form>
      {/* `all`: a report can always show every branch, so the header's branch is never the only choice */}
      {branches && <BranchSelect all ctx={{ b: "" }} branches={branches} active={branchId ?? ""} path={path} keep={keep} />}
      {!refused && <PeriodNotice from={from} to={to} />}
    </div>
  );
  // the period stays on paper, the controls do not
  return note ? <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">{controls}<p className="m-0 text-xs tabular-nums text-muted-foreground">{note}</p></div> : controls;
}
