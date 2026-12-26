"use client";
// The tabs of sibling pages stand under the page's title (VOLUM-CONTRACT Page). The app layout knows the tabs, the page knows its title:
// TitleTabsProvider (layout) holds the bar, TitleTabs (inside PageTitle) shows it. The first title on the page takes it, so it never shows
// twice; a page that has shown no title for a moment gets it at the top of the content, so it never vanishes.
import { cn } from "cn";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useState } from "react";
import { hasBar, hasOwnTabs, hasWayBack, listBeside, recordHead, type RecordHead, wayBackFrom } from "../shell/loading-place";
import { landingFor, ROLE_LABEL, subjectOf } from "../shell/nav";
import { Skeleton } from "../ui/skeleton";
import { Tile } from "../ui/tile";
import type { Role } from "../../auth/policy";
import { Bar, type Hold } from "./contexts";
import { BackLink } from "./back-link";
import { HEAD_BODY, HEAD_LINE, HEAD_TITLE } from "./tiers";

const WAIT_MS = 400; // longer than a page that streams its title in, so the tabs do not jump

export function TitleTabsProvider({ bar, mark, role, children }: { bar: React.ReactNode; mark?: React.ReactNode; role?: string; children: React.ReactNode }) {
  const [titles, setTitles] = useState<readonly string[]>([]);
  const [alone, setAlone] = useState(false);
  const [hold] = useState<Hold>(() => (id: string) => {
    setTitles((t) => [...t, id]);
    return () => setTitles((t) => t.filter((x) => x !== id));
  });
  const none = titles.length === 0;
  useEffect(() => {
    if (!none) return;
    // A title the server sent but React has not taken over yet already shows the tabs.
    const t = setInterval(() => setAlone(!document.querySelector(':is([data-slot="page-header"], [data-slot="loading-head"]) [data-slot="page-tabs"]')), WAIT_MS);
    return () => {
      clearInterval(t);
      setAlone(false);
    };
  }, [none]);
  const value = useMemo(() => ({ bar, mark, role, holder: titles[0], hold }), [bar, mark, role, titles, hold]);
  return (
    <Bar.Provider value={value}>
      {alone && none && <div className="mb-4 empty:hidden">{bar}</div>}
      {children}
    </Bar.Provider>
  );
}

/** The icon plate of the page's menu area before its title (`mark` of the provider). It adds no height to a title of one line; not on a phone. */
export function TitleMark() {
  const mark = useContext(Bar)?.mark;
  return mark ? <span className="-mr-1 -mb-1.5 mt-px shrink-0 min-[700px]:pointer-coarse:mt-[7px] low:-my-1.5 max-[699px]:hidden print:hidden">{mark}</span> : null;
}

/** The plate at the head of a record about a thing: its own icon in the colour of the area it stands in. A person has round initials. */
export function RecordMark({ icon }: { icon: React.ReactNode }) {
  // the fragment: an element from the server may arrive as a promise of one
  return <Tile size="lg" solid icon={<>{icon}</>} subject={subjectOf(usePathname() ?? "")} />;
}

/** Around a record that stands beside its list: the tabs belong to the list's title, so no title in here takes or shows them.
 *  `plain`: the title has the initials of a person beside it already, so no plate either. */
export function NoTitleTabs({ plain = false, children }: { plain?: boolean; children: React.ReactNode }) {
  const app = useContext(Bar);
  const mark = plain ? undefined : app?.mark;
  const role = app?.role;
  const value = useMemo(() => ({ bar: null, mark, role, hold: () => () => {} }), [mark, role]);
  return <Bar.Provider value={value}>{children}</Bar.Provider>;
}

export function TitleTabs() {
  const ctx = useContext(Bar);
  const id = useId();
  const hold = ctx?.hold;
  useLayoutEffect(() => hold?.(id), [hold, id]);
  if (!ctx || (ctx.holder !== undefined && ctx.holder !== id)) return null;
  return <div className="mt-4 min-w-0 empty:hidden min-[700px]:w-max min-[700px]:max-w-full">{ctx.bar}</div>;
}

/** The head of a refused page keeps what the picture before it had (LoadingHead): the way back, to a page this role may open, and the height of the tabs.
 *  Nothing moves when the refusal comes. Both stand in a header with the class `group/head`; alone, without the shell, they draw nothing. */
export function RefusedBack({ role }: { role?: string }) {
  const path = usePathname() ?? "";
  return useContext(Bar)?.mark && hasWayBack(path) ? <BackLink {...wayBackFrom(path, role)} /> : null;
}
/** The way out of a refused page: the first page of the role, by the name it has in the menu. */
export function RefusedHome({ role, className }: { role?: string; className: string }) {
  const own = useContext(Bar)?.role;
  const at = role ?? own;
  const home = at && Object.hasOwn(ROLE_LABEL, at) ? landingFor(at as Role) : undefined;
  return <Link href={home?.href ?? "/"} prefetch={false} className={className}>{`Buka ${home?.label ?? "Halaman Utama"}`}</Link>;
}
/** `under`: not in the header but the next thing after it; the gap of the page stands for the margin. */
export function RefusedTabs({ role, under = false }: { role?: string; under?: boolean }) {
  const path = usePathname() ?? "";
  return useContext(Bar)?.mark && (hasBar(path) || hasOwnTabs(path, role)) ? <div aria-hidden="true" className={cn("h-[var(--target)] low:hidden", under ? "hidden [[data-slot=page-header]:not(:has([data-slot=page-tabs]))+&]:block" : "mt-4 group-has-data-[slot=page-tabs]/head:hidden")} /> : null;
}

/** The place of a page's own tabs while it loads. Beside the tabs of sibling pages it is not drawn: that line has its height already. */
export function OwnTabsPlace({ at }: { at?: string }) {
  const role = useContext(Bar)?.role;
  const here = usePathname() ?? "";
  return hasOwnTabs(at ?? here, role) ? <Skeleton className="mt-4 h-[var(--target)] w-72 max-w-full rounded-[10px] group-has-data-[slot=page-tabs]/head:hidden low:mt-0" /> : null;
}

function RecordPlace({ person, facts }: RecordHead) {
  return (
    <div className="grid min-w-0 gap-4 rounded-[var(--radius-group)] border border-border bg-card p-[16px] min-[700px]:p-[24px]">
      <div className={cn("flex min-w-0 items-center gap-4", person ? "min-h-16" : "min-h-[3.375rem]")}>
        <Skeleton className={cn("shrink-0", person ? "size-16 rounded-full" : "size-[44px] rounded-[10px]")} />
        <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)]"><Skeleton className="my-1 h-6 w-56 max-w-full" /><Skeleton className="my-0.5 h-4 w-80 max-w-full" /></div>
      </div>
      {facts && <div className="flex min-w-0 gap-8 border-t border-border pt-4"><Skeleton className="h-[2.375rem] w-28" /><Skeleton className="h-[2.375rem] w-28" /></div>}
    </div>
  );
}

function PagePlace({ at, bar }: { at?: string; bar: React.ReactNode }) {
  return (
    <>
      <div className={HEAD_LINE}>
        <TitleMark />
        <div className={HEAD_BODY}><span className={HEAD_TITLE}><Skeleton className="my-1 h-6 w-56 max-w-full" /></span><span className="order-1 basis-full low:hidden"><Skeleton className="my-0.5 h-4 w-80 max-w-full" /></span></div>
      </div>
      <OwnTabsPlace at={at} />
      {bar && <div className="mt-4 min-w-0 empty:hidden min-[700px]:w-max min-[700px]:max-w-full low:mt-0">{bar}</div>}
    </>
  );
}

/** The head of a page that is still loading (LoadingList): what follows from the address stands at once (the plate, the tabs of its sibling pages, the
 *  place of the way back, the card of a record), only the words are missing. It never takes the tabs from a title (`holder`). A record that will
 *  stand beside its list has the head of the list on a wide page; `alone` when this part is the record itself. */
export function LoadingHead({ alone = false }: { alone?: boolean }) {
  const ctx = useContext(Bar);
  const path = usePathname() ?? "";
  const bar = ctx && ctx.holder === undefined ? ctx.bar : null;
  const card = ctx?.mark ? recordHead(path) : undefined;
  const list = ctx?.mark && !alone ? listBeside(path) : undefined;
  const back = ctx?.mark && hasWayBack(path) && <Skeleton data-slot="page-back" className="my-[calc((var(--target)-1rem)/2)] h-4 w-24" />;
  const page = <>{back}{card ? <RecordPlace {...card} /> : <PagePlace bar={list ? null : bar} />}</>;
  if (!list) return page;
  return (
    <>
      <div className="grid min-w-0 @t4/page:hidden">{page}</div>
      <div className="hidden min-w-0 @t4/page:grid"><PagePlace at={list} bar={bar} /></div>
    </>
  );
}
