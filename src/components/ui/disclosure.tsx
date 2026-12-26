// A native <details> with a chevron that shows it opens. A <summary> laid out as flex loses the browser's own arrow, so "Selesai (6)"
// read as an empty heading. `heading` for a closed part of a page, `link` (default) for one in a card or row, `danger` for one that
// leads to a destructive action. Server component, no JavaScript.
import { cn } from "cn";
import { ChevronRight } from "lucide-react";

const TONE = {
  link: "text-sm font-medium text-primary",
  heading: "text-base font-semibold text-foreground",
  danger: "text-sm font-medium text-destructive",
} as const;

export function Disclosure({ summary, count, tone = "link", id, open, className, children }: {
  summary: React.ReactNode;
  count?: number;
  tone?: keyof typeof TONE;
  id?: string;
  open?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <details id={id} open={open} data-slot="disclosure" className={cn("min-w-0 [&[open]>summary>svg]:rotate-90", id && "scroll-mt-20", className)}>
      <summary className={cn("flex min-h-[var(--target)] w-fit max-w-full cursor-pointer list-none items-center gap-1.5 rounded-md pr-2 hover:underline [&::-webkit-details-marker]:hidden", TONE[tone])}>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 transition-transform duration-[var(--dur-press)] motion-reduce:transition-none" />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {summary}
          {count !== undefined && <span className="font-normal tabular-nums text-muted-foreground">{` (${count})`}</span>}
        </span>
      </summary>
      {children}
    </details>
  );
}
