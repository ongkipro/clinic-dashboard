"use client";
// Unsaved edits of an editor that another control depends on (HYG-AUDIT-86; system review UIA-01, UIB-05): Tanda Tangani signs the
// stored draft, so it waits while the SOAP form or the letter draft on screen differs from what this page last stored or loaded. An
// editor form is tracked under its id: it is unsaved while its fields differ from what it showed after its last successful answer.
// React resets uncontrolled fields after every form action (requestFormReset, success or refusal), so after a successful answer the
// form shows what was stored; after a refusal the editor returns the typed values as its defaults (so the reset keeps them) and the
// comparison keeps the earlier snapshot, so they stay unsaved, and the refusal is offered beside the dependent control. While any editor
// is unsaved, reloading or closing the page asks first (beforeunload), and so does a link to another page of the app or to this page for
// another query (another tab, week or branch).
// lazy: links and DateSteps' calendar (via mayLeave), not the browser's Back and not other router.push calls (a router.push is not
// caught by itself); another tab's save is not seen (HYG-AUDIT-90: the signing transaction checks the version the page showed).
import { type RefObject, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";

const QUESTION = "Perubahan belum disimpan. Tetap pindah halaman?";
const unsaved = new Map<string, string>(); // editor id -> what a link asks
const refused = new Map<string, string>();
const listeners = new Set<() => void>();
const notify = () => { for (const l of listeners) l(); };
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};
let agreed = false; // a link that loads the whole page asked already
const askBeforeLeaving = (e: BeforeUnloadEvent) => {
  if (agreed) return;
  e.preventDefault();
  e.returnValue = true; // older browsers ask only when returnValue is set
};

type Click = Pick<MouseEvent, "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;
/** Whether a plain click on `link` takes this page of the app away. Another site is not asked about here: beforeunload does. */
export function leavesThisPage(click: Click, link: { href: string; target: string; download?: string }, here: string): boolean {
  if (click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey || link.download || (link.target && link.target !== "_self")) return false;
  const [to, at] = [new URL(link.href, here), new URL(here)];
  return to.origin === at.origin && (to.pathname !== at.pathname || to.search !== at.search);
}
/** The question before this page is left: a link asks it, and so does a control that leaves by router.push. True: go on. */
export function mayLeave(): boolean {
  if (unsaved.size === 0) return true;
  agreed = window.confirm([...unsaved.values()][0]);
  if (agreed) setTimeout(() => { agreed = false; }, 1000);
  return agreed;
}
const askBeforeLink = (e: MouseEvent) => {
  const link = e.target instanceof Element ? e.target.closest("a[href]") : null;
  if (!(link instanceof HTMLAnchorElement) || !leavesThisPage(e, link, window.location.href)) return;
  if (!mayLeave()) e.preventDefault(); // next/link leaves a click alone that was already prevented
};

function mark(id: string, on: boolean, question = QUESTION) {
  if (on === unsaved.has(id)) return;
  if (on) unsaved.set(id, question);
  else unsaved.delete(id);
  if (on && unsaved.size === 1) {
    window.addEventListener("beforeunload", askBeforeLeaving);
    window.addEventListener("click", askBeforeLink, true);
  }
  if (unsaved.size === 0) {
    window.removeEventListener("beforeunload", askBeforeLeaving);
    window.removeEventListener("click", askBeforeLink, true);
  }
  notify();
}

function refuse(id: string, error: string | undefined) {
  if ((refused.get(id) ?? undefined) === error) return;
  if (error) refused.set(id, error);
  else refused.delete(id);
  notify();
}

/** True while the editor form `id` shows edits that are not stored yet. */
export function useUnsaved(id: string): boolean {
  return useSyncExternalStore(subscribe, () => unsaved.has(id), () => false);
}

/** The first editor whose id begins with `prefix` and shows edits that are not stored yet; an empty prefix finds none. */
export function useUnsavedUnder(prefix: string): string | undefined {
  return useSyncExternalStore(subscribe, () => (prefix ? [...unsaved.keys()].find((id) => id.startsWith(prefix)) : undefined), () => undefined);
}

/** The editor's last refusal, until its next successful answer (shown beside the control that waits for it). */
export function useUnsavedRefusal(id: string): string | undefined {
  return useSyncExternalStore(subscribe, () => refused.get(id), () => undefined);
}

// The idempotency key rotates after every answer and an authenticator code is typed per attempt: neither is an edit.
const VOLATILE = new Set(["key", "totp_code"]);
const snapshot = (form: HTMLFormElement) =>
  JSON.stringify([...new FormData(form)].filter(([k]) => !VOLATILE.has(k)).map(([k, v]) => [k, typeof v === "string" ? v : v.name]));

/** Tracks the form in `ref` as `id`; `answer` is that form's action state (a new object per answer, `ok` on success). */
export function useTrackUnsaved(id: string, ref: RefObject<HTMLFormElement | null>, answer: { ok?: string; error?: string }) {
  const stored = useRef<string | null>(null);
  const seen = useRef<object | null>(null);
  // A layout effect: the snapshot is taken in the commit that applied the answer and its reset, before the browser takes another key.
  useLayoutEffect(() => {
    const form = ref.current;
    if (!form) return;
    // Only a new answer moves the snapshot: a page kept in <Activity> (cacheComponents) or behind Suspense disconnects and reconnects
    // its effects when it is shown again (Back), and that reconnect must not take unsaved text as stored.
    const fresh = answer !== seen.current;
    seen.current = answer;
    if (stored.current === null || (fresh && answer.ok)) stored.current = snapshot(form);
    refuse(id, answer.error); // also after a reconnect: hiding the page cleared it
    const check = () => mark(id, snapshot(form) !== stored.current);
    check();
    // Pickers (FormSelect, comboboxes) set a hidden input without input or change events: watch its value attribute (a hidden input's
    // value reflects the attribute) and fields that come and go (a template's fields).
    const watch = new MutationObserver(check);
    watch.observe(form, { subtree: true, childList: true, attributes: true, attributeFilter: ["value"] });
    form.addEventListener("input", check);
    form.addEventListener("change", check);
    return () => {
      watch.disconnect();
      form.removeEventListener("input", check);
      form.removeEventListener("change", check);
    };
  }, [id, ref, answer]);
  useEffect(() => () => { mark(id, false); refuse(id, undefined); }, [id]);
}

/** For a form that counts its own edits (the week grid of Jadwal Staf): unsaved while `on`; a link asks `question`. */
export function useUnsavedWhile(id: string, on: boolean, question: string) {
  useEffect(() => {
    if (!on) return;
    mark(id, true, question);
    return () => mark(id, false);
  }, [id, on, question]);
}
