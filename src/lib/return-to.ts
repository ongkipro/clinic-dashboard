// The way back to the page a person came from (PLAN.md rank 9). `dari` is typed by the browser, so it is never followed as given: only the
// exact shape of a page on this list, with a UUID, is accepted; anything else (another host, a scheme, a query, an encoded slash) is no origin
// and the page keeps its own list as the way back.
const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ORIGINS: { path: RegExp; label: string }[] = [
  { path: new RegExp(`^/ruang/${ID}$`), label: "Kembali ke Ruang Tindakan" },
  { path: new RegExp(`^/pemeriksaan/${ID}$`), label: "Kembali ke Lembar Pemeriksaan" },
  { path: new RegExp(`^/permintaan/${ID}$`), label: "Kembali ke Permintaan Klinis" },
];

export type ReturnTo = { href: string; label: string };
export function returnTo(dari: string | string[] | undefined): ReturnTo | null {
  if (typeof dari !== "string") return null;
  const o = ORIGINS.find((x) => x.path.test(dari));
  return o ? { href: dari, label: o.label } : null;
}

// The page a locked screen was on (/terkunci). The address comes from the browser's own memory of that tab, so it is checked like any other:
// a path of the clinic app, by its first word, and nothing else (no other host, no scheme, no sign-in step, no API); otherwise the start.
export function lockedPage(from: unknown, areas: ReadonlySet<string>): string {
  if (typeof from !== "string" || from.length > 500 || !/^\/[a-z]/.test(from) || /[\\\s\x00-\x1f]/.test(from)) return "/";
  const at = new URL(from, "http://app.invalid");
  return at.origin === "http://app.invalid" && areas.has(at.pathname.split("/")[1]) ? at.pathname + at.search : "/";
}

/** Request header with the address of the page being opened; set by src/proxy.ts on the app host for every request. */
export const PAGE_HEADER = "x-page";
/** The sign-in screen for a page opened without a session: it carries the wanted address, which is checked again after the sign-in. */
export function signInFor(page: string | null): string {
  return withPage("/masuk", page);
}
/** The same for the lock screen: a page opened in a new tab while the session is locked has no memory of its own (AU-people-settings-19). */
export const unlockFor = (page: string | null): string => withPage("/terkunci", page);
const withPage = (step: string, page: string | null) => (page && /^\/[a-z]/.test(page) && page.length <= 500 ? `${step}?ke=${encodeURIComponent(page)}` : step);
