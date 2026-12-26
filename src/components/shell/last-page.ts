// The address this tab was last on, for the way back from the lock screen, from a sign-in after the session ended, and from Saya › Ganti
// Cabang (a step on the way, so it is not remembered itself). Kept with the member of staff it was drawn for: after a change of person nobody
// lands on the page of the one before. Per tab, only on this device; the server checks it (lib/return-to.ts).
const KEY = "shell.page";
const STEPS = ["/saya/cabang", "/saya/klinik"];
const saved = (): string[] => {
  try {
    return (sessionStorage.getItem(KEY) ?? "").split(" ", 2);
  } catch {
    return [];
  }
};
export const lastPage = (): string => saved()[1] ?? "";
export const lastStaff = (): string => saved()[0] ?? "";
/** The address opened without a session (/masuk?ke=), until a sign-in uses it ((auth)/masuk/way.ts). */
export const WANTED = "masuk.ke";
let over = false; // signed out: the page is still drawn for a moment, and its clock would remember it again. A full load starts anew.
/** Without `page`: the shell has drawn the address of this tab for this person, so no other address is wanted any more. */
export function rememberPage(staffId: string, page?: string): void {
  if (over && page === undefined) return;
  try {
    if (page === undefined) sessionStorage.removeItem(WANTED);
    page ??= window.location.pathname + window.location.search;
    if (STEPS.includes(page.split("?")[0])) return;
    sessionStorage.setItem(KEY, `${staffId} ${page}`);
  } catch {
    // no storage: the unlock ends at the start page
  }
}
/** Signed out on purpose, or a new day at the start page. */
export function forgetPage(): void {
  over = true;
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // no storage: nothing was kept
  }
}

/** This browser's session was locked or ended at this time: the other tabs (activity.tsx) ask the server and cover themselves. */
export const LOCKED = "shell.locked";
export function sayLocked(): void {
  try {
    localStorage.setItem(LOCKED, String(Date.now()));
  } catch {
    // no storage: every tab finds out for itself
  }
}
