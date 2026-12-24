// Aktivitas Mencurigakan (rulebook 46, UX-53): owner and auditor only, as Audit Internal, which links here.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { todayJakarta } from "../data";
import { AUDIT_INTERNAL_ROLES } from "../server";
import { loadActivityIn } from "./data";
import { ACTIVITY_PATH, ACTIVITY_TITLE, parseActivity } from "./model";
import { ActivityView, BACK } from "./view";

export const metadata: Metadata = { title: ACTIVITY_TITLE };
type Search = Promise<Record<string, string | string[] | undefined>>;

async function Body({ searchParams }: { searchParams: Search }) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const ctx = rc.kind === "ok" ? rc.active.context : null;
  if (!ctx || !AUDIT_INTERNAL_ROLES.has(ctx.actingRole)) {
    return <ListPage as="section" title={ACTIVITY_TITLE} state={{ kind: "permission", object: "aktivitas mencurigakan", page: "/audit/internal", role: ctx?.actingRole }} />;
  }
  const parsed = parseActivity(await searchParams);
  if (!parsed.ok) {
    if (parsed.reason === "bad-branch") notFound();
    return <ListPage as="section" back={BACK} title={ACTIVITY_TITLE} state={{ kind: "filtered-empty", message: "Periode ini tidak dapat dipakai. Pilih paling lama satu tahun, sampai hari ini.", clearHref: ACTIVITY_PATH }} />;
  }
  const data = await withTenantContext(await appPool(), ctx, (db) => loadActivityIn(db, { ...parsed.query, filters: { ...parsed.query.filters, branchId: parsed.query.filters.branchId ?? ctx.activeBranchId ?? null } })).catch((e) => {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_INVALID_INPUT")) return null;
    throw e;
  });
  if (!data) notFound();
  return <ActivityView data={data} header={ctx.activeBranchId ?? ""} today={todayJakarta()} />;
}

export default function ActivityPage({ searchParams }: { searchParams: Search }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={6} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
