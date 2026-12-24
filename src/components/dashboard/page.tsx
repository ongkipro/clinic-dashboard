// Dashboard frame (UX-20, UX-21, UX-22, UX-35, UX-36, UX-57, UX-60): the page root, the one compact header and the grid of cards that
// every role's summary shares. Layout follows the CONTAINER in em, never the viewport: the shell sidebar and 200 % text both take
// width from it (WCAG 1.4.10). Server components. Screen states other than "ready" stay with ListPage (templates).
import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "../ui/button";
import { OwnTabsMenu, TabsLine } from "../templates/own-tabs";
import { TitleMark } from "../templates/title-tabs";
import type { LinkTabItem } from "../ui/link-tabs";

export function DashboardPage({ as: Root = "main", children }: { as?: "main" | "section" | "div"; children: React.ReactNode }) {
  return <Root data-slot="dashboard" className="@container mx-auto grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{children}</Root>;
}

export type HeaderAction = { label: string; href: string; icon: LucideIcon; download?: boolean };

// Title and one muted line, actions at the right of them (under them on a phone); below, on one line, the tabs of the sibling pages (the app
// layout provides them, title-tabs.tsx) and the page's own period, branch or view tabs, at the right of the first when both are there.
// Two tracks never stand one above the other (templates/own-tabs.tsx). The title's size follows the window, as PageTitle's, so opening the sidebar
// does not change it. A secondary action keeps its name for assistive tech when only its icon fits. One prominent action per view (UI-13).
export function DashboardHeader({ title, scope, tabs, actions = [], primary }: {
  title: string;
  scope?: React.ReactNode; // "Semua Cabang · Tanggal bayar dan tanggal layanan"
  tabs?: { label: string; items: readonly LinkTabItem[] };
  actions?: readonly HeaderAction[];
  primary?: { label: string; href: string };
}) {
  return (
    // on a low screen one line, as PageTitle (templates.tsx)
    <header data-slot="page-header" data-line="" className="group/head grid min-w-0 grid-cols-[minmax(0,1fr)] low:flex low:flex-wrap low:items-center low:gap-x-4 low:gap-y-2">
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-x-4 gap-y-3 low:contents">
        <div className="flex min-w-0 flex-[1_1_20rem] items-center gap-4 max-[699px]:flex-[1_1_16rem] @min-[40em]:min-h-[3.375rem] low:min-h-[2.25rem] low:basis-auto">
          <TitleMark />
          <div className="grid min-w-0 flex-1 gap-0.5">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <h1 className="m-0 min-w-0 text-2xl font-bold leading-8 tracking-[-0.02em] text-foreground [overflow-wrap:anywhere] max-[699px]:text-xl max-[699px]:leading-7">{title}</h1>
              <OwnTabsMenu tabs={tabs} />
            </div>
            {scope && <div data-slot="page-subtitle" className="low:hidden min-w-0 max-w-[65ch] text-pretty text-sm text-muted-foreground [overflow-wrap:anywhere]">{scope}</div>}
          </div>
        </div>
        {(primary || actions.length > 0) && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 low:order-2 low:ml-auto print:hidden">
            {actions.map(({ label, href, icon: Icon, download }) => {
              const cls = cn(buttonVariants({ variant: "outline" }), "no-underline max-md:min-w-[44px] @max-[44em]:px-2.5");
              const body = <><Icon aria-hidden="true" className="size-4" /><span className="@max-[44em]:sr-only">{label}</span></>;
              return download ? <a key={href} href={href} className={cls}>{body}</a> : <Link key={href} href={href} className={cls}>{body}</Link>;
            })}
            {primary && <div data-slot="page-primary" className="grid min-w-0"><Link href={primary.href} className={cn(buttonVariants({ variant: "default" }), "no-underline")}>{primary.label}</Link></div>}
          </div>
        )}
      </div>
      <TabsLine tabs={tabs} />
    </header>
  );
}

// The arrangement of a home (ADAPTIVE.md 4.1): twelfths of the page, per step of the page's own width (t2 to t6, tokens.css). More room gives
// another column, less room takes one away. Under t2, and on a phone, the cells stand one below the other. DOM order is reading order.
export type Cols = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
export type Span = { t2?: Cols; t3: Cols; t4?: Cols; t5?: Cols; t6?: Cols }; // t2 is 12 when absent; a missing wider step keeps the one before
// Literal classes: Tailwind reads the source text.
const SPAN = {
  t2: { 2: "@t2/page:col-span-2", 3: "@t2/page:col-span-3", 4: "@t2/page:col-span-4", 5: "@t2/page:col-span-5", 6: "@t2/page:col-span-6", 7: "@t2/page:col-span-7", 8: "@t2/page:col-span-8", 9: "@t2/page:col-span-9", 10: "@t2/page:col-span-10", 11: "@t2/page:col-span-11", 12: "@t2/page:col-span-12" },
  t3: { 2: "@t3/page:col-span-2", 3: "@t3/page:col-span-3", 4: "@t3/page:col-span-4", 5: "@t3/page:col-span-5", 6: "@t3/page:col-span-6", 7: "@t3/page:col-span-7", 8: "@t3/page:col-span-8", 9: "@t3/page:col-span-9", 10: "@t3/page:col-span-10", 11: "@t3/page:col-span-11", 12: "@t3/page:col-span-12" },
  t4: { 2: "@t4/page:col-span-2", 3: "@t4/page:col-span-3", 4: "@t4/page:col-span-4", 5: "@t4/page:col-span-5", 6: "@t4/page:col-span-6", 7: "@t4/page:col-span-7", 8: "@t4/page:col-span-8", 9: "@t4/page:col-span-9", 10: "@t4/page:col-span-10", 11: "@t4/page:col-span-11", 12: "@t4/page:col-span-12" },
  t5: { 2: "@t5/page:col-span-2", 3: "@t5/page:col-span-3", 4: "@t5/page:col-span-4", 5: "@t5/page:col-span-5", 6: "@t5/page:col-span-6", 7: "@t5/page:col-span-7", 8: "@t5/page:col-span-8", 9: "@t5/page:col-span-9", 10: "@t5/page:col-span-10", 11: "@t5/page:col-span-11", 12: "@t5/page:col-span-12" },
  t6: { 2: "@t6/page:col-span-2", 3: "@t6/page:col-span-3", 4: "@t6/page:col-span-4", 5: "@t6/page:col-span-5", 6: "@t6/page:col-span-6", 7: "@t6/page:col-span-7", 8: "@t6/page:col-span-8", 9: "@t6/page:col-span-9", 10: "@t6/page:col-span-10", 11: "@t6/page:col-span-11", 12: "@t6/page:col-span-12" },
} as const satisfies Record<string, Record<Cols, string>>;
const STEPS = ["t2", "t3", "t4", "t5", "t6"] as const;
const full = (s: Span): Required<Span> => {
  const t4 = s.t4 ?? s.t3, t5 = s.t5 ?? t4;
  return { t2: s.t2 ?? 12, t3: s.t3, t4, t5, t6: s.t6 ?? t5 };
};

// The spans for the blocks a page really has: where a missing block leaves a row short, the last block of that row fills it.
export function fillRows<T extends { span: Span }>(cells: readonly T[]): (T & { span: Required<Span> })[] {
  const out = cells.map((c) => ({ ...c, span: full(c.span) }));
  for (const t of STEPS) {
    let used = 0;
    out.forEach((c, i) => {
      used += c.span[t];
      const next = out[i + 1]?.span[t];
      if (next !== undefined && used + next <= 12) return;
      c.span[t] = (c.span[t] + 12 - used) as Cols;
      used = 0;
    });
  }
  return out;
}

// The padding of a card follows the page here, not the card: cards of one row have different widths and their titles stand on one line.
export function DashboardGrid({ children }: { children: React.ReactNode }) {
  return <div data-slot="dashboard-grid" className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-stretch gap-4 @t2/page:grid-cols-12 @t2/page:[&_section]:[--card-pad:1rem] @t4/page:[&_section]:[--card-pad:1.5rem]">{children}</div>;
}

// The steps where the cards of one cell stand two beside each other; else one above the other. An odd last card, or the only one, fills its row.
const PAIR = {
  t2: "@t2/page:@max-t3/page:grid-cols-2 @t2/page:@max-t3/page:[&>:last-child:nth-child(odd)]:col-span-2",
  "t2-t4": "@t2/page:@max-t5/page:grid-cols-2 @t2/page:@max-t5/page:[&>:last-child:nth-child(odd)]:col-span-2",
  "t3-t4": "@t3/page:@max-t5/page:grid-cols-2 @t3/page:@max-t5/page:[&>:last-child:nth-child(odd)]:col-span-2",
  all: "@t2/page:grid-cols-2 @t2/page:[&>:last-child:nth-child(odd)]:col-span-2",
} as const;
// Two twelfths of the widest page are one figure card wide, not two.
const STACKED = "@t6/page:[&_[role=group]]:grid-cols-[minmax(0,1fr)]";
export type CellLayout = { span: Span; pair?: keyof typeof PAIR; figures?: boolean; start?: boolean }; // start: cards end with their own content (a form beside long lists), not at the lower edge of the row; figures: a KpiGrid; it ends at the lower edge of its row, and only the space under the values grows
export function DashboardCell({ span, pair, figures, start, children }: CellLayout & { children: React.ReactNode }) {
  const s = full(span);
  return (
    <div data-slot="dashboard-cell" data-span={STEPS.map((t) => s[t]).join(" ")}
      className={cn("@container grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4", STEPS.map((t) => SPAN[t][s[t]]), start && "content-start", pair && PAIR[pair], figures && ["[&_[role=group]]:auto-rows-[min-content_min-content_auto]", s.t6 === 2 && STACKED])}>
      {children}
    </div>
  );
}
