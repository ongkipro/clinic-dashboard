// A compact list row with nothing to open (Mutasi's refunds, Neraca saldo): the shared Row's look without its link and chevron.
export const PlainRow = ({ title, subtitle, trailing, children }: { title: string; subtitle: string; trailing: string; children?: React.ReactNode }) => (
  <li className="flex min-h-13 min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2">
    <span className="grid min-w-0 flex-[1_1_10rem] gap-0.5">
      <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{title}</span>
      <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{subtitle}</span>
    </span>
    <span className="ml-auto text-sm font-medium tabular-nums">{trailing}</span>
    {children}
  </li>
);
