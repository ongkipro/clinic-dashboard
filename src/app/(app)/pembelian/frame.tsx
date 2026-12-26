// Shared page frame of Pembelian (UX-52): the not-ok states, what was just saved, and what its pages repeat. The other pages of a role come
// from labels.SEGMENTS; the branch from shell/branch-select.
import { branchHref } from "../../../components/shell/branch-select";
import { StatusBadge } from "../../../components/ui/status-badge";
import { cn } from "cn";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ListPage, type ListPageProps } from "../../../components/templates/templates";
import { pageTabsFor } from "../../../components/shell/nav";
import type { Role } from "../../../auth/policy";
import { PilihCabangScene } from "../../../components/art/scenes";
import { buttonVariants } from "../../../components/ui/button";
import { BlockedState, PermissionState, SuccessNotice } from "../../../components/ui/states";
import type { PurchasingContext } from "../../../modules/purchasing/payables/payables";
import { PAGE, READERS, rolesFor, SAVED, type Seg, SEGMENTS } from "./labels";

type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "not-found" };
// page: the list the page belongs to. who: the list or the act whose roles the refusal names; the menu names fewer (B-04).
export function NotOkState({ d, title, page, who, missing = "Data tidak ditemukan di cabang ini." }: { d: NotOk; title: string; page: string; who: Parameters<typeof rolesFor>[0]; missing?: string }) {
  if (d.kind === "redirect") redirect(d.to);
  // a role that uses other Pembelian pages is refused this one only
  if (d.kind === "forbidden") return <PermissionState title={title} object={d.role && READERS.has(d.role) ? `halaman ${title}` : "pembelian"} roles={rolesFor(who)} role={d.role} />;
  if (d.kind === "not-found") return <ListPage as="section" title={title} state={{ kind: "empty", message: missing, action: "Buka Daftar", actionHref: page }} />;
  return <ListPage as="section" title={title} state={{ kind: "empty", message: "Pilih cabang aktif dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang", art: page === "/pembelian/utang" ? undefined : <PilihCabangScene /> }} />;
}
export const wideRole = (role: string) => !["manager", "pharmacist"].includes(role);
export const branchQ = (role: string, branch: string) => (wideRole(role) ? `?cabang=${branch}` : "");
/** The query a list's links carry: nothing while it shows every branch. */
export const listQ = (d: { p: { role: string }; branch: { id: string }; all: boolean }) => (d.all ? "" : branchQ(d.p.role, d.branch.id));
/** A form needs one branch. The header names it; under "Semua Cabang" the page asks (owner question 14). */
export function AskBranch({ branches, path, ask = "Untuk cabang mana?", about = "Isian ini untuk satu cabang saja.", keep }: { keep?: Record<string, string | undefined>; ask?: string; about?: string; branches: readonly { id: string; name: string }[]; path: string }) {
  return (
    <section aria-labelledby="pilih-cabang" className={card}>
      <h2 id="pilih-cabang" className="m-0 text-base font-semibold text-foreground">{ask}</h2>
      <p className={muted}>{`Anda sedang melihat semua cabang. ${about}`}</p>
      <div className="flex min-w-0 flex-wrap gap-2">
        {branches.map((b) => <Link key={b.id} href={keep ? branchHref(path, b.id, keep) : `${path}${path.includes("?") ? "&" : "?"}cabang=${b.id}`} className={cn(buttonVariants({ variant: "outline" }), "no-underline")}>{b.name}</Link>)}
      </div>
    </section>
  );
}
// PO and Penerimaan are two halves of one menu page. Under the shared tab bar they are a choice in the toolbar row, so no second row of tabs
// stands under the first; a role without that tab bar gets every page it may open as tabs. A page that is not in the menu of a role with that
// bar (the manager on Pemasok, Retur and Utang) shows the same bar and the same choice, so the tabs do not change from page to page.
export const siblings = (role: string, active: Seg, q: string): Pick<ListPageProps, "tabs" | "sort" | "sortLabel"> => {
  const items = SEGMENTS(role, active, q);
  const bar = pageTabsFor(role as Role, "po");
  if (bar.length === 0) return { tabs: items };
  if (PAGE[active] === "po") return { sort: items, sortLabel: "Bagian" };
  if (bar.some((t) => t.id === PAGE[active])) return { tabs: items };
  return { tabs: bar.map((t) => ({ label: t.label, href: `${t.href}${q}`, active: t.id === "po" })), sortLabel: "Bagian",
    sort: SEGMENTS(role, "po", q).map((s) => ({ ...s, active: s.href.split("?")[0] === `/pembelian/${active}` })) };
};
export const Main = ({ children }: { children: React.ReactNode }) => (
  <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{children}</main>
);
export const card = "grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[1180px]:p-6";
/** Under a record: what takes it back or closes it, behind a closed row. A card, so the page ends on its frame. */
export const FOOT_CARD = "@container min-w-0 rounded-[var(--radius-group)] border border-border bg-card px-4 py-2 empty:hidden min-[1180px]:px-6";
export const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground [overflow-wrap:anywhere]";
export const link = "inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center font-medium text-primary no-underline hover:underline [overflow-wrap:anywhere]";

// A link in the facts under a record's title: ink, and its 44 px reach into the gaps around it.
/** A receipt that was corrected: its badge, and its quantity or value struck through, so nobody adds it to the rest. */
export const Corrected = () => <StatusBadge tone="locked">Dikoreksi</StatusBadge>;
export const Counted = ({ not, children }: { not?: boolean; children: React.ReactNode }) => (not ? <s className="text-muted-foreground">{children}</s> : <>{children}</>);
export const factLink = "-my-3 inline-block py-3 text-foreground underline underline-offset-2 [overflow-wrap:anywhere]";

export const Saved = ({ ok }: { ok: string | string[] | undefined }) =>
  typeof ok === "string" && Object.hasOwn(SAVED, ok) ? <SuccessNotice message={SAVED[ok]} /> : null;

// An order or a receipt needs a supplier and an item to choose; without them the form would only refuse. null: both are there.
export function nothingToOrder(p: PurchasingContext): React.ReactNode {
  if (!p.suppliers.some((s) => s.active)) return (
    <>
      <BlockedState reason="Belum ada pemasok aktif" unblock={p.can_supplier ? "Tambahkan pemasok dulu, lalu buka halaman ini lagi" : "Minta bagian Pembelian menambahkan pemasok"} />
      {p.can_supplier && <Link href="/pembelian/pemasok/baru" className={`${link} justify-self-start`}>Tambah Pemasok</Link>}
    </>
  );
  if (p.items.length === 0) return (
    <>
      <BlockedState reason="Belum ada item di Master Item" unblock="Tambahkan item dulu, lalu buka halaman ini lagi" />
      <Link href="/stok/item" className={`${link} justify-self-start`}>Buka Master Item</Link>
    </>
  );
  return null;
}
