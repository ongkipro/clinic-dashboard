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
