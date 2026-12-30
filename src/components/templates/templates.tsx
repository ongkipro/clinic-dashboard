// Page templates (NAV-4, NAV-5, NAV-7; 10 State Copy Patterns; Hybrid shadcn/ui Admin).
// Pages pass data and copy; the templates fix the shape. Server components, except where
// a slot is client.
import { cn } from "cn";
import { AlertCircle, ChevronRight, Download, History } from "lucide-react";
import Link from "next/link";
import { Children, isValidElement, useId } from "react";
import { ShowMore } from "../dashboard/section-card";
import { FILLED_LATER, NOT_USED } from "../shell/filled-later";
import { WhenOpen } from "../shell/not-open";
import { buttonVariants } from "../ui/button";
import { Card, CardContent, CardHeader } from "../ui/card";
import { HeaderAnchor, HeaderMenu, type HeaderLink } from "./header-menu";
import type { LinkTabItem } from "../ui/link-tabs";
import { StateTile } from "../ui/state-tile";
import { BlockedState, LoadingList, PermissionState, type Refusal } from "../ui/states";
import { StatusBadge, type StatusTone } from "../ui/status-badge";
import { type DataColumn, DataTable, Pager, type TableFrom } from "./data-table";
import { BackLink } from "./back-link";
import { TablePart } from "./table-part";
import { PageHeading, RecordLink } from "./list-record";

export { BackLink };
import { type OwnTabs, OwnTabsMenu, SecondTrack, TabsLine } from "./own-tabs";
import { ProductPicture } from "../photo";
import { PersonAvatar, PersonName } from "./person";
import { CARD_PAIRS, HEAD_ACTIONS, HEAD_BODY, HEAD_LINE, HEAD_SUB, HEAD_TITLE, PICKED, SIDE_PAIRS, SIDES_ONLY, STICKY_LIST } from "./tiers";
import { whole } from "./whole";
import { RecordMark, TitleMark } from "./title-tabs";

// art: a scene (components/art/scenes.tsx) in place of the icon, where DESIGN.md Illustration allows one.
export type ListState =
  | { kind: "loading" }
  | { kind: "empty"; message: string; action?: string; actionHref?: string; art?: React.ReactNode }
  | { kind: "filtered-empty"; message: string; clearHref: string }
  | { kind: "error"; message: string; retryHref: string }
  | { kind: "blocked"; reason: string; unblock: string; art?: React.ReactNode }
  | ({ kind: "permission"; art?: React.ReactNode } & Refusal)
  | { kind: "rows" };

export type ListPageProps = Pick<PageTitleProps, "title" | "subtitle" | "back" | "actionSlot" | "secondary"> & {
  primaryAction?: Action;
  // The sibling pages this one belongs to (Purchase Order · Penerimaan · …), right under the title. What narrows the list goes in `filters`.
  tabs?: readonly LinkTabItem[];
  tabsLabel?: string;
  tabsPlace?: boolean; // while it loads: the place of `tabs` (own-tabs.tsx)
  // What the rows are, for "Menampilkan 12 {noun}". Not needed when the list is called "Daftar {noun}".
  noun?: string;
  // The toolbar row, in this order: search, branch (shell/branch-select.tsx), filters, sort, export. `filters` and `sort` are one choice of
  // a set, so each is a grey track, as the tabs in Volum's order list.
  branch?: React.ReactNode;
  search?: { name: string; label: string; value?: string; action: string; keep?: Record<string, string> };
  filters?: readonly LinkTabItem[];
  sort?: readonly LinkTabItem[];
  // The accessible name of the `sort` group (D-35): "Urutkan" unless the chips are a status filter ("Status").
  sortLabel?: string;
  // Below that row in every state but permission (UX4D-08): filter chips (LinkTabs) or a GET form (list-toolbar.tsx).
  // A filter rendered as a child disappears with the rows it filtered away.
  toolbar?: React.ReactNode;
  exportHref?: string;
  state: ListState;
  children?: React.ReactNode;
  // Existing content the page already has (counts, a second list) in a 24em column beside the list from this tier of the page. Before it the
  // column is not drawn, or with `below` it stands under the list. Only while there are rows.
  side?: { from?: "t4" | "t5"; below?: boolean; content: React.ReactNode };
  // For a body of cards: `pair` puts them two beside each other from t5 (CARD_PAIRS in tiers.ts).
  pair?: boolean;
  // The list of a ListRecord (list-record.tsx): it fills the page, and from t4 stands at the left of the record once one is open.
  pane?: boolean;
  // Figures over the whole list (a KpiRow), between the title and the list. A `pane` drops them beside an open record.
  figures?: React.ReactNode;
  as?: "main" | "section";
};

type Action = { label: string; href: string; icon?: React.ReactNode }; // icon: an element, <Plus />

export type PageTitleProps = {
  title: string;
  // The one short muted description of the page; on a record, what the record is. A low screen leaves it out, unless it `stays`.
  subtitle?: React.ReactNode;
  stays?: boolean;
  // More than one word of status beside the title, and buttons that are no links (the console: forms and dialogs of a record).
  badge?: React.ReactNode;
  buttons?: React.ReactNode;
  // Detail and form pages: the parent page's menu name ("‹ Keluhan"), the first control of the page.
  back?: { label: string; href: string };
  status?: { tone: StatusTone; label: string };
  // One quiet line of facts under the title (period, "Terakhir dibuat …").
  meta?: React.ReactNode;
  // The one prominent action: a link, or `actionSlot` for a client trigger in the same place (never both).
  action?: Action;
  actionSlot?: React.ReactNode;
  // Outline links before the primary: the first two show from 900 px, the rest (all of them below that) sit under "Lainnya".
  secondary?: HeaderLink[];
  // The head of a record, as Volum's profile: a card with an avatar before the title. true = the initials of the title (a person), a
  // name = the initials of that person ("Piutang Eka"), an icon element = the plate of a thing. `role`: the role shown on the page, so the name's own "(Dokter)" is not drawn. `facts`: a row under it.
  avatar?: boolean | React.ReactNode;
  // The photo in that place: `staffId` of a staff member (over the initials), `picture` of a product (null = the neutral box); components/photo.tsx.
  staffId?: string;
  picture?: string | null;
  role?: string;
  facts?: [label: string, value: React.ReactNode][];
  // The parts of the page itself; beside the tabs of its sibling pages, or a menu on the title line (own-tabs.tsx).
  tabs?: OwnTabs;
  // The list beside an open record: its main button takes the outline look there, so the one accent button of the view is the record's own.
  givesWay?: boolean;
};

const VISIBLE_SECONDARY = 2;
// The outline look of ui/button.tsx, for a link and for the button of a sheet alike. `beside`: only while a record stands beside the list.
const GIVES_WAY =
  "beside:[&_[data-variant=default]]:border-border beside:[&_[data-variant=default]]:bg-background beside:[&_[data-variant=default]]:text-foreground beside:[&_[data-variant=default]]:shadow-xs beside:[&_[data-variant=default]]:hover:bg-accent beside:[&_[data-variant=default]]:active:bg-pressed";

// The page header (DESIGN.md Layout): back link, title + status, one muted line, meta; actions at the right of the title and under it on a
// phone; then the tabs of the sibling pages, which the app layout provides (title-tabs.tsx).
export function PageTitle({ title, subtitle, stays, badge, buttons: own, back, status, meta, action, actionSlot, secondary = [], avatar, staffId, picture, role, facts = [], tabs, givesWay }: PageTitleProps) {
  const primary = action ? (
    <Link href={action.href} data-variant="default" className={cn(buttonVariants(), "no-underline")}>
      {action.icon}
      {action.label}
    </Link>
  ) : actionSlot;
  const name = (
    <>
      <PageHeading className="m-0 min-w-0 text-xl font-bold leading-7 tracking-[-0.02em] text-foreground [overflow-wrap:anywhere] min-[700px]:text-2xl min-[700px]:leading-8">
        <PersonName name={title} role={role} />
      </PageHeading>
      {status && <StatusBadge tone={status.tone}>{status.label}</StatusBadge>}
      {badge}
      <OwnTabsMenu tabs={tabs} />
    </>
  );
  const buttons = (own || primary || secondary.length > 0) && (
    <>
      {own}
      {secondary.slice(0, VISIBLE_SECONDARY).map((l) => (
        <HeaderAnchor
          key={l.href}
          link={l}
          className={cn(buttonVariants({ variant: "outline" }), "no-underline", secondary.length > 1 ? "max-[900px]:hidden low:hidden" : primary && "min-[700px]:max-[900px]:hidden")}
        />
      ))}
      {(secondary.length > 1 || (secondary.length === 1 && primary)) && <HeaderMenu links={secondary} visible={VISIBLE_SECONDARY} />}
      {primary && <div data-slot="page-primary" className={cn("grid min-w-0", givesWay && GIVES_WAY)}>{primary}</div>}
    </>
  );
  const about = "text-xs tabular-nums text-muted-foreground [overflow-wrap:anywhere]";
  const line = avatar ? (
    <div data-slot="title-line" className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="flex min-w-0 flex-[1_1_16rem] items-center gap-4 min-[700px]:flex-[1_1_20rem]">
        {avatar === true || typeof avatar === "string" ? <PersonAvatar name={avatar === true ? title : avatar} staffId={staffId} large /> : picture !== undefined ? <ProductPicture file={picture} large /> : <RecordMark icon={avatar} />}
        <div className="grid min-w-0 flex-1 gap-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">{name}</div>
          {subtitle && <p data-slot="page-subtitle" className="m-0 max-w-[65ch] text-pretty text-sm text-muted-foreground low:hidden [overflow-wrap:anywhere]">{whole(subtitle)}</p>}
          {meta && <div className={about}>{meta}</div>}
        </div>
      </div>
      {buttons && <div className="flex min-w-0 flex-wrap items-center gap-2 print:hidden">{buttons}</div>}
    </div>
  ) : (
    <div data-slot="title-line" className={HEAD_LINE}>
      <TitleMark />
      <div className={HEAD_BODY}>
        <div className={HEAD_TITLE}>{name}</div>
        {subtitle && <p data-slot="page-subtitle" className={cn(stays ? "low:order-3" : "low:hidden", HEAD_SUB)}>{whole(subtitle)}</p>}
        {meta && <div className={cn("order-1 max-w-none basis-full low:order-3", about)}>{meta}</div>}
        {buttons && <div className={HEAD_ACTIONS}>{buttons}</div>}
      </div>
    </div>
  );
  // On a low screen (globals.css, `low`) title, tabs and buttons are one flex line of the header itself, and what does not fit goes under it.
  const row = facts.length > 0 && (
    <dl className={cn("m-0 flex min-w-0 flex-wrap gap-x-8 gap-y-3 @t2/page:@max-t3/page:grid @t2/page:@max-t3/page:grid-cols-3", avatar ? "border-t border-border pt-4" : "pt-3")}>
      {facts.map(([label, value]) => (
        <div key={label} className="grid min-w-0 gap-0.5">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="m-0 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{whole(value)}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <header data-slot="page-header" data-line={avatar ? undefined : ""} className={cn("group/head col-span-full grid min-w-0 grid-cols-[minmax(0,1fr)]", !avatar && "low:flex low:flex-wrap low:items-center low:gap-x-4 low:gap-y-2 low:[&>[data-slot=page-back]]:basis-full low:[&>dl]:order-3 low:[&>dl]:basis-full low:[&>dl]:pt-0")}>
      {back && <BackLink {...back} />}
      {avatar
        ? <div data-slot="record-head" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 rounded-[var(--radius-group)] border border-border bg-card p-[16px] min-[700px]:p-[24px]">{line}{row}</div>
        : <>{line}{row}</>}
      <TabsLine tabs={tabs} />
    </header>
  );
}

// The states of a list, centred as in Volum: a tile in the colour of the page's subject (an error: its red icon), one line, one action.
function StateBox({ of, art, role = "status", danger, message, children }: { of?: "empty" | "filtered"; art?: React.ReactNode; role?: "status" | "alert"; danger?: boolean; message: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div role={role} className={cn("@container grid min-w-0 justify-items-center gap-3 rounded-[var(--radius-group)] border bg-card px-4 py-10 text-center", danger ? "border-destructive/30" : "border-border")}>
      {art ?? (of ? <StateTile of={of} /> : <AlertCircle aria-hidden="true" className="size-8 text-destructive" />)}
      <p className={cn("m-0 max-w-md text-sm font-medium [overflow-wrap:anywhere]", danger ? "text-destructive" : "text-foreground")}>{message}</p>
      {children}
    </div>
  );
}

// A state part that brings its own box (ui/states.tsx), with the scene centred above it. `panel`: one card around both, the scene in place of
// the part's own icon.
function WithArt({ art, panel = false, children }: { art?: React.ReactNode; panel?: boolean; children: React.ReactNode }) {
  if (!art) return children;
  return (
    <div className={cn("@container grid min-w-0 grid-cols-[minmax(0,1fr)]", panel ? "rounded-[var(--radius-group)] border border-border bg-card pt-8 [&>[role=status]]:border-0 [&>[role=status]]:pt-3 [&>[role=status]>[data-slot=tile]]:hidden" : "gap-4 pt-4")}>
      <div className="grid justify-items-center">{art}</div>
      {children}
    </div>
  );
}

/** The state box alone, for a dashboard that draws its own head (DashboardHeader). */
export function StateView({ state }: { state: Exclude<ListState, { kind: "rows" }> }) {
  switch (state.kind) {
    case "loading":
      return <LoadingList />;
    case "empty":
      return (
        <StateBox of="empty" art={state.art} message={state.message}>
          {state.action && state.actionHref && (
            <Link href={state.actionHref} className={cn(buttonVariants({ size: "sm" }), "no-underline")}>{state.action}</Link>
          )}
        </StateBox>
      );
    case "filtered-empty":
      return (
        <StateBox of="filtered" message={state.message}>
          <Link href={state.clearHref} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Hapus Filter</Link>
        </StateBox>
      );
    case "error":
      return (
        <WhenOpen before={<StateBox of="empty" message={FILLED_LATER} />} ended={<StateBox of="empty" message={NOT_USED} />}>
          <StateBox role="alert" danger message={state.message}>
            <Link href={state.retryHref} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Coba Lagi</Link>
          </StateBox>
        </WhenOpen>
      );
    case "blocked":
      return <WithArt art={state.art}><BlockedState reason={state.reason} unblock={state.unblock} /></WithArt>;
    case "permission":
      return <WithArt art={state.art} panel><PermissionState {...state} art={undefined} /></WithArt>;
  }
}

// What a ListPage shows when its body is one list and the lines around it (a note, a Pager): then toolbar and list stand in one card, as in
// Volum. A body with sections, forms or cards of its own keeps them on the page, so no card stands in a card.
// A list behind a search of its own (search-over-list.tsx), and rows that are no RowList, say so with `list`.
type OneList = { label: string; count?: number };
function onlyList(children: React.ReactNode): OneList | null {
  let list: OneList | null = null;
  let counted = true;
  for (const c of Children.toArray(children)) {
    if (!isValidElement<{ label?: string; caption?: string; rows?: unknown[]; columns?: unknown[]; kpis?: unknown; list?: OneList; children?: React.ReactNode }>(c)) return null;
    const p = c.props;
    const label = p.label ?? p.caption;
    if (p.list && !list) list = p.list;
    else if ((c.type === RowList || (p.columns && p.rows && !p.kpis)) && label && !list) list = { label, count: p.rows?.length ?? Children.count(p.children) };
    else if (c.type === Pager) counted = false; // it says how many of how many itself
    else if (c.type !== "p") return null;
  }
  return list && !counted ? { ...list, count: undefined } : list;
}

const LONG_LIST = 10; // Volum's page of rows

// 24 px of room from tier t3 only: on an upright tablet it would push the table under the width where it becomes a list.
const LIST_CARD = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 rounded-[var(--radius-group)] border border-border bg-card p-[16px] @t3/page:p-[24px] low:gap-3 low:p-[16px] low:[&_[data-slot=table-box]]:rounded-none low:[&_[data-slot=table-box]]:border-x-0 low:[&_[data-slot=table-box]]:border-b-0";
// No template here has a width of its own (ADAPTIVE.md section 14): every page ends where the frame ends (--page-max, shell.module.css). A list
// gives the spare room to its text column (`fill` of a DataColumn) and to columns that stood under the name.
// The list of a ListRecord beside its open record (variant `beside`, globals.css): a card in the left column under the page's title, whose rows scroll by themselves in a high window. The
// toolbar stays above them, and its panel opens over the record. The last lines fade, so a cut row reads as "there is more", and end on an empty strip.
const PANE = "min-w-0 beside:z-10 beside:flex beside:flex-col";
const PANE_CARD = "beside:flex beside:min-h-0 beside:flex-col beside:gap-3 beside:px-0 beside:pt-4 beside:pb-0 beside:[&>:not([data-slot=list-rows])]:mx-4 beside:[&>[data-slot=list-foot]]:hidden";
const PANE_ROWS = "contents beside:relative beside:grid beside:min-h-0 beside:grid-cols-[minmax(0,1fr)] beside:content-start beside:gap-3 beside:overflow-y-auto beside:rounded-b-[var(--radius-group)] beside:border-t beside:border-border beside:[scrollbar-width:thin] beside:pb-6 beside:[mask-image:linear-gradient(to_bottom,#000_calc(100%-1.5rem),transparent)] beside:[&_ul[data-slot=row-list]]:rounded-none beside:[&_ul[data-slot=row-list]]:border-0 beside:[&>:not(ul,[data-rows])]:mx-4 beside:[&>:not(ul,[data-rows]):first-child]:mt-3 beside:[&>:not(ul,[data-rows]):last-child]:mb-3";
/** The same for a list that is no ListPage, because a client component holds its rows (Daftar Pasien): `root` beside data-pane="list", then body, card, rows. */
export const LIST_PANE = { root: "beside:contents", body: cn("gap-4", PANE, STICKY_LIST), card: PANE_CARD, rows: PANE_ROWS };
const SIDE = {
  t4: { grid: "@t4/page:grid-cols-[minmax(0,1fr)_24em]", hidden: "hidden @t4/page:grid" },
  t5: { grid: "@t5/page:grid-cols-[minmax(0,1fr)_24em]", hidden: "hidden @t5/page:grid" },
} as const;

export function ListPage(p: ListPageProps) {
  const Root = p.as ?? "main";
  if (p.state.kind === "permission") {
    return (
      <Root className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PermissionState {...p.state} title={p.title} back={p.back} />
      </Root>
    );
  }
  // A filter form (list-toolbar.tsx) joins the toolbar row; a line of text stays under it.
  const form = isValidElement(p.toolbar) && p.toolbar.type === "form";
  const row = Boolean(p.branch || p.search || p.filters?.length || p.sort?.length || p.exportHref || form);
  // A view without rows keeps the card, so the toolbar stays where it was and its tabs never stand under those of the title.
  const only = onlyList(p.children);
  const list = p.state.kind === "rows" || p.state.kind === "filtered-empty" || (p.state.kind === "empty" && row) ? only : null;
  const beside = p.pane && ["loading", "rows", "filtered-empty"].includes(p.state.kind); // else there is nothing to choose
  const count = p.state.kind === "rows" && list?.count !== undefined ? `Menampilkan ${list.count} ${p.noun ?? /^Daftar (\S.*)$/.exec(list.label)?.[1] ?? "baris"}` : undefined;
  const body = (
    <>
      {row && (
        <div data-slot="list-toolbar" className="flex min-w-0 flex-wrap items-center gap-2 empty:hidden print:hidden">
          {p.search && (
            <form role="search" method="get" action={p.search.action} className="flex min-w-0 max-[699px]:w-full min-[700px]:max-w-80 min-[700px]:flex-[1_1_11rem]">
              {Object.entries(p.search.keep ?? {}).map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={v} />
              ))}
              <input
                type="search"
                name={p.search.name}
                defaultValue={p.search.value}
                aria-label={p.search.label}
                placeholder={p.search.label}
                className="h-8 min-h-[calc(1lh+0.75rem)] max-md:h-[44px] pointer-coarse:h-[44px] w-full min-w-0 rounded-md border border-input bg-background px-[12px] text-ellipsis text-base text-foreground shadow-xs outline-none placeholder:text-muted-foreground hover:border-input-hover focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 md:text-sm"
              />
            </form>
          )}
          {p.branch}
          {p.filters && <SecondTrack label="Tampilan" items={p.filters} />}
          {p.sort && <SecondTrack label={p.sortLabel ?? "Urutkan"} items={p.sort} />}
          {form && p.toolbar}
          {p.exportHref && (
            // a plain link: Next would load it ahead, and a file that was only looked at would count as an export
            <a
              href={p.exportHref}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline min-[700px]:ml-auto")}
            >
              <Download aria-hidden="true" className="size-4 text-muted-foreground" />
              Ekspor
            </a>
          )}
        </div>
      )}
      {!form && p.toolbar}
      {p.state.kind === "rows" ? (
        beside ? <div data-slot="list-rows" className={PANE_ROWS}>{p.children}</div>
        : p.pair ? <div data-slot="card-pairs" className={CARD_PAIRS}>{p.children}</div> : p.children
      ) : (
        <StateView state={p.state} />
      )}
    </>
  );
  const card = list ? (
    <div data-slot="list-card" className={cn(LIST_CARD, beside && PANE_CARD)}>
      {/* The list itself carries this name for assistive technology. */}
      <div aria-hidden="true" data-slot="list-head" className="grid min-w-0 gap-1 low:hidden">
        <p className="m-0 text-base font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">{list.label.toLowerCase() === p.title.toLowerCase() ? `Daftar ${p.title}` : list.label}</p>
        {count && <p className="m-0 text-xs tabular-nums text-muted-foreground">{count}</p>}
      </div>
      {body}
      {/* A long list ends with the same line, as Volum's card ends with its foot. */}
      {count && list.count! > LONG_LIST && <p aria-hidden="true" data-slot="list-foot" className="m-0 text-sm tabular-nums text-muted-foreground">{count}</p>}
    </div>
  ) : body;
  const side = p.state.kind === "rows" ? p.side : undefined;
  const at = SIDE[side?.from ?? "t5"];
  return (
    <Root data-pane={beside ? "list" : undefined} className={cn("grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4 low:gap-3", beside && "beside:contents")}>
      <PageTitle givesWay={beside} title={p.title} subtitle={p.subtitle} back={p.back} action={p.primaryAction} actionSlot={p.actionSlot} secondary={p.secondary}
        tabs={p.tabs?.length ? { label: p.tabsLabel ?? "Bagian", items: p.tabs, pages: true } : p.tabsPlace || p.state.kind === "loading" ? { label: "", items: [], place: true } : undefined} />
      {p.figures && <div data-slot="list-figures" className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 empty:hidden", beside && "beside:hidden")}>{p.figures}</div>}
      {beside ? <div data-slot="list-body" className={cn("grid grid-cols-[minmax(0,1fr)] gap-4", PANE, STICKY_LIST)}>{card}</div> : side ? (
        <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4", at.grid)}>
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{card}</div>
          <div data-slot="list-side" className={cn("min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4", side.below ? "grid" : at.hidden)}>{side.content}</div>
        </div>
      ) : card}
    </Root>
  );
}

// Bordered grouped list with drill-in rows.
export function RowList({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <ul
      aria-label={label}
      data-slot="row-list"
      className="m-0 grid list-none divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0"
    >
      {children}
    </ul>
  );
}

// A row is one link (title + subtitle); extra content such as a VisitTrack sits outside
// the link so the link's accessible name stays short.
export function Row({
  href,
  title,
  subtitle,
  badge,
  trailing,
  picture,
  children,
}: {
  href: string;
  title: string;
  picture?: string | null; // of a product, before the title; null = the neutral box
  subtitle?: React.ReactNode; // text, or text with a part that leaves beside an open record
  badge?: React.ReactNode; // a StatusBadge, at the right of the title; an amount or a time goes in `trailing`
  trailing?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <li data-work={children ? "track" : "link"} className={cn("relative transition-colors hover:bg-accent", PICKED)}>
      <RecordLink
        href={href}
        className="flex min-h-13 min-w-0 items-center gap-3 px-[16px] py-2 text-foreground no-underline after:absolute after:inset-0 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
      >
        {picture !== undefined && <ProductPicture file={picture} />}
        {/* Title + trailing wrap inside their own box (10rem basis, HYG-AUDIT-70): at 390 px with 200 % text the badges move
            under the title instead of squeezing it to one syllable per line, while the chevron stays at the right edge. */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="grid min-w-0 flex-[1_1_10rem] gap-0.5">
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <span className="min-w-0 flex-[1_1_8rem] text-sm font-medium text-foreground [overflow-wrap:anywhere]">{title}</span>
              {badge}
            </span>
            {subtitle && (
              <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{whole(subtitle)}</span>
            )}
          </div>
          {trailing}
        </div>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </RecordLink>
      {children && <div className="min-w-0 px-[16px] pb-3 pr-[40px] pt-0.5 empty:hidden">{children}</div>}
    </li>
  );
}

export type DetailPageProps = Omit<PageTitleProps, "action"> & {
  primaryAction?: Action;
  // bare: no card around the content, for a notice or cards that bring their own. table: the content is one table, its name stands in its card (TablePart).
  // side: in the column at the right from tier t3 of the page (under the others before it, in pairs on an upright tablet), for short facts
  // such as contact and consent.
  sections: { id: string; label: string; content: React.ReactNode; bare?: boolean; table?: boolean; side?: boolean }[];
  // Links to the sections under the header, for a page long enough to need them.
  jump?: boolean;
  timeline?: { at: string; label: string; detail?: string }[];
  timeZone?: string;
  // Beside the timeline in the side column; without a timeline, one row of links under the title.
  related?: { label: string; href: string }[];
  auditHref?: string;
  children?: React.ReactNode;
  as?: "main" | "section";
};

// The columns of a record (ADAPTIVE.md 4.4). Side sections AND a timeline or related records get a column each from t5 (`two`). Beside its
// list (list-record.tsx) the record counts the room of its own column. On the widest page the side takes a share of the room too.
const RECORD = {
  one: { grid: "@t3/page:grid-cols-[minmax(0,1fr)_20em] @t4/page:grid-cols-[minmax(0,1fr)_23em] @t5/page:grid-cols-[minmax(0,1fr)_25em] @t6/page:grid-cols-[minmax(0,1fr)_34em]", aside: "" },
  two: { grid: "@t3/page:grid-cols-[minmax(0,1fr)_20em] @t4/page:grid-cols-[minmax(0,1fr)_23em] @t5/page:grid-cols-[minmax(0,1fr)_25em_25em]", aside: "@t5/page:col-span-2 @t5/page:grid-cols-2" },
  none: { grid: "", aside: "" },
} as const;

const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });

function safeDate(at: string, timeZone?: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at;
  if (!timeZone || timeZone === "Asia/Jakarta") return fmt.format(d);
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone }).format(d);
}

const LINK_ROW = "flex min-w-0 flex-wrap items-center gap-x-4 print:hidden";
const ROW_LINK = "inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center gap-1.5 text-sm font-medium text-primary no-underline hover:underline focus-visible:-outline-offset-2";

/** Links to the parts of a long page, by the id of each. A long ListPage draws them before its first part; its headings then carry `scroll-mt-20`. */
export const JumpLinks = ({ items }: { items: readonly { id: string; label: string }[] }) => (
  // on a phone too they go on to a next line: one that scrolls would hide the last parts of the page
  <nav aria-label="Bagian" className={LINK_ROW}>
    {items.map((s) => <a key={s.id} href={`#${s.id}`} className={ROW_LINK}>{s.label}</a>)}
  </nav>
);

// The history of a record: the newest eight, the rest in place, so the column never grows far past the cards beside it.
const EVENTS = 8;
const Events = ({ items, timeZone }: { items: NonNullable<DetailPageProps["timeline"]>; timeZone?: string }) => (
  <ol className="m-0 grid list-none divide-y divide-border p-0">
    {items.map((t, i) => (
      <li key={i} className="grid gap-0.5 py-3 first:pt-0 last:pb-0">
        <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{t.label}</span>
        {t.detail && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{t.detail}</span>}
        <time dateTime={t.at} className="tabular text-xs text-muted-foreground">{safeDate(t.at, timeZone)}</time>
      </li>
    ))}
  </ol>
);

export function DetailPage(p: DetailPageProps) {
  const Root = p.as ?? "main";
  const uid = useId();
  // Only a timeline or side sections fill a side column; a link or two would leave it empty beside the whole page.
  const sides = p.sections.filter((s) => s.side);
  const aside = p.timeline !== undefined || sides.length > 0;
  const history = p.timeline !== undefined || Boolean(p.related?.length);
  const lone = sides.length > 0 && !history && sides.length === p.sections.length;
  const shape = RECORD[!aside || lone ? "none" : sides.length > 0 && history ? "two" : "one"];
  const section = (s: DetailPageProps["sections"][number]) => s.table ? <TablePart key={s.id} id={s.id} title={s.label}>{s.content}</TablePart> : (
    <section key={s.id} id={s.id} aria-labelledby={`${uid}-${s.id}`} className="grid min-w-0 gap-2 scroll-mt-20">
      {s.bare ? (
        <>
          <h2 id={`${uid}-${s.id}`} className="m-0 text-base font-semibold text-foreground">{s.label}</h2>
          {s.content}
        </>
      ) : (
        <Card className="gap-0 py-0">
          <CardHeader className="border-b py-4 [.border-b]:pb-4"><h2 id={`${uid}-${s.id}`} className="m-0 text-base font-semibold text-foreground">{s.label}</h2></CardHeader>
          <CardContent className="py-(--card-spacing)">{s.content}</CardContent>
        </Card>
      )}
    </section>
  );
  const record = (
    <>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageTitle
          title={p.title}
          subtitle={p.subtitle}
          back={p.back}
          status={p.status}
          meta={p.meta}
          action={p.primaryAction}
          actionSlot={p.actionSlot}
          secondary={p.secondary}
          avatar={p.avatar}
          staffId={p.staffId}
          picture={p.picture}
          role={p.role}
          facts={p.facts}
        />
        {!aside && ((p.related?.length ?? 0) > 0 || p.auditHref) && (
          <nav aria-label="Data terkait" className={LINK_ROW}>
            {p.related?.map((r) => <Link key={`${r.href}|${r.label}`} href={r.href} className={ROW_LINK}>{r.label}</Link>)}
            {p.auditHref && <Link href={p.auditHref} className={ROW_LINK}><History aria-hidden="true" className="size-4 shrink-0" /> Lihat jejak audit</Link>}
          </nav>
        )}
        {p.children}
      </div>
      {/* The unnamed container is for the cards inside; the columns follow the page. */}
      <div className="@container min-w-0">
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4", shape.grid)}>
        <div className="grid min-w-0 content-start gap-4 empty:hidden">
          {p.jump && p.sections.length > 1 && (
            <JumpLinks items={p.sections} />
          )}
          {p.sections.filter((s) => !s.side).map(section)}
        </div>
        {aside && <aside className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4", shape.aside)} aria-label={p.timeline ? "Riwayat dan data terkait" : "Data lain"}>
          {sides.length > 0 && <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4", lone ? SIDES_ONLY : SIDE_PAIRS)}>{sides.map(section)}</div>}
          {(history || p.auditHref) && <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">
          {p.timeline && (
            <section aria-labelledby={`${uid}-riwayat`}>
              <Card>
                <CardHeader>
                  <h2 id={`${uid}-riwayat`} className="m-0 text-base font-semibold text-foreground">Riwayat</h2>
                </CardHeader>
                <CardContent>
                  {p.timeline.length === 0 ? (
                    <p className="m-0 text-sm text-muted-foreground">Belum ada riwayat.</p>
                  ) : (
                    <>
                      <Events items={p.timeline.slice(0, EVENTS)} timeZone={p.timeZone} />
                      {p.timeline.length > EVENTS && <div className="mt-3 border-t border-border pt-2"><ShowMore n={p.timeline.length - EVENTS}><Events items={p.timeline.slice(EVENTS)} timeZone={p.timeZone} /></ShowMore></div>}
                    </>
                  )}
                </CardContent>
              </Card>
            </section>
          )}
          {p.related && p.related.length > 0 && (
            <section aria-labelledby={`${uid}-terkait`} className="min-w-0">
              <Card className="gap-0 py-0">
                <CardHeader className="border-b py-4 [.border-b]:pb-4"><h2 id={`${uid}-terkait`} className="m-0 text-base font-semibold text-foreground">Data terkait</h2></CardHeader>
                <CardContent className="py-(--card-spacing)">
                  <RowList label="Data terkait">{p.related.map((r) => <Row key={`${r.href}|${r.label}`} href={r.href} title={r.label} />)}</RowList>
                </CardContent>
              </Card>
            </section>
          )}
          {p.auditHref && (
            <Link
              href={p.auditHref}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start no-underline")}
            >
              <History aria-hidden="true" className="size-4 text-muted-foreground" /> Lihat jejak audit
            </Link>
          )}
          </div>}
        </aside>}
      </div>
      </div>
    </>
  );
  return <Root className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{record}</Root>;
}

// Reports (NAV-7, 19 §2.13): KPI header first, then the shared DataTable (a list on narrow containers).
export type Kpi = {
  label: string;
  value: string;
  delta?: { direction: "naik" | "turun" | "tetap"; text: string };
  basis: string;
  link?: { label: string; href: string }; // the page that lists what the figure counts
};
export type ReportColumn = { id: string; label: string; numeric?: boolean };

// Two across on a phone (one when the text is enlarged), by width from 700 px; whatever their number they fill the row. A value too long for half
// a phone shrinks with its tile, never below 18 px.
const KPI_COLS =
  "grid-cols-[repeat(auto-fit,minmax(min(100%,max(9.5rem,50%_-_0.5rem)),1fr))] min-[700px]:grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))]";
// Four stand two by two on an upright tablet and in one row from t3 (also beside a list), never three and one.
const KPI_FOUR = "@t2/page:@max-t3/page:grid-cols-2 @t3/page:grid-cols-4";
// Three stand in one row from t2, never two and one.
const KPI_THREE = "@t2/page:grid-cols-3";
export function KpiRow({ items }: { items: Kpi[] }) {
  const long = Math.max(0, ...items.map((k) => k.value.length)); // one size for the row, by its longest value
  return (
    <dl className={cn("m-0 grid min-w-0 gap-3", items.length === 1 ? "grid-cols-[minmax(0,1fr)]" : KPI_COLS, items.length === 3 && KPI_THREE, items.length === 4 && KPI_FOUR)}>
      {items.map((k) => (
        <div
          key={k.label}
          className="grid min-w-0 content-start gap-1.5 rounded-[var(--radius-group)] border border-border bg-card p-4 @t4/page:p-6"
        >
          <dt className="text-sm font-medium text-foreground">{k.label}</dt>
          <dd className="@container m-0 min-w-0">
            <span className={cn("tabular block font-bold leading-8 tracking-tight text-foreground [overflow-wrap:anywhere]", long <= 9 ? "text-2xl" : long <= 12 ? "text-[clamp(1.125rem,15cqi,1.5rem)]" : long <= 14 ? "text-[clamp(1rem,11cqi,1.5rem)]" : "text-[clamp(0.8125rem,9.5cqi,1.5rem)]")}>
              {k.value}
            </span>
          </dd>
          {k.delta && (
            <dd
              className={cn(
                "m-0 text-xs font-medium",
                k.delta.direction === "naik"
                  ? "text-success"
                  : k.delta.direction === "turun"
                    ? "text-destructive"
                    : "text-muted-foreground",
              )}
            >
              <span aria-hidden="true">
                {k.delta.direction === "naik" ? "▲ " : k.delta.direction === "turun" ? "▼ " : "■ "}
              </span>
              <span className="sr-only">
                {k.delta.direction === "tetap" ? "Tetap" : k.delta.direction === "naik" ? "Naik" : "Turun"}{" "}
              </span>
              {k.delta.text}
            </dd>
          )}
          <dd className="m-0 text-xs text-muted-foreground">{k.basis}</dd>
          {k.link && <dd className="m-0 text-sm"><Link href={k.link.href} className={ROW_LINK}>{k.link.label}</Link></dd>}
        </div>
      ))}
    </dl>
  );
}

export function ReportTable({
  caption,
  columns,
  rows,
  kpis,
  empty = "Tidak ada data untuk periode ini.",
  from = "32em",
}: {
  caption: string;
  columns: [ReportColumn, ...ReportColumn[]];
  rows: Record<string, string>[];
  kpis?: Kpi[];
  empty?: string;
  from?: TableFrom; // short cells by default; a table with long cells switches later
}) {
  if (rows.length === 0) {
    return (
      <section aria-label={caption} className="grid min-w-0 gap-4">
        {kpis && <KpiRow items={kpis} />}
        <StateBox of="empty" message={empty} />
      </section>
    );
  }
  return (
    <section aria-label={caption} className="grid min-w-0 gap-4">
      {kpis && <KpiRow items={kpis} />}
      <DataTable
        caption={caption}
        from={from}
        rows={rows}
        columns={columns.map((c) => ({ ...c, cell: (r: Record<string, string>) => r[c.id] })) as [DataColumn<Record<string, string>>, ...DataColumn<Record<string, string>>[]]}
      />
    </section>
  );
}
