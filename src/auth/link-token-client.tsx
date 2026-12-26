"use client";
// HYG-AUDIT-69 (src/auth/link-token.ts): the browser side of a one-time link. useLinkToken reads `#<token>`, removes it from the
// address bar and history entry with history.replaceState before anything else runs, and keeps it in this tab's sessionStorage for
// at most LINK_KEEP_SECONDS so a reload (or the G-30 sign-in detour) still finds it; the token is never rendered into the page.
// The forms drop it when they submit and put it back only while the link is still usable (sendLink).
import { unstable_rethrow } from "next/navigation";
import { type RefObject, useEffect, useRef, useState } from "react";
import { LINK_KEEP_SECONDS, LINK_TOKEN } from "./link-token";

const key = (base: string) => `link-token:${base}`;

export function keepLinkToken(base: string, token: string): void {
  try {
    sessionStorage.setItem(key(base), JSON.stringify({ token, until: Date.now() + LINK_KEEP_SECONDS * 1000 }));
  } catch {
    // Storage blocked (private mode): the token works for this page view only.
  }
}

export function forgetLinkToken(base: string): void {
  try {
    sessionStorage.removeItem(key(base));
  } catch {
    // nothing stored
  }
}

/** Sends a one-time link: out of the tab while the answer is on its way, back in it when the answer leaves the link usable, and also when the
 *  page is left before any answer (no connection, a reload): a link nobody used must not read as "tidak berlaku lagi" afterwards.
 *  `lost`: the answer to show when the server gave none. */
export async function sendLink<T>(base: string, token: string, send: () => Promise<T>, usable: (answer: T) => boolean, lost?: T): Promise<T> {
  const back = () => {
    if (!kept(base)) keepLinkToken(base, token); // a second link pasted meanwhile stays
  };
  forgetLinkToken(base);
  addEventListener("pagehide", back);
  try {
    const answer = await send();
    if (usable(answer)) back();
    return answer;
  } catch (e) {
    unstable_rethrow(e); // the redirect after a success: the link is used
    back();
    if (lost === undefined) throw e;
    return lost;
  } finally {
    removeEventListener("pagehide", back);
  }
}

function kept(base: string): string | null {
  try {
    const raw = sessionStorage.getItem(key(base));
    const v = raw ? (JSON.parse(raw) as { token?: unknown; until?: unknown }) : null;
    if (v && typeof v.token === "string" && typeof v.until === "number" && v.until > Date.now()) return v.token;
  } catch {
    // unreadable: treated as nothing kept
  }
  forgetLinkToken(base);
  return null;
}

export function readLinkToken(base: string): string | null {
  const hash = location.hash.slice(1);
  if (!hash) return kept(base);
  history.replaceState(null, "", base);
  if (!LINK_TOKEN.test(hash)) {
    forgetLinkToken(base);
    return null;
  }
  keepLinkToken(base, hash);
  return hash;
}

/** False once the form is gone: a second link pasted while the first one was on its way. Its late answer then signs nobody in and moves no page. */
export function useStillHere(): RefObject<boolean> {
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  return here;
}

// undefined while the fragment is not read yet (the first render, also on the server); null when there is no usable token.
export function useLinkToken(base: string): string | null | undefined {
  const [token, setToken] = useState<string | null>();
  useEffect(() => {
    const read = () => {
      const t = readLinkToken(base);
      setToken(t && LINK_TOKEN.test(t) ? t : null);
    };
    read();
    // A second link pasted into the same tab changes only the fragment: no new page load.
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, [base]);
  return token;
}
