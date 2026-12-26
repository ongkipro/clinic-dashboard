// Laba per Cabang (PF-4, 0526): the page and its download. Each run books an expense of B under a category with B's own name; A's owner reads his own months and never sees it.
import { resolveContext, assignRole, createMembership } from "../../../src/modules/org/identity";
import { withTenantContext } from "../../../src/db/rls/context";
import { saveExpenseCategory } from "../../../src/modules/expenses/expenses";
import { branchProfit } from "../../../src/modules/reporting/profit";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";
const accOf = new Map<string, string>();
async function owner<T>(env: IsolationEnv, tenantId: string, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  let acc = accOf.get(tenantId);
  if (!acc) {
    acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`owner.laba.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: "Owner Laba" });
    const c = await env.owner.connect();
    try { await assignRole(c, { tenantId, staffId, role: "owner" }); } finally { c.release(); }
    accOf.set(tenantId, acc);
  }
  return withTenantContext(env.app, await resolveContext(env.app, acc, { tenantId, actingRole: "owner" }), (db) => fn(db as never));
}
let n = 0;
const marker = (env: IsolationEnv) => `Biaya Rahasia Laba ${env.victim.tenantId}`;
async function months(env: IsolationEnv) {
  const { tenantId: t, branchId: b } = env.victim;
  const month = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date()).slice(0, 7);
  const { categoryId } = await owner(env, t, (db) => saveExpenseCategory(db, crypto.randomUUID(), null, { name: `${marker(env)} ${++n}`, meaning: "clinic" }));
  const e = (await env.owner.query(`insert into expenses (tenant_id, branch_id, category_id, business_date, amount, funding, description, command_key, recorded_by, recorded_as)
    select $1, $2, $3, $4, 4321000, 'bank', 'Uji', $5, s.id, 'owner' from staff s where s.tenant_id = $1 and s.display_name = 'Owner Laba' limit 1 returning id`, [t, b, categoryId, `${month}-01`, crypto.randomUUID()])).rows[0].id as string;
  await env.owner.query(`select ledger_rule_expense($1, $2, false, null)`, [t, e]);
  const theirs = await owner(env, t, (db) => branchProfit(db, month));
  if (!theirs.rows.some((r) => r.name?.startsWith(marker(env)))) throw new Error("the clinic itself does not see its cost");
  return { status: 200, body: JSON.parse(JSON.stringify(await owner(env, env.actor.tenantId, (db) => branchProfit(db, month)))) };
}
export default defineCases(
  { kind: "route", id: "/laporan/laba-cabang", expect: "filtered", marker, run: months as never },
  { kind: "route", id: "/laporan/laba-cabang/unduh#route", expect: "filtered", marker, run: months as never },
);
