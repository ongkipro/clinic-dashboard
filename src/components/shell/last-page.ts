// The address this tab was last on, for the way back from the lock screen. Per tab, only on this device; the server checks it (lib/return-to.ts).
const KEY = "shell.page";
export function lastPage(): string {
  try {
    return sessionStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}
export function rememberPage(): void {
  try {
    sessionStorage.setItem(KEY, window.location.pathname + window.location.search);
  } catch {
    // no storage: the unlock ends at the start page
  }
}
