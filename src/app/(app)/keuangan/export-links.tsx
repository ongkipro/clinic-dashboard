// The CSV links of the sub-ledgers and transaction sets, in groups: the export hub (Ekspor Keuangan) and the Ekspor sheet of Piutang &
// Kewajiban Layanan show the same ones. A plain <a>, never next/link (the route writes an audit row, so nothing may prefetch it), and without
// `download`: the route answers with an attachment, and when it refuses it can bring the reader back to a page that says why.
import { Download } from "lucide-react";
import type { ExportKind } from "../../../modules/accounting/subledgers/subledgers";
import { EXPORT_GROUPS, exportLabel } from "./ekspor/model";

export function ExportLinks({ href, skip = [] }: { href: (k: ExportKind) => string; skip?: ExportKind[] }) {
  return (
    <div className="@container min-w-0">
      <div className="min-w-0 gap-8 @min-[34em]:columns-2">
        {EXPORT_GROUPS.map((g) => (
          <section key={g.label} aria-label={g.label} className="mb-5 grid min-w-0 content-start break-inside-avoid last:mb-0">
            <h3 className="m-0 pb-1 text-xs font-medium text-muted-foreground">{g.label}</h3>
            <ul className="m-0 grid list-none divide-y divide-border border-y border-border p-0">
              {g.kinds.filter((k) => !skip.includes(k)).map((k) => (
                <li key={k}>
                  <a href={href(k)} className="flex min-h-10 min-w-0 items-center justify-between gap-3 py-2 text-sm font-medium text-foreground no-underline hover:underline max-md:min-h-[44px] pointer-coarse:min-h-[44px]">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{exportLabel(k)}</span><Download aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
