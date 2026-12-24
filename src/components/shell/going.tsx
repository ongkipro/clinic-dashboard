"use client";
// A pressed link shows it until its page is there. The pages of the app are read on every visit, so between the press and the new page there
// is a moment in which nothing else changes. The link gets data-pressed: the chip of a tab row or menu moves to it, a card, a row and a
// button keep their pressed look (globals.css, styles/layer.css), and after .12 s a line runs under the top bar ([data-going] on <html>).
// Only for a page of this app that next/link fetches; the browser shows a full load itself. Mounted once in the clinic layout.
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { leavesThisPage } from "../ui/unsaved";

const GIVE_UP_MS = 15_000; // a page that never came: the link must not look pressed for ever

let link: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
function done() {
  clearTimeout(timer);
  link?.removeAttribute("data-pressed");
  link = null;
  document.documentElement.removeAttribute("data-going");
}

export function Going() {
  const path = usePathname();
  const query = useSearchParams();
  useEffect(done, [path, query]);
  useEffect(() => {
    let refused: Event | null = null; // the question about unsaved edits (ui/unsaved.ts) kept the reader here
    const before = (e: MouseEvent) => { refused = e.defaultPrevented ? e : null; };
    const press = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      // next/link cancels the browser's own load, so a press nobody cancelled is a full load or a download.
      if (!(a instanceof HTMLAnchorElement) || !e.defaultPrevented || e === refused || !leavesThisPage(e, a, window.location.href)) return;
      done();
      link = a;
      a.setAttribute("data-pressed", "");
      document.documentElement.setAttribute("data-going", "");
      timer = setTimeout(done, GIVE_UP_MS);
    };
    document.addEventListener("click", before, true); // after the window's own listeners, before the link's
    window.addEventListener("click", press); // after the link's
    window.addEventListener("popstate", done);
    return () => {
      document.removeEventListener("click", before, true);
      window.removeEventListener("click", press);
      window.removeEventListener("popstate", done);
      done();
    };
  }, []);
  return null;
}
