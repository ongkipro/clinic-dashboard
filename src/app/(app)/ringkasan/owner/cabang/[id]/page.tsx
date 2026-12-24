// Detail cabang (UX-37, PR-33a; T-109): the same cards as Ringkasan Owner for ONE branch, from the consolidated readers' per-branch answers. Owner only. A branch id that
// is not one of this clinic's branches — another tenant's included — is not-found (TEN-1), never forbidden and never data.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { DashboardSkeleton } from "../../../../../../components/dashboard/skeleton";
import { ListPage } from "../../../../../../components/templates/templates";
import { BRANCH_LOADING } from "../../cells";
import { leagueHref } from "../../compose";
import { loadDetail } from "../../data";
import { periodTabs } from "../../period";
import { BranchDetail } from "../../view";

export const metadata: Metadata = { title: "Detail Cabang" };
type SP = Record<string, string | string[] | undefined>;

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  const r = await loadDetail(id, { periode: typeof sp.periode === "string" ? sp.periode : undefined });
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "not-found") notFound();
  if (r.kind !== "ok") return <ListPage as="section" title="Cabang" state={{ kind: "permission", object: "cabang", page: "/ringkasan/owner" }} />;
  const filters = periodTabs(r.periods.kind, (k) => `/ringkasan/owner/cabang/${r.branch.id}?periode=${k}`);
  return <BranchDetail as="section" branch={r.branch.name} backHref={leagueHref(r.periods.kind)} filters={filters} period={{ label: r.periods.label, basis: r.periods.basis, previousLabel: r.periods.previousLabel, comparison: r.periods.comparison, whole: r.periods.whole }} target={r.target} state={{ kind: "ready", data: r.data }} />;
}

export default function CabangDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  return (
    <main className="mx-auto grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<DashboardSkeleton title="Cabang" cells={BRANCH_LOADING} detail foot />}>
        <Body params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
