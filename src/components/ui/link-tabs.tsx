// Server-safe segmented link tabs (DESIGN.md + design/admin-contract.json).
// Gives URL-driven filter bars and sub-navigation an unmistakable active state
// without hydrating unnecessary client JavaScript.
import { cn } from "cn";
import Link from "next/link";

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
        className={cn("flex min-w-0 flex-wrap items-center gap-1.5", className)}
      >
        {items.map((item) => (
          <Link
            key={`${item.href}|${item.label}`}
            href={item.href}
            prefetch={false}
            aria-current={item.active ? ariaCurrent : undefined}
            className={cn(
              "inline-flex h-8 max-md:min-h-[40px] items-center gap-1.5 rounded-lg border px-3 text-sm font-medium no-underline transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              item.active
                ? "border-primary/30 bg-accent font-semibold text-accent-foreground shadow-xs"
                : "border-border bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            {item.label}
            {typeof item.count === "number" && (
              <span className="tabular text-xs opacity-80">({item.count})</span>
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
            "inline-flex h-8 max-md:min-h-[40px] items-center gap-1.5 rounded-md px-3 text-sm no-underline transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            item.active
              ? "bg-background font-semibold text-foreground shadow-xs"
              : "font-medium text-muted-foreground hover:bg-background/50 hover:text-foreground",
          )}
        >
          {item.label}
          {typeof item.count === "number" && (
            <span className="tabular text-xs opacity-75">({item.count})</span>
          )}
        </Link>
      ))}
    </Root>
  );
}
