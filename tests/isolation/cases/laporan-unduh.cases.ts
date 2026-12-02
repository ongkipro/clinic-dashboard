// Laporan › Unduh (DEC-138 (7); HYG-AUDIT-22): the DEL-2 case for the CSV route /laporan/unduh/[report]. The case runs the route's core
// (src/app/(app)/laporan/_components/export.ts exportIn: the function the route calls) as the CALLER's owner with ?cabang=<B's branch>:
//   - positive control (as B's owner): B's CSV of Laporan Penjualan for its own branch, whose "Cabang" line carries B's branch name;
//   - negative (as A's owner): B's branch is NOT FOUND (TEN-1), and no export audit row is written for the refused download.
// Synthetic data (MIG-2).
import { exportIn } from "../../../src/app/(app)/laporan/_components/export";
import { withTenantContext } from "../../../src/db/rls/context";
import { assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

const accOf = new Map<string, string>();
async function owner(env: IsolationEnv, tenantId: string): Promise<string> {
  const known = accOf.get(tenantId);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`owner.unduh.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: "Owner Unduh" });
  const c = await env.owner.connect();
  try {
    await assignRole(c, { tenantId, staffId, role: "owner" });
  } finally {
    c.release();
  }
  accOf.set(tenantId, acc);
  return acc;
}
const exportRows = async (env: IsolationEnv, tenantId: string) =>
  Number((await env.owner.query(`select count(*) n from audit_events where tenant_id = $1 and reason_code = 'report_export_penjualan'`, [tenantId])).rows[0].n);

export default defineCases({
  kind: "route",
  id: "/laporan/unduh/[report]#route",
  expect: "not-found",
  marker: (env) => `${env.victim.legalName} Cabang`,
  async run(env) {
    const t = env.actor.tenantId;
    await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [t]);
    const ctx = await resolveContext(env.app, await owner(env, t), { tenantId: t, actingRole: "owner" });
    const before = await exportRows(env, t);
    const r = await withTenantContext(env.app, ctx, (db) => exportIn(db, "penjualan", "owner", { cabang: env.victim.branchId }));
    const written = (await exportRows(env, t)) - before;
    if (r.kind === "not-found") {
      if (written !== 0) throw new Error("a refused download wrote an export audit row");
      return { status: 404, body: null };
    }
    if (r.kind !== "csv") return { status: r.kind === "forbidden" ? 403 : 503, body: null };
    if (written !== 1) throw new Error("a download must write exactly one export audit row");
    return { status: 200, body: { csv: r.body, filename: r.filename } };
  },
});
