"use client";
// The one tab bar of the clinic app (19 §2.0): the pages that share a sidebar item, on each of those pages. The app layout
// gives it to TitleTabsProvider, which puts it under the page's title; pageTabsFor (nav.ts) decides, so a page never lists its neighbours itself. Records and forms
// below a page (/pasien/[id]) have no bar. A branch chosen in the address (?cabang=) is kept from tab to tab.
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, use, useEffect, useRef } from "react";
import type { Role } from "../../auth/policy";
import { useListPlace } from "../templates/list-record";
import { LinkTabs } from "../ui/link-tabs";
import { Skeleton } from "../ui/skeleton";
import type { MenuCounts } from "./counts";
import { hasBar, listBeside } from "./loading-place";
import { currentPageId, isAddressOf, menuFor, pageTabsFor, sidebarFor } from "./nav";

type Bar = { label: string; href: string; active: boolean; id: string }[];

// The bar stands inside the page, so a tab replaces it with a new one: focus goes on to the same tab there, as on a bar that had stayed.
let opened: string | null = null;

function Tabs({ bar, area, counts }: { bar: Bar; area?: string; counts?: Partial<Record<string, number>> }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const on = box.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (on && opened === on.getAttribute("href") && document.activeElement === document.body) on.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={box} data-slot="page-tabs" className="relative w-full min-w-0 print:hidden" onClick={(e) => { opened = (e.target as Element).closest("a")?.getAttribute("href") ?? null; }}>
      <LinkTabs as="nav" menu={area} label="Halaman terkait" items={bar.map((t) => ({ label: t.label, href: t.href, active: t.active, count: counts?.[t.id] || undefined }))} />
    </div>
  );
}

function Counted({ bar, area, counts }: { bar: Bar; area?: string; counts: Promise<MenuCounts> }) {
  return <Tabs bar={bar} area={area} counts={use(counts)} />;
}

/** The place of the bar while nobody knows the role yet (frame-skeleton.tsx): drawn where most of its roles have one. */
export function TabsPlace() {
  const here = usePathname() ?? "";
  return hasBar(listBeside(here) ?? here) ? <Skeleton data-slot="page-tabs" className="h-[var(--target)] w-72 max-w-full rounded-[10px]" /> : null;
}

export function PageTabs({ role, counts, branches }: { role: Role; counts?: Promise<MenuCounts>; branches?: number }) {
  const here = usePathname();
  const search = useSearchParams();
  const list = useListPlace(); // beside an open record the tabs stay as they are on the list
  const path = list?.path ?? here;
  const query = list ? new URLSearchParams(list.query) : search;
  const pages = menuFor(role).flatMap((g) => g.pages);
  const current = pages.find((p) => p.id === currentPageId(path, pages, query));
  if (!current || !isAddressOf(current, path)) return null;
  const branch = query.get("cabang");
  const bar = pageTabsFor(role, current.id, branches).map((t) => ({
    ...t,
    href: branch ? `${t.href}${t.href.includes("?") ? "&" : "?"}cabang=${encodeURIComponent(branch)}` : t.href,
    active: t.id === current.id,
  }));
  if (bar.length === 0) return null;
  // The counts are of the branch a list opens on, so another branch in the address shows none.
  const area = sidebarFor(role).flatMap((g) => g.items).find((i) => i.pages.some((p) => p.id === current.id))?.label;
  if (!counts || branch) return <Tabs bar={bar} area={area} />;
  return (
    <Suspense fallback={<Tabs bar={bar} area={area} />}>
      <Counted bar={bar} area={area} counts={counts} />
    </Suspense>
  );
}
