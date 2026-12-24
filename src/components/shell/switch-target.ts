// Where the header's branch switch ends (modules/org/context/actions.ts): on the page the user was on. The address comes from the browser, so
// it is only used as far as it names a page of this role: same origin, in the menu, below a menu page or a Saya page; anything else gives the
// role's start page. `cabang` is dropped, because it would show the old branch again. A record that belongs to one branch (a bill, a visit)
// gives way to its list: the new branch has no such record.
import type { Role } from "../../auth/policy";
import { BELOW, currentPageId, landingFor, menuFor, NAV, placeOf, SAYA, sayaFor } from "./nav";

const HERE = "http://same-origin.invalid";
const RECORD = /\/(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?=\/|$)/i;
// Records of the whole clinic: they stay when the branch changes.
const CLINIC_WIDE = ["/pasien/", "/staf/", "/katalog/", "/layanan/", "/situs/", "/templat/dokumen/", "/pengaturan/", "/pembelian/pemasok/", "/stok/item/"];

export function switchTarget(role: Role, from: unknown): string {
  const start = landingFor(role).href;
  if (typeof from !== "string" || !from.startsWith("/") || from.length > 2000 || !URL.canParse(from, HERE)) return start;
  const url = new URL(from, HERE);
  if (url.origin !== HERE) return start;
  const path = url.pathname;
  const mine = [...menuFor(role).flatMap((g) => g.pages), ...sayaFor(role)];
  const every = [...BELOW, ...mine, ...NAV.flatMap((g) => g.pages), ...SAYA];
  const page = every.find((p) => p.id === currentPageId(path, every, url.searchParams));
  // A page of another role refuses this one, whatever the branch.
  const below = page && BELOW.includes(page) && (page.href === "/saya" || placeOf(role, path, sayaFor(role)).current);
  if (!page || !(below || mine.some((p) => p.id === page.id))) return start;
  if (RECORD.test(path) && !CLINIC_WIDE.some((p) => path.startsWith(p))) return page.href;
  url.searchParams.delete("cabang");
  return `${path}${url.search}`;
}
