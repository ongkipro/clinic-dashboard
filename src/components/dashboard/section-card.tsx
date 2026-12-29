// The one card shell of a dashboard (chart, table, bars, short lists), as Volum's: title, one muted line, an optional outline button top
// right, content. --card-pad is its padding, so a table inside can run to the card's edges (table-card.tsx).
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "../ui/button";

export type SectionCardProps = { id: string; title: string; description?: string; link?: { label: string; href: string; quiet?: boolean; prefetch?: false }; // quiet: words without a frame, beside a title in a narrow column; prefetch={false}: opening it is logged
  className?: string; children: React.ReactNode };

export function SectionCard({ id, title, description, link, className, children }: SectionCardProps) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className={cn("@container flex h-full min-w-0 scroll-mt-20 flex-col gap-4 rounded-[var(--radius-group)] border border-border bg-card p-(--card-pad) [--card-pad:1rem] @min-[40em]:[--card-pad:1.5rem]", className)}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="grid min-w-0 flex-[1_1_8em] gap-0.5">
          <h2 id={`${id}-h`} className="m-0 text-base font-semibold leading-6 text-foreground [overflow-wrap:anywhere]">{title}</h2>
          {description && <p className="m-0 max-w-[65ch] text-pretty text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{description}</p>}
        </div>
        {link && (
          <Link href={link.href} prefetch={link.prefetch} className={link.quiet ? cn(buttonVariants({ variant: "link", size: "sm" }), "gap-0.5 px-0 has-[>svg]:px-0") : cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1 no-underline")}>
            {link.label}<ChevronRight aria-hidden="true" className="size-4" />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

// Empty or explanatory text inside a card.
export function CardNote({ children }: { children: React.ReactNode }) {
  return <p role="status" className="m-0 max-w-[65ch] text-pretty text-sm text-muted-foreground [overflow-wrap:anywhere]">{children}</p>;
}

// The rows of a list beyond the ones shown at once: they open in place (native details: keyboard, no JavaScript), so one long list never
// stretches the card beside it. `n` = how many rows are inside.
export function ShowMore({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <details className="group min-w-0">
      <summary className="inline-flex min-h-8 cursor-pointer items-center text-sm font-medium text-primary max-md:min-h-[44px] pointer-coarse:min-h-[44px]">
        <span className="group-open:hidden">{`Tampilkan ${n.toLocaleString("id-ID")} lainnya`}</span><span className="hidden group-open:inline">Tampilkan lebih sedikit</span>
      </summary>
      {children}
    </details>
  );
}

// What the page cannot answer yet, in one quiet line at the end instead of an empty card per figure.
export function UnavailableLine({ items }: { items: readonly { label: string; reason?: string }[] }) {
  if (items.length === 0) return null;
  return (
    <p role="status" data-kpi="unavailable" className="m-0 max-w-[65ch] text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
      <span className="font-semibold">Belum tersedia:</span> {items.map((i) => (i.reason ? `${i.label} (${i.reason})` : i.label)).join("; ")}.
    </p>
  );
}
