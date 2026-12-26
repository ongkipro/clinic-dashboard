// Ringkasan per peran (UX-60, 19 §2.1; T-107): one route for the five role homes. The nurse and the therapist start on Ruang Tindakan (AU-clinical-17), so a saved address of theirs is sent on. The navigation (src/components/shell/nav.ts)
// links Ringkasan Klinis, Marketing, Apotek, Pembelian and Audit all to /ringkasan/peran; this page picks the home by the
// server-resolved acting role. Any other role gets the permission state (NAV-1); each home's readers re-check the role in SQL.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { DashboardSkeleton, type SkeletonCell } from "../../../../components/dashboard/skeleton";
import { PageTitle, StateView } from "../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import type { ActingContext } from "../../../../modules/org/identity";
import { type RoleHome, roleHome } from "../../../../modules/reporting/dashboards/dashboards";
import { type CashDifferences, cashDifferences, loadAuditInternalIn, parseAuditFilters } from "../../audit/internal/data";
import { AuditLists } from "./audit-lists";
import { MARKETING_LOADING } from "./marketing-cells";
import { RoleHomeView } from "./role-home-view";
import { type ApotekWaiting, apotekWaiting, type KlinisWaiting, klinisWaiting, type PembelianWaiting, pembelianWaiting } from "./waiting";
import { logFailure } from "../../../../lib/log";

// F1-20: these menu entries share this route, so the tab title names the home the acting role sees ("Ringkasan Marketing — …"). The
// (app) layout already renders at request time (connection()), so reading the request context here is no extra deferral; any role
// without a home, or no context, keeps the generic title.
export async function generateMetadata(): Promise<Metadata> {
  const rc = await requestContext();
  const title = rc.kind === "ok" ? HOMES[rc.active.context.actingRole]?.title : undefined;
  return { title: title ?? "Ringkasan" };
}

// The five dashboard_home homes: one reader call in the request's context. A refusal from the database (the role check in SQL) is the
// permission state; any other failure is the error state, logged without content.
async function load(context: ActingContext): Promise<{ data: RoleHome; cash?: CashDifferences; waiting: KlinisWaiting & ApotekWaiting & PembelianWaiting } | "permission" | "error"> {
  try {
    return await withTenantContext(await appPool(), context, async (db) => {
      const data = await roleHome(db);
      const wait = { klinis: klinisWaiting, apotek: apotekWaiting, pembelian: pembelianWaiting, marketing: null, audit: null }[data.home];
      const month = data.home === "audit" && parseAuditFilters({});
      const cash = month && month.ok ? await cashDifferences(db, month.filters) : undefined;
      return { data, cash, waiting: wait ? await wait(db, context) : {} };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_FORBIDDEN" || e.code === "ERR_NOT_FOUND")) return "permission";
    logFailure("ringkasan/peran: reader failed", e);
    return "error";
  }
}
async function DashboardHome({ context, title }: { context: ActingContext; title: string }) {
  const d = await load(context);
  if (d === "permission") return <PermissionState title={title} object="ringkasan ini" page="/ringkasan/peran" />;
  if (d === "error") {
    return (
      <>
        <PageTitle title={title} />
        <StateView state={{ kind: "error", message: "Ringkasan belum dapat ditampilkan. Tidak ada yang berubah.", retryHref: "/ringkasan/peran" }} />
      </>
    );
  }
  return (
    <RoleHomeView data={d.data} waiting={d.waiting} cash={d.cash}>
      {d.data.home === "audit" && <Suspense fallback={null}><AuditRows context={context} /></Suspense>}
    </RoleHomeView>
  );
}
// The lists under the audit figures come after them: their reader opens every stock count of the month. Without them the figures still stand.
async function AuditRows({ context }: { context: ActingContext }) {
  const month = parseAuditFilters({});
  if (!month.ok) return null;
  const d = await appPool().then((pool) => withTenantContext(pool, context, (db) => loadAuditInternalIn(db, month.filters))).catch((e: unknown) => {
    logFailure("ringkasan/peran: audit lists failed", e);
    return null;
  });
  return d && <AuditLists d={d} />;
}

type Home = { title: string; kpis: 3 | 4 | 5 | 6; cells?: readonly SkeletonCell[]; short?: boolean; render: (c: ActingContext) => React.ReactNode };
// 19 §2.1 rows (titles as in the navigation). cells: what the loading page draws under the figures ([] = figures only).
const dash = (title: string, kpis: Home["kpis"], cells?: Home["cells"]): Home => ({ title, kpis, cells, render: (c) => <DashboardHome context={c} title={title} /> });
const HOMES: Partial<Record<Role, Home>> = {
  facility_head: dash("Ringkasan Klinis", 4, []),
  marketing: { ...dash("Ringkasan Marketing", 6, MARKETING_LOADING), short: true },
  pharmacist: dash("Ringkasan Apotek", 3, []),
  purchasing: dash("Ringkasan Pembelian", 3, []),
  auditor: dash("Ringkasan Audit", 5, []),
};
async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return <PermissionState title="Ringkasan" object="ringkasan ini" page="/ringkasan/peran" />;
  const c = rc.active.context;
  if (c.actingRole === "nurse" || c.actingRole === "therapist") redirect("/ruang");
  const home = HOMES[c.actingRole];
  if (!home) return <PermissionState title="Ringkasan" object="ringkasan ini" page="/ringkasan/peran" role={c.actingRole} />;
  // The title and the shape are known from the role; only the figures wait for the readers.
  return <Suspense fallback={<DashboardSkeleton as="div" title={home.title} kpis={home.kpis} cells={home.cells} short={home.short} />}>{home.render(c)}</Suspense>;
}

export default function RingkasanPeranPage() {
  return (
    <main className="mx-auto grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body />
      </Suspense>
    </main>
  );
}
