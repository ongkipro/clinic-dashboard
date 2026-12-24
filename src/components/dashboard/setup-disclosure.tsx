// "Persiapan klinik" as one closed line (GAP-17). A native <details>: it opens by keyboard and without JavaScript. Opened, each group
// (a clinic-wide subject, or one branch) is named once and lists only what is missing there. An item without `href` is another role's work.
import { ChevronDown, ChevronRight, ListChecks } from "lucide-react";
import Link from "next/link";

export type SetupGroup = { title: string; items: readonly { key: string; text: string; href?: string }[] };

export function SetupDisclosure({ title = "Persiapan klinik", groups }: { title?: string; groups: readonly SetupGroup[] }) {
  const shown = groups.filter((g) => g.items.length > 0);
  const n = shown.reduce((s, g) => s + g.items.length, 0);
  if (n === 0) return null;
  return (
    <section aria-labelledby="persiapan" data-setup="" className="min-w-0">
      <details className="group min-w-0 rounded-[var(--radius-group)] border border-border bg-card">
        <summary className="flex min-h-[44px] cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 rounded-[var(--radius-group)] px-4 py-2 hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <ListChecks aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <h2 id="persiapan" className="m-0 min-w-0 flex-[1_1_8em] text-sm font-normal text-foreground"><span className="font-semibold">{title}:</span> {n} hal belum lengkap</h2>
          {/* the native open state is what assistive tech reads; the word is for sighted users */}
          <span aria-hidden="true" className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground">
            <span className="group-open:hidden">Buka</span><span className="hidden group-open:inline">Tutup</span>
            <ChevronDown className="size-4 group-open:rotate-180" />
          </span>
        </summary>
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,18em),1fr))] gap-x-6 gap-y-3 border-t border-border px-4 py-3">
          {shown.map((g) => (
            <div key={g.title} className="min-w-0">
              <h3 className="m-0 text-xs font-semibold text-muted-foreground [overflow-wrap:anywhere]">{g.title}</h3>
              <ul aria-label={g.title} className="m-0 grid list-none divide-y divide-border p-0">
                {g.items.map((i) => (
                  <li key={i.key} data-setup-item={i.key} className="min-w-0">
                    {i.href ? (
                      <Link href={i.href} className="flex min-h-[44px] min-w-0 flex-wrap items-center justify-between gap-x-3 py-1 text-sm text-foreground no-underline hover:underline">
                        <span className="min-w-0 flex-[1_1_12em]">{i.text}</span>
                        <span className="inline-flex shrink-0 items-center gap-1 font-medium text-primary">Lengkapi<span className="sr-only">, {g.title}</span><ChevronRight aria-hidden="true" className="size-4" /></span>
                      </Link>
                    ) : <p className="m-0 flex min-h-[44px] items-center py-1 text-sm">{i.text}</p>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}
