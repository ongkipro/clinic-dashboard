// W21 IAM-15 Pulihkan Akses actions (src/app/(app)/staf/pulihkan-actions.ts → src/auth/recovery.ts). B's Owner issues a recovery link for
// B's staff member; as A's Owner, issuing for that staff member, cancelling B's link and reading B's open link all come back empty or
// not found. The positive control (as B's Owner) reads the link, cancels it and issues a new one.
import type pg from "pg";
import { askHelp, cancelRecovery, helpState, issueRecovery, newRecoveryToken, openRecovery } from "../../../src/auth/recovery";
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { stepUpForTests } from "../../support/step-up";
import { defineCases, expectLive, type IsolationEnv } from "../case";

const owners = new Map<string, string>();
async function ownerOf(env: IsolationEnv, tenantId: string): Promise<string> {
  const known = owners.get(tenantId);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('Owner', $1) returning id`, [`pulih.owner.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: "Owner Pulih" });
  const c = await env.owner.connect();
  try {
    await assignRole(c, { tenantId, staffId, role: "owner" });
  } finally {
    c.release();
  }
  owners.set(tenantId, acc);
  return acc;
}
const asOwner = async <T>(env: IsolationEnv, tenantId: string, fn: (db: pg.PoolClient) => Promise<T>) =>
  withTenantContext(env.app, await resolveContext(env.app, await ownerOf(env, tenantId), { tenantId, actingRole: "owner" }), fn);

// A fresh B staff member with an open link for every run (the positive control cancels it).
async function victim(env: IsolationEnv): Promise<{ staffId: string; grantId: string; bossId: string }> {
  const t = env.victim.tenantId;
  const tag = crypto.randomUUID().slice(0, 8);
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('P', $1) returning id`, [`pulih.${tag}.${t}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId: t, accountId: acc, displayName: `Staf Pulih Rahasia ${tag}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId: t, staffId, role: "fo_cashier" });
    await assignBranch(c, { tenantId: t, staffRoleId: rid, branchId: env.victim.branchId });
  } finally {
    c.release();
  }
  const grantId = await asOwner(env, t, (db) => issueRecovery(db, stepUpForTests(), staffId, "Bertemu langsung, KTP dicocokkan", newRecoveryToken()));
  // Another Owner of B: nobody at the clinic may recover this one, so B's Owner asks KlinikMu (0415).
  const second = (await env.owner.query(`insert into auth_user (name, email) values ('P', $1) returning id`, [`owner2.${tag}.${t}@klinik-sintetis.test`])).rows[0].id as string;
  const boss = await createMembership(env.owner, { tenantId: t, accountId: second, displayName: `Owner Kedua Rahasia ${tag}` });
  const o = await env.owner.connect();
  try {
    await assignRole(o, { tenantId: t, staffId: boss.staffId, role: "owner" });
  } finally {
    o.release();
  }
  env.victimSecret(staffId);
  env.victimSecret(grantId);
  return { staffId, grantId, bossId: boss.staffId };
}
const marks = new Map<string, string>();
const refused = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));

export default defineCases({
  kind: "action",
  id: "app/(app)/staf/pulihkan-actions",
  marker: (env) => marks.get(env.victim.tenantId) ?? "",
  async run(env) {
    const v = await victim(env);
    marks.set(env.victim.tenantId, v.grantId);
    await expectLive(env, "B's open recovery link", `exists (select 1 from account_recovery_grants where id = $1 and state = 'open')`, [v.grantId]);
    const me = env.actor.tenantId;
    const open = await asOwner(env, me, (db) => openRecovery(db, v.staffId));
    let issued: string | null = null;
    const cancel = await refused(asOwner(env, me, (db) => cancelRecovery(db, v.grantId)));
    const issue = await asOwner(env, me, (db) => issueRecovery(db, stepUpForTests(), v.staffId, "Bertemu langsung, KTP dicocokkan", newRecoveryToken()))
      .then((id) => { issued = id; return "done"; }, (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
    if (issued) await asOwner(env, me, (db) => cancelRecovery(db, issued!));
    const attempts = {
      cancel,
      issue,
      issueEmail: await refused(asOwner(env, me, (db) => issueRecovery(db, stepUpForTests(), v.staffId, "Bertemu langsung, KTP dicocokkan", newRecoveryToken(), `baru.${v.staffId.slice(0, 8)}@klinik-sintetis.test`))),
      // 0415 Minta Bantuan KlinikMu for a person of another clinic
      help: await refused(asOwner(env, me, (db) => askHelp(db, v.bossId, "Ponselnya hilang, kode cadangan tidak ada"))),
    };
    if (me !== env.victim.tenantId && (await asOwner(env, me, (db) => helpState(db, v.bossId))) !== null) throw new Error("another clinic's recovery state was read");
    return { attempts, body: { attempts, open: open?.id ?? null } };
  },
});
