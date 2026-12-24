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
export function rememberPage(staffId: string, page = window.location.pathname + window.location.search): void {
  if (STEPS.includes(page.split("?")[0])) return;
  try {
    sessionStorage.setItem(KEY, `${staffId} ${page}`);
  } catch {
    // no storage: the unlock ends at the start page
  }
}
/** Signed out on purpose, or a new day at the start page. */
export function forgetPage(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // no storage: nothing was kept
  }
}
