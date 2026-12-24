// Laporan (19 §2.13): the list of reports. The page reads no tenant data: its rows come from the menu (nav.ts) for the caller's acting role.
// The case renders what the page renders for the caller, next to the caller's own tenant row (B's marker: its legal name), and requires the
// same rows for both tenants. Synthetic data (MIG-2).
import { listedUnder } from "../../../src/components/shell/nav";
import { withTenantContext } from "../../../src/db/rls/context";
import { assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { REPORT_NOTE } from "../../../src/app/(app)/laporan/notes";
import { defineCases, type IsolationEnv } from "../case";

const accOf = new Map<string, string>();
async function owner(env: IsolationEnv, tenantId: string): Promise<string> {
  const known = accOf.get(tenantId);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`owner.laporan.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: "Pemilik Laporan" });
  const c = await env.owner.connect();
  try {
    await assignRole(c, { tenantId, staffId, role: "owner" });
  } finally {
    c.release();
  }
  accOf.set(tenantId, acc);
  return acc;
}

export default defineCases({
  kind: "route",
  id: "/laporan",
  expect: "filtered",
  marker: (env) => env.victim.legalName,
  async run(env) {
    const { tenantId } = env.actor;
    await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
    const ctx = await resolveContext(env.app, await owner(env, tenantId), { tenantId, actingRole: "owner" });
    const tenants = await withTenantContext(env.app, ctx, async (db) => (await db.query<{ legal_name: string }>(`select legal_name from tenants order by legal_name`)).rows.map((r) => r.legal_name));
    const reports = listedUnder(ctx.actingRole, "laporan").map((p) => ({ href: p.href, title: p.label, note: REPORT_NOTE[p.id] ?? "" }));
    if (reports.length !== 12 || reports.some((r) => r.note === "")) throw new Error("isolation case: the owner's list must hold the 12 reports, each with its line");
    return { status: 200, body: { tenants, reports } };
  },
});
