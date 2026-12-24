// The browser's half of masuk/after.ts: the address a person wanted before they had to sign in, kept in this tab only.
import { forgetPage, lastPage, lastStaff, rememberPage } from "../../../components/shell/last-page";
import type { SignInMemory, SignInWay } from "./after";

const KEY = "masuk.ke";
const wanted = (value?: string | null): string => {
  try {
    if (value === null) sessionStorage.removeItem(KEY);
    else if (value !== undefined) sessionStorage.setItem(KEY, value);
    return sessionStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
};

/** /masuk?ke=<path>: read once and taken out of the address bar. */
export function readWanted(): void {
  const url = new URL(window.location.href);
  const ke = url.searchParams.get("ke");
  if (ke === null) return;
  wanted(ke);
  url.searchParams.delete("ke");
  window.history.replaceState(window.history.state, "", url.pathname + url.search);
}

export type NextStep = (memory: SignInMemory) => Promise<SignInWay>;
/** Opens the next page with a full load: no page the client router kept under the previous session is used again. */
export async function goOn(next: NextStep | undefined, home: string): Promise<void> {
  let to = home;
  if (next) {
    try {
      const way = await next({ wanted: wanted(), page: lastPage(), staff: lastStaff() });
      to = way.to;
      if (way.keep) rememberPage(way.keep.staff, way.keep.page);
      else forgetPage();
      if (!/^\/(aktifkan-2fa|undangan|terkunci|masuk)/.test(to)) wanted(null); // still on the way there: kept
    } catch {
      // The sign-in itself is done; `home` asks the server again.
    }
  }
  window.location.replace(to);
}

/** Signed out on purpose, perhaps for somebody else: nothing of this person stays. */
export function forgetWay(): void {
  wanted(null);
  forgetPage();
}
