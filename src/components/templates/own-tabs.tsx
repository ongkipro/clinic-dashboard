// The tabs under a title (ListPage, DashboardHeader): those of the sibling pages, which the app layout provides (title-tabs.tsx), and the
// page's own (its parts, a period, a branch), on one line. Two tracks never stand one above the other: where both would not fit beside each
// other, the page's own tabs fold into a button on the title line (OwnTabsMenu). That is on a phone, and for long names also on a narrow page.
import { cn } from "cn";
import { TabMenu } from "../dashboard/tab-menu";
import { type LinkTabItem, LinkTabs } from "../ui/link-tabs";
import { OwnTabsPlace, TitleTabs } from "./title-tabs";

export type OwnTabs = { label: string; items: readonly LinkTabItem[]; pages?: boolean; place?: boolean }; // place: only their place while the page loads; pages: they lead to parts of the page (a <nav>), not to another view of it

const FOLD = {
  short: { tabs: "group-has-data-[slot=page-tabs]/head:max-[699px]:hidden", menu: "group-has-data-[slot=page-tabs]/head:max-[699px]:inline-flex" },
  long: {
    tabs: "group-has-data-[slot=page-tabs]/head:max-[699px]:hidden group-has-data-[slot=page-tabs]/head:@max-[58em]:hidden",
    menu: "group-has-data-[slot=page-tabs]/head:max-[699px]:inline-flex group-has-data-[slot=page-tabs]/head:@max-[58em]:inline-flex",
  },
  // the parts of a page: names of any length beside sibling pages of any number; five or more leave room for them only from t5
  pages: {
    tabs: "group-has-data-[slot=page-tabs]/head:max-[699px]:hidden group-has-data-[slot=page-tabs]/head:@max-t4/page:hidden group-has-[[data-slot=page-tabs]_a:nth-of-type(5)]/head:@max-t5/page:hidden",
    menu: "group-has-data-[slot=page-tabs]/head:max-[699px]:inline-flex group-has-data-[slot=page-tabs]/head:@max-t4/page:inline-flex group-has-[[data-slot=page-tabs]_a:nth-of-type(5)]/head:@max-t5/page:inline-flex",
  },
} as const;
const foldOf = (t: OwnTabs) => FOLD[t.pages ? "pages" : t.items.reduce((n, i) => n + i.label.length, 0) > 30 ? "long" : "short"];

/** On the title line, inside a header with the class `group/head`. */
export function OwnTabsMenu({ tabs }: { tabs?: OwnTabs }) {
  return tabs && tabs.items.length > 0 ? <TabMenu label={tabs.label} items={tabs.items} className={cn("hidden min-[700px]:-my-1 print:hidden", foldOf(tabs).menu)} /> : null;
}

/** The line under the title. */
export function TabsLine({ tabs }: { tabs?: OwnTabs }) {
  return (
    // Where parts of a page stand here at all there is room for two tracks; one too long scrolls inside itself, never to a second line.
    <div className={cn("flex min-w-0 flex-wrap items-center justify-between gap-x-4 empty:hidden low:in-data-line:flex-[0_1_auto] low:in-data-line:justify-start low:in-data-line:*:mt-0", tabs?.pages && "@t4/page:flex-nowrap")}>
      <TitleTabs />
      {tabs?.place && <OwnTabsPlace />}
      {tabs && tabs.items.length > 0 && (
        <div className={cn("mt-4 grid min-w-0 print:hidden", foldOf(tabs).tabs)}><LinkTabs as={tabs.pages ? "nav" : undefined} label={tabs.label} items={tabs.items} ariaCurrent={tabs.pages ? "page" : "true"} /></div>
      )}
    </div>
  );
}

// The track asks for 10rem of a toolbar and grows to its own width where there is room. So it never goes to a second line and back when it folds into
// its button after it was measured (tab-row.tsx): the rows under the toolbar stay where they were drawn first. Beside an open record the toolbar
// can be a column, where 10rem would be a height; there the track takes its own size and gives way to the narrow list, so it folds too.
/** One choice of a set in the body of a page (a status, an order). Under a title that has tabs it is a button with a menu: two tracks never stand
 *  one above the other (ADAPTIVE.md 13, rule 5). A track of the title that is folded to a button itself (tab-row.tsx) does not count. */
export function SecondTrack({ label, items, short = label, end = false }: { label: string; items: readonly LinkTabItem[]; /** before the chosen one on the button */ short?: string; /** at the right end of the toolbar on a wide screen (never a box of your own around it: its width would no longer count) */ end?: boolean }) {
  return items.length === 0 ? null : (
    <div data-slot="second-track" className={cn("flex min-w-0 min-[700px]:max-w-max min-[700px]:flex-[1_1_10rem]", end && "min-[1180px]:ml-auto", "beside:flex-initial")}>
      <span className={cn("grid min-w-0", UNDER_TABS.track)}><LinkTabs as="div" label={label} items={items} ariaCurrent="true" /></span>
      <span className={cn("hidden min-w-0", UNDER_TABS.menu)}><TabMenu label={short} items={items} named /></span>
    </div>
  );
}
const UNDER_TABS = { track: "in-[:is(main,section):has(>[data-slot=page-header]_.chip-track:not([data-folded]))]:hidden", menu: "in-[:is(main,section):has(>[data-slot=page-header]_.chip-track:not([data-folded]))]:inline-flex" };
