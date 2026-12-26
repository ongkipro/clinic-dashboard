// Audit Internal (UX-53, PR-63; rulebook 46; AU-people-settings-33): what is worth a look this month, with who asked and who approved, under the four figures of the
// month. Owner and auditor only. The lists behind the figures are /audit/internal/rincian; the former address of these activities sends on (aktivitas/page.tsx).
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { loadAuditInternalIn, todayJakarta } from "./data";
import { AUDIT_INTERNAL_ROLES } from "./server";
import { loadActivityIn } from "./aktivitas/data";
import { ACTIVITY_PATH, ACTIVITY_TITLE, parseActivity } from "./aktivitas/model";
import { ActivityView } from "./aktivitas/view";

export const metadata: Metadata = { title: ACTIVITY_TITLE };
type Search = Promise<Record<string, string | string[] | undefined>>;

async function Body({ searchParams }: { searchParams: Search }) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const ctx = rc.kind === "ok" ? rc.active.context : null;
  if (!ctx || !AUDIT_INTERNAL_ROLES.has(ctx.actingRole)) {
    return <ListPage as="section" title={ACTIVITY_TITLE} state={{ kind: "permission", object: "audit internal", page: "/audit/internal", role: ctx?.actingRole }} />;
  }
  const parsed = parseActivity(await searchParams);
  if (!parsed.ok) {
    if (parsed.reason === "bad-branch") notFound();
    return <ListPage as="section" title={ACTIVITY_TITLE} state={{ kind: "filtered-empty", message: "Periode ini tidak dapat dipakai. Pilih paling lama satu tahun, sampai hari ini.", clearHref: ACTIVITY_PATH }} />;
  }
  const { query } = parsed;
  const filters = { ...query.filters, branchId: query.filters.branchId ?? ctx.activeBranchId ?? null };
  const read = await withTenantContext(await appPool(), ctx, async (db) => ({
    data: await loadActivityIn(db, { ...query, filters }),
    figures: query.people ? undefined : await loadAuditInternalIn(db, filters), // the view per person has its own 30 days
  })).catch((e) => {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_INVALID_INPUT")) return null;
    throw e;
  });
  if (!read) notFound();
  return <ActivityView data={read.data} figures={read.figures} header={ctx.activeBranchId ?? ""} today={todayJakarta()} />;
}

export default function AuditInternalPage({ searchParams }: { searchParams: Search }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={6} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
