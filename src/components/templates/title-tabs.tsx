"use client";
// The tabs of sibling pages stand under the page's title (VOLUM-CONTRACT Page). The app layout knows the tabs, the page knows its title:
// TitleTabsProvider (layout) holds the bar, TitleTabs (inside PageTitle) shows it. The first title on the page takes it, so it never shows
// twice; a page that has shown no title for a moment gets it at the top of the content, so it never vanishes.
import { usePathname } from "next/navigation";
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useState } from "react";
import { subjectOf } from "../shell/nav";
import { Tile } from "../ui/tile";
import { Bar, type Hold } from "./contexts";

const WAIT_MS = 400; // longer than a page that streams its title in, so the tabs do not jump

export function TitleTabsProvider({ bar, mark, children }: { bar: React.ReactNode; mark?: React.ReactNode; children: React.ReactNode }) {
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
    const t = setInterval(() => setAlone(!document.querySelector('[data-slot="page-header"] [data-slot="page-tabs"]')), WAIT_MS);
    return () => {
      clearInterval(t);
      setAlone(false);
    };
  }, [none]);
  const value = useMemo(() => ({ bar, mark, holder: titles[0], hold }), [bar, mark, titles, hold]);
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
  return mark ? <span className="-my-1.5 -mr-1 shrink-0 max-[699px]:hidden print:hidden">{mark}</span> : null;
}

/** The plate at the head of a record about a thing: its own icon in the colour of the area it stands in. A person has round initials. */
export function RecordMark({ icon }: { icon: React.ReactNode }) {
  // the fragment: an element from the server may arrive as a promise of one
  return <Tile size="lg" solid icon={<>{icon}</>} subject={subjectOf(usePathname() ?? "")} />;
}

/** Around a record that stands beside its list: the tabs belong to the list's title, so no title in here takes or shows them.
 *  `plain`: the title has the initials of a person beside it already, so no plate either. */
export function NoTitleTabs({ plain = false, children }: { plain?: boolean; children: React.ReactNode }) {
  const area = useContext(Bar)?.mark;
  const mark = plain ? undefined : area;
  const value = useMemo(() => ({ bar: null, mark, hold: () => () => {} }), [mark]);
  return <Bar.Provider value={value}>{children}</Bar.Provider>;
}

export function TitleTabs() {
  const ctx = useContext(Bar);
  const id = useId();
  const hold = ctx?.hold;
  useLayoutEffect(() => hold?.(id), [hold, id]);
  if (!ctx || (ctx.holder !== undefined && ctx.holder !== id)) return null;
  // From a tablet on the tabs may be wider than a page that ends early (a form): 100cqi is the room inside the panel.
  return <div className="mt-4 min-w-0 empty:hidden min-[700px]:w-max min-[700px]:max-w-[max(100%,100cqi)]">{ctx.bar}</div>;
}
