"use client";
// A list with its open record beside it (ADAPTIVE.md section 13, how-to in PAGE-PARTS.md). The `layout.tsx` of the list's address hands over
// the list (a parallel route, `@daftar`) and the page: the record at its own address, with its own gate and audit entry, or what stands under the
// list. Until a row is chosen the list has the whole page (owner's audit of 25 Dec, K1: no empty place beside it). With an open record it is one of
// them under tier t4 of the page, as two pages; from t4 the list narrows and stays at the left, with its filter and scroll, while records change,
// because Next keeps a slot that has no page for the new address. The way back of the record opens the whole list again.
// The two columns exist only while the list has something to choose (data-pane, set by ListPage); a record without its list has the whole page.
import { cn } from "cn";
import Link from "next/link";
import { usePathname, useSearchParams, useSelectedLayoutSegments } from "next/navigation";
import { Suspense, useContext, useEffect, useMemo, useRef, useState } from "react";
import { buttonVariants } from "../ui/button";
import { LoadingList } from "../ui/states";
import { Around, ListAt, Within } from "./contexts";
import { NoTitleTabs } from "./title-tabs";

/** Inside the list of a ListRecord: where that list stands, whatever record is open. Else null. */
export const useListPlace = () => useContext(Around);
/** Which part of a ListRecord this stands in; null outside one. */
export const useFramePlace = () => useContext(Within);

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i; // `baru`, `matriks` and other pages under the address stand alone
const LINK = "a[data-record]";
const SKIP = cn(buttonVariants({ variant: "outline", size: "sm" }), "pointer-events-none absolute z-20 [display:var(--skip)] opacity-0 focus:pointer-events-auto focus:opacity-100 print:hidden");
const FRAME = "group/beside relative grid w-full min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 [--skip:none]";
// Only with an open record. At t4 the list is 17em wide, so the record beside it is still 60em (its own t3) on a window of 1440 px and keeps its side
// column: the decision of an approval stays on the first screen. What only stands beside a list reads its display here: inside the record the step `t4/page` counts the record's column.
const TWO = "@t4/page:has-data-[pane=list]:[--skip:inline-flex] @t4/page:has-data-[pane=list]:grid-cols-[17em_minmax(0,1fr)] @t5/page:has-data-[pane=list]:gap-x-6 @t5/page:has-data-[pane=list]:grid-cols-[24em_minmax(0,1fr)] @t6/page:has-data-[pane=list]:grid-cols-[26em_minmax(0,1fr)]";

type Props = { label: string; list: React.ReactNode; children: React.ReactNode };
// The boundary belongs to the frame, which reads the address: without it Next reports every page under a layout of its own as blocking.
export function ListRecord(props: Props) {
  return <Suspense fallback={<LoadingList rows={4} />}><Frame {...props} /></Suspense>;
}

function Frame({ label, list, children }: Props) {
  const path = usePathname();
  const search = useSearchParams().toString();
  const segments = useSelectedLayoutSegments();
  const atList = segments.length === 0;
  const open = segments.length === 1 && ID.test(segments[0]);
  const [query, setQuery] = useState(atList ? search : "");
  if (atList && query !== search) setQuery(search);
  const base = open ? path.slice(0, path.lastIndexOf("/")) : path;
  const place = useMemo(() => ({ path: base, query, current: open ? path : undefined }), [base, query, open, path]);

  const box = useRef<HTMLElement>(null);
  const record = useRef<HTMLDivElement>(null);
  const chosen = useRef<"key" | "press" | null>(null);
  const beside = () => box.current !== null && getComputedStyle(box.current).display === "contents";
  const links = () => [...(box.current?.querySelectorAll<HTMLElement>(LINK) ?? [])].filter((a) => a.offsetParent !== null); // the table and the rows are both in the page
  // Chosen with the keyboard: the reader goes on in the record. A press leaves the focus on its row, also when the table it stood in gave way to the
  // narrow list.
  useEffect(() => {
    if (open && chosen.current === "key") record.current?.focus({ preventScroll: true });
    else if (open && chosen.current && beside() && document.activeElement === document.body) links().find((a) => a.getAttribute("aria-current") === "page")?.focus({ preventScroll: true });
    chosen.current = null;
  }, [path, open]);

  if (!atList && !open) return children;
  return (
    <main data-slot="list-record" data-open={open ? "" : undefined} className={cn(FRAME, open && TWO)}>
      <section
        ref={box}
        aria-label={label}
        data-slot="record-list"
        className={cn("min-w-0 grid-cols-[minmax(0,1fr)] gap-4", open ? "hidden @t4/page:group-has-data-[pane=list]/beside:contents" : "grid")}
        onClick={(e) => {
          const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>(LINK) : null;
          if (!a) return;
          if (a.pathname !== path) chosen.current = e.detail === 0 ? "key" : "press";
          else if (e.detail === 0 && beside()) record.current?.focus({ preventScroll: true });
        }}
        onKeyDown={(e) => {
          const a = e.target instanceof Element ? e.target.closest<HTMLElement>(LINK) : null;
          if (!a || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || !beside()) return;
          const all = links();
          const i = all.indexOf(a);
          e.preventDefault();
          all[e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : Math.min(all.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
        }}
      >
        {open && <button type="button" className={SKIP} onClick={() => record.current?.focus()}>Lewati daftar</button>}
        <Within.Provider value="list"><Around.Provider value={place}>{list}</Around.Provider></Within.Provider>
      </section>
      {/* The record measures its own room: every `/page` step inside it counts this column (tokens.css), not the page. */}
      <div
        ref={record}
        tabIndex={open ? -1 : undefined}
        data-slot="record-pane"
        className={cn("relative grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 rounded-[var(--radius-group)] outline-offset-4 empty:hidden", open && "@t4/page:group-has-data-[pane=list]/beside:[container:page/inline-size]")}
      >
        {open && (
          <button type="button" className={SKIP} onClick={() => { const all = links(); (all.find((a) => a.getAttribute("aria-current") === "page") ?? all[0])?.focus(); }}>Kembali ke daftar</button>
        )}
        <Within.Provider value={open ? "record" : "choose"}><ListAt.Provider value={place}><NoTitleTabs>{children}</NoTitleTabs></ListAt.Provider></Within.Provider>
      </div>
    </main>
  );
}

/** The link of a row to its record. In the list of a ListRecord it says which record is open (its row takes the fill, PICKED). Never loaded
 *  ahead: opening a record can be written to the audit log. */
export function RecordLink({ href, ...rest }: { href: string } & Omit<React.ComponentProps<typeof Link>, "href" | "prefetch" | "ref">) {
  const place = useListPlace();
  const on = place?.current === href.split(/[?#]/)[0];
  const link = useRef<HTMLAnchorElement>(null);
  // Opened from elsewhere, or as the next one after a decision: its row comes into view, in the list alone.
  useEffect(() => {
    const rows = on ? link.current?.closest<HTMLElement>("[data-slot=list-rows]") : null;
    const row = link.current?.closest("li");
    if (!rows || !row || rows.scrollHeight <= rows.clientHeight) return;
    const [view, at] = [rows.getBoundingClientRect(), row.getBoundingClientRect()];
    rows.scrollTop += at.top < view.top ? at.top - view.top : Math.max(0, at.bottom - view.bottom);
  }, [on]);
  return <Link ref={link} href={href} prefetch={false} data-record={place ? "" : undefined} aria-current={on ? "page" : undefined} {...rest} />;
}

/** The name of a page: its h1. Beside an open record the list's own title is not the page's heading any more, the record's is. */
export function PageHeading({ className, children }: { className: string; children: React.ReactNode }) {
  const Tag = useListPlace()?.current ? "p" : "h1";
  return <Tag className={className}>{children}</Tag>;
}
