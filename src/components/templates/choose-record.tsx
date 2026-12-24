// The place of the record beside a list that has none open (ListRecord), as "Pilih percakapan" of Pesan. Only drawn beside a list with something
// to choose, from tier t4 of the page. `children`: what the page already knows about the whole list (counts per kind), under it.
import { StateTile } from "../ui/state-tile";

export function ChooseRecord({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <div data-slot="choose-record" className="[display:var(--choose)] min-w-0 grid-cols-[minmax(0,1fr)] gap-4 print:hidden">
      <div className="grid min-h-[22rem] min-w-0 content-center justify-items-center gap-3 rounded-[var(--radius-group)] border border-border bg-card p-6 text-center">
        <StateTile of="empty" />
        <h2 className="m-0 text-xl font-semibold text-foreground [overflow-wrap:anywhere]">{title}</h2>
        <p className="m-0 max-w-sm text-sm text-balance text-muted-foreground [overflow-wrap:anywhere]">{text}</p>
      </div>
      {children}
    </div>
  );
}
