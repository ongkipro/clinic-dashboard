// Ringkasan CS (UX-36, PR-33e; T-113): the page body, in a module of its own because a Next page file may export nothing but its default and metadata: the tests run exactly this function, with
// `next/navigation` stood in for (redirect and notFound throw, as in a request). loadCsPage gates the role (central CS only: the nav row) BEFORE the tenant transaction opens; this maps its answer:
// redirect, the permission state (a title and a message: no figure, no link), Next's not-found for another tenant's ?cabang= (TEN-1, neutral, noindex), or the summary with the branch tabs.
// The branch tabs are local, not the Kasir's BranchChips: that one lists only branches, and this page is valid WITHOUT ?cabang= (Semua Cabang), so a branch tab alone would leave no way back to the
// whole clinic. They sit in the page header, above the figures they filter.
import { notFound, redirect } from "next/navigation";
import { ListPage } from "../../../../components/templates/templates";
import type { LinkTabItem } from "../../../../components/ui/link-tabs";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import { loadCsPage } from "./data";
import { PATH } from "./load";
import { CsSummary } from "./view";

export type SearchParams = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export function scopeTabs(branches: { id: string; name: string }[], active: string | null): LinkTabItem[] {
  if (branches.length < 2) return [];
  return [{ label: "Semua Cabang", href: PATH, active: active === null }, ...branches.map((b) => ({ label: b.name, href: `${PATH}?cabang=${b.id}`, active: b.id === active }))];
}

export async function csBody(searchParams: Promise<SearchParams>) {
  const sp = await searchParams;
  const r = await loadCsPage({ cabang: one(sp.cabang) });
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "not-found") notFound(); // another tenant's branch id (TEN-1)
  if (r.kind === "forbidden") return <ListPage as="section" title="Ringkasan CS" state={{ kind: "permission", object: "ringkasan CS", page: "/ringkasan/cs", role: r.role }} />;
  return <><WorklistRefresh /><CsSummary as="section" {...r.props} tabs={scopeTabs(r.branches, r.branchId)} /></>;
}
