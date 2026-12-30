// Link tabs in Volum's two shapes, both URL-driven: `segmented` (a pale track whose one white chip slides to the current tab) for the parts
// of a page, `pills` (white chips, the chosen one in the soft accent with a check) for a filter in a toolbar. The chip and the fill answer
// the press at once, before the page is there (data-pressed, components/shell/going.tsx). The links are plain; tab-row.tsx keeps the active one in
// view on a phone.
import { cn } from "cn";
import { Check } from "lucide-react";
import Link from "next/link";
import { TabMenu } from "../dashboard/tab-menu";
import { TabRow } from "./tab-row";

// The track is as wide as its tabs and always one row. One that does not fit becomes a button with a menu from 700 px (tab-menu.tsx, UX-4),
// on a phone it scrolls inside itself (H-06a). Pills wrap from 700 px. Each chip keeps its 44 px height and its width; the page itself never scrolls sideways.
// Every chip is at least var(--target) wide (DEC-168: 44 px compact or coarse, 36 px on a fine pointer from 768 px), so a short
// label ("PO") is never a narrower target than the rule (GAP-14 NFR-4 sweep).
const FOCUS = "focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring";
// The link fills the track's height (36 px, 44 by touch, more with larger text: the padding is in rem) and the chip (.chip-track in
// styles/layer.css) stands 3 px inside it, so the target is never the smaller chip. The focus ring is drawn inside: the track clips what
// stands outside. The colour of a label is the track's; the layer gives the current one its ink.
const TAB = `chip-item inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium whitespace-nowrap no-underline transition-colors duration-[var(--dur-press)] active:duration-0 before:absolute before:inset-y-[3px] before:inset-x-0 before:-z-10 before:rounded-[7px] ${FOCUS} focus-visible:-outline-offset-2`;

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
  menu,
  fold = true,
  className,
}: {
  label: string;
  items: readonly LinkTabItem[];
  ariaCurrent?: "page" | "true";
  variant?: "segmented" | "pills";
  as?: "div" | "nav";
  /** Sibling pages: the area they share, before the chosen one on the button of a folded track; their counts are of work that waits. */
  menu?: string;
  fold?: boolean;
  className?: string;
}) {
  if (items.length === 0) return null;
  const pills = variant === "pills";
  const Root = as ?? (pills ? "nav" : "div");
  return (
    <TabRow
      as={Root}
      track={!pills}
      fold={pills || !fold ? undefined : <TabMenu label={menu ?? label} items={items} named waits={Boolean(menu)} />}
      current={`${items.length}|${items.find((i) => i.active)?.href}`}
      role={Root === "div" ? "group" : undefined}
      aria-label={label}
      className={cn(
        pills
          ? "flex min-w-0 flex-wrap items-center gap-2"
          : "chip-track inline-flex w-fit max-w-full min-w-0 items-center justify-self-start rounded-lg bg-muted px-[3px] text-muted-foreground [--chip-gap:3px]",
        className,
      )}
    >
      {items.map((item) => (
        <Link
          key={`${item.href}|${item.label}`}
          href={item.href}
          prefetch={false}
          aria-current={item.active ? ariaCurrent : undefined}
          className={pills
            ? cn(
              "press inline-flex min-h-8 max-md:min-h-[44px] pointer-coarse:min-h-[44px] min-w-[var(--target)] items-center justify-center gap-1.5 rounded-md border px-3 text-sm font-medium no-underline active:bg-pressed forced-colors:aria-[current]:outline-2",
              FOCUS,
              "focus-visible:outline-offset-2",
              item.active ? "border-transparent bg-tint-select text-tint-ink hover:bg-tint-select-hover" : "border-border bg-background text-foreground shadow-xs hover:bg-accent",
            )
            : cn(TAB, !item.active && "hover:text-foreground [&:active:not([data-pressed])]:before:bg-pressed")}
        >
          {pills && item.active && <Check aria-hidden="true" className="-ml-1 size-4 shrink-0" />}
          {item.label}
          {typeof item.count === "number" && <span className="tabular text-xs font-normal">({item.count})</span>}
        </Link>
      ))}
    </TabRow>
  );
}
