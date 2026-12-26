// Where a finished sign-in goes (src/app/(auth)/masuk/after.ts). The action answers with an address only; what it reads for it is the active clinic of the caller
// (activeContext) and the caller's own notice of a recovered account (recoveryNotice). With a stored choice that points at B's clinic and branch, A's person stays in
// A and gets no notice of B's person. The action itself, with real sessions and a branch of another clinic on the device: tests/auth/after-sign-in.test.ts.
import { recoveryNotice } from "../../../src/app/(auth)/masuk/dipulihkan/notice";
import { withTenantContext } from "../../../src/db/rls/context";
import { activeContext } from "../../../src/modules/org/context/context";
import { assignBranch, assignRole, createMembership } from "../../../src/modules/org/identity";
import { defineCases, expectLive, type IsolationEnv } from "../case";

type Person = { account: string; notice: string };
const people = new Map<string, Person>();
/** A person at the front desk of this clinic whose account was recovered and who has not read the notice yet. */
async function person(env: IsolationEnv, t: { tenantId: string; branchId: string }): Promise<Person> {
  const known = people.get(t.tenantId);
  if (known) return known;
  const account = (await env.owner.query(`insert into auth_user (name, email) values ('P', $1) returning id`, [`masuk.${t.tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId: t.tenantId, accountId: account, displayName: "Staf Masuk" });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId: t.tenantId, staffId, role: "fo_cashier" });
    await assignBranch(c, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.branchId });
  } finally {
    c.release();
  }
  const notice = (await env.owner.query(
    `insert into notifications (tenant_id, type, recipient_staff_id, subject_kind, subject_id) values ($1, 'account_recovery_used', $2, 'account_recovery', gen_random_uuid()) returning id`, [t.tenantId, staffId])).rows[0].id as string;
  const p = { account, notice };
  people.set(t.tenantId, p);
  return p;
}

export default defineCases({
  kind: "action",
  id: "app/(auth)/masuk/after",
  marker: (env) => people.get(env.victim.tenantId)?.notice ?? "",
  async run(env) {
    const theirs = await person(env, env.victim);
    const me = await person(env, env.actor);
    env.victimSecret(theirs.notice);
    await expectLive(env, "B's unread notice", `exists (select 1 from notifications where id = $1 and acknowledged_at is null)`, [theirs.notice]);
    const active = await activeContext(env.app, me.account, { tenantId: env.victim.tenantId, role: "fo_cashier", branchId: env.victim.branchId });
    if (!active) throw new Error("the caller has a clinic of their own, so a context is expected");
    const notice = await withTenantContext(env.app, active.context, (db) => recoveryNotice(db));
    if (!notice) throw new Error("the caller has an unread notice of their own, so one is expected");
    const attempts = {
      clinic: active.context.tenantId === env.victim.tenantId ? "done" : "refused",
      branch: active.context.activeBranchId === env.victim.branchId ? "done" : "refused",
      notice: notice.id === theirs.notice ? "done" : "refused",
    };
    return { attempts, body: { attempts, clinics: active.clinics.map((c) => c.tenantId), branches: active.branches.map((b) => b.id), notice: notice.id } };
  },
});
