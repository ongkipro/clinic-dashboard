// Whether a role has the page behind a link in its menu, so that a page can show plain text instead of a link that ends in a refusal
// (GAPS N00). The roles are the menu's own (nav.ts); this grants nothing, each page still checks its reader.
// A record or a form below a page ("/keluhan/{id}") is answered by the nearest menu page above it, which may be too generous for a form that
// only some of its readers may open: check that form's own rule. A page that also admits roles without a menu row gives those roles false.
// A page with no menu page above it is answered by the entry it belongs to (BELOW: "/templat/dokumen"), and an address that only sends the
// user on ("/stok") by the pages below it.
import type { Role } from "../auth/policy";
import { BELOW, currentPageId, NAV, SAYA } from "../components/shell/nav";

const PAGES = [...NAV.flatMap((g) => g.pages), ...SAYA];

export function mayOpen(role: string, href: string): boolean {
  const [path, query] = href.split("#")[0].split("?");
  const id = currentPageId(path, PAGES, new URLSearchParams(query));
  const address = PAGES.find((p) => p.id === id)?.href;
  const parents = BELOW.find((p) => p.id === currentPageId(path, BELOW))?.parent ?? [];
  // Several rows can share one address (the role homes on /ringkasan/peran), each with its own roles.
  const rows = PAGES.filter((p) => (address ? p.href === address : parents.includes(p.id) || p.href.startsWith(`${path}/`)));
  return rows.some((p) => p.roles.includes(role as Role));
}
