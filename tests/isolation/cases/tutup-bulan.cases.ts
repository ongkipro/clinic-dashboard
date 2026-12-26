// Tutup Bulan (0286, GAPS N10 point 4): the page reader. Each run opens a shift in B, dated in the month that is over; then the caller's own finance and owner read the
// month: B's shift, cashier and bank account are absent. The lock is the action of Jurnal & Buku Besar (buku-besar.cases.ts). Synthetic data.
import { withTenantContext } from "../../../src/db/rls/context";
import { saveBankAccount } from "../../../src/modules/accounting/cash/bank";
import { closeCheck } from "../../../src/modules/accounting/close/close";
import { openShift } from "../../../src/modules/cashier/shifts/shifts";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

type CaseRole = "owner" | "finance" | "fo_cashier";
const accOf = new Map<string, string>();
async function as<T>(env: IsolationEnv, t: { tenantId: string; branchId: string }, role: CaseRole, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [t.tenantId]);
  const k = `${t.tenantId}:${role}`;
  let acc = accOf.get(k);
  if (!acc) {
    acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`${role}.tb286.${t.tenantId}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(env.owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Tutup Bulan ${role} ${t.tenantId.slice(0, 8)}` });
    const c = await env.owner.connect();
    try {
      const rid = await assignRole(c, { tenantId: t.tenantId, staffId, role });
      if (role === "fo_cashier") await assignBranch(c, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.branchId });
    } finally {
      c.release();
    }
    accOf.set(k, acc);
  }
  const ctx = await resolveContext(env.app, acc, { tenantId: t.tenantId, actingRole: role, activeBranchId: role === "fo_cashier" ? t.branchId : undefined });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const lastMonth = () => { const [y, m] = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }).split("-").map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); };
const shiftOf = new Map<string, string>();
async function victim(env: IsolationEnv) {
  const t = env.victim.tenantId;
  if (shiftOf.has(t)) return;
  const { shiftId } = await as(env, env.victim, "fo_cashier", (db) => openShift(db, crypto.randomUUID(), { openingFloat: 0 }));
  const c = await env.owner.connect();
  try {
    await c.query("begin");
    await c.query(`alter table cash_shifts disable trigger user`);
    await c.query(`update cash_shifts set opened_at = $1 where id = $2`, [`${lastMonth()}-15T05:00:00Z`, shiftId]);
    await c.query(`alter table cash_shifts enable trigger user`);
    await c.query("commit");
  } finally {
    c.release();
  }
  await as(env, env.victim, "finance", (db) => saveBankAccount(db, crypto.randomUUID(), { name: `Bank Tutup ${t.slice(0, 8)}`, last4: "2860" }));
  env.victimSecret(shiftId);
  env.victimSecret(`Staf Tutup Bulan fo_cashier ${t.slice(0, 8)}`);
  shiftOf.set(t, shiftId);
}

export default defineCases({
  kind: "route", id: "/keuangan/tutup-bulan", expect: "filtered", marker: (env) => shiftOf.get(env.victim.tenantId) ?? "",
  async run(env) {
    await victim(env);
    const read = (role: "finance" | "owner") => as(env, env.actor, role, (db) => closeCheck(db, lastMonth()));
    return { status: 200, body: JSON.parse(JSON.stringify({ finance: await read("finance"), owner: await read("owner") })) };
  },
});
