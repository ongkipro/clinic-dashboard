// Server-safe segmented link tabs (DESIGN.md + design/admin-contract.json).
// Gives URL-driven filter bars and sub-navigation an unmistakable active state
// without hydrating unnecessary client JavaScript.
import { cn } from "cn";
import Link from "next/link";

// Phones: one horizontally scrolling row instead of a track that wraps to two or three rows (H-06a; lead stages, jadwal status,
// pesan filters, kasir/komisi segments). Each chip keeps its 44 px height and its width; the page itself never scrolls sideways.
// Every chip is at least var(--target) wide (DEC-168: 44 px compact or coarse, 36 px on a fine pointer from 768 px), so a short
// label ("PO") is never a narrower target than the rule (GAP-14 NFR-4 sweep).
const PHONE_ROW = "max-[699px]:w-full max-[699px]:flex-nowrap max-[699px]:overflow-x-auto max-[699px]:*:shrink-0";

export type LinkTabItem = {
  label: string;
  href: string;
  active?: boolean;
  count?: number;
};

export function LinkTabs({
  label,
  items,
  ariaCurrent = "page",
  variant = "segmented",
  as,
  className,
}: {
  label: string;
  items: readonly LinkTabItem[];
  ariaCurrent?: "page" | "true";
  variant?: "segmented" | "pills";
  as?: "div" | "nav";
  className?: string;
}) {
  if (items.length === 0) return null;
  if (variant === "pills") {
    const Root = as ?? "nav";
    return (
      <Root
        aria-label={label}
        role={Root === "div" ? "group" : undefined}
        className={cn("flex min-w-0 flex-wrap items-center gap-1.5", PHONE_ROW, className)}
      >
        {items.map((item) => (
          <Link
            key={`${item.href}|${item.label}`}
            href={item.href}
            prefetch={false}
            aria-current={item.active ? ariaCurrent : undefined}
            className={cn(
              "inline-flex h-8 max-md:min-h-[44px] min-w-[var(--target)] items-center justify-center gap-1.5 rounded-lg border px-3 text-sm font-medium no-underline transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              item.active
                ? "border-primary/30 bg-accent font-semibold text-accent-foreground shadow-xs"
                : "border-border bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            {item.label}
            {typeof item.count === "number" && (
              <span className="tabular text-xs">({item.count})</span>
            )}
          </Link>
        ))}
      </Root>
    );
  }
  const Root = as ?? "div";
  return (
    <Root
      role={Root === "div" ? "group" : undefined}
      aria-label={label}
      className={cn(
        "inline-flex max-w-full min-w-0 flex-wrap items-center gap-1 justify-self-start rounded-lg border border-border bg-muted/80 p-1",
        PHONE_ROW,
        className,
      )}
    >
      {items.map((item) => (
        <Link
          key={`${item.href}|${item.label}`}
          href={item.href}
          prefetch={false}
          aria-current={item.active ? ariaCurrent : undefined}
          className={cn(
            "inline-flex h-8 max-md:min-h-[44px] min-w-[var(--target)] items-center justify-center gap-1.5 rounded-md px-3 text-sm no-underline transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            item.active
              ? "bg-background font-semibold text-foreground shadow-xs"
              : "font-medium text-muted-foreground hover:bg-background/50 hover:text-foreground",
          )}
        >
          {item.label}
          {typeof item.count === "number" && (
            <span className="tabular text-xs">({item.count})</span>
          )}
        </Link>
      ))}
    </Root>
  );
}
