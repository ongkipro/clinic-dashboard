// Voucher pasien and Diajak oleh (q-market-5, q-market-7; 0342). B's patient has a voucher. As A's owner the page finds nothing, and giving, taking back, reading
// or naming who brought B's patient is refused; as B's own owner each works.
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { recordReferral, referralOf } from "../../../src/modules/crm/referrals/referrals";
import { recordSource, sourceOf } from "../../../src/modules/crm/sources/sources";
import { assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { giveVoucher, patientVouchers, thankReferral, withdrawVoucher } from "../../../src/modules/promo/vouchers";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
const accounts = new Map<string, { acc: string; staffId: string }>();
async function asOwner<T>(env: IsolationEnv, tenantId: string, fn: (db: Db) => Promise<T>, actingRole: "owner" | "central_cs" = "owner"): Promise<T> {
  const ctx = await resolveContext(env.app, (await owner(env, tenantId)).acc, { tenantId, actingRole });
  return withTenantContext(env.app, ctx, fn);
}
async function owner(env: IsolationEnv, tenantId: string) {
  const known = accounts.get(tenantId);
  if (known) return known;
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`owner.vcr.${crypto.randomUUID()}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: "Owner voucher" });
  const c = await env.owner.connect();
  try {
    await assignRole(c, { tenantId, staffId, role: "owner" });
    await assignRole(c, { tenantId, staffId, role: "central_cs" });
  } finally {
    c.release();
  }
  accounts.set(tenantId, { acc, staffId });
  return accounts.get(tenantId)!;
}
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const patientOf = async (env: IsolationEnv, name: string) => {
  const { staffId } = await owner(env, env.victim.tenantId);
  const id = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
    [env.victim.tenantId, name, env.victim.branchId, staffId])).rows[0].id as string;
  env.victimSecret(id);
  env.victimSecret(name);
  return id;
};
const latest = new Map<string, string>(); // the victim's last voucher code
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId) ?? "";
async function seeded(env: IsolationEnv) {
  const pid = await patientOf(env, "Pasien Rahasia Voucher");
  const v = await asOwner(env, env.victim.tenantId, (db) => giveVoucher(db, crypto.randomUUID(), pid, { amount: 50_000, reason: "maaf", validTo: day(10) }));
  latest.set(env.victim.tenantId, v.code);
  env.victimSecret(v.code);
  return { pid, ...v };
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));

export default defineCases(
  {
    kind: "route",
    id: "/pasien/[id]/voucher/[voucher]",
    expect: "not-found",
    marker,
    async run(env) {
      const v = await seeded(env);
      return asOwner(env, env.actor.tenantId, (db) => patientVouchers(db, v.pid)).then((d) => ({ status: 200, body: { codes: d!.vouchers.map((x) => x.code) } }),
        (e) => (e instanceof CommandError && e.code === "ERR_NOT_FOUND" ? { status: 404, body: null } : Promise.reject(e)));
    },
  },
  {
    kind: "action",
    id: "app/(app)/pasien/[id]/voucher-actions",
    marker,
    async run(env) {
      const v = await seeded(env);
      const inviter = await patientOf(env, "Pasien Rahasia Pengajak");
      const as = <T>(fn: (db: Db) => Promise<T>) => asOwner(env, env.actor.tenantId, fn);
      const give = await outcome(as((db) => giveVoucher(db, crypto.randomUUID(), v.pid, { amount: 10_000, reason: "maaf", validTo: day(5) })));
      const refer = await outcome(as((db) => recordReferral(db, crypto.randomUUID(), { patientId: v.pid }, { inviterId: inviter, mayKnow: false })));
      const read = await outcome(as((db) => referralOf(db, { patientId: v.pid })));
      const cs = <T>(fn: (db: Db) => Promise<T>) => asOwner(env, env.actor.tenantId, fn, "central_cs");
      const theirs = await asOwner(env, env.victim.tenantId, (db) => recordReferral(db, crypto.randomUUID(), { patientId: inviter }, { inviterId: v.pid, mayKnow: true }));
      // the friend did not come yet: the own clinic is told so, another clinic finds nothing
      const thank = await outcome(as((db) => thankReferral(db, crypto.randomUUID(), theirs.referralId!))).then((x) => (x === "ERR_VERSION_CONFLICT" ? "done" : x));
      const source = await outcome(cs((db) => recordSource(db, crypto.randomUUID(), { patientId: v.pid, source: "ads" })));
      const readSource = await outcome(cs((db) => sourceOf(db, v.pid)));
      const codes = await as((db) => patientVouchers(db, v.pid)).then((d) => d!.vouchers.map((x) => x.code), () => []);
      const withdraw = await outcome(as((db) => withdrawVoucher(db, v.voucher_id)));
      return { attempts: { give, refer, read, withdraw, thank, source, readSource }, body: { give, refer, read, withdraw, thank, source, readSource, codes } };
    },
  },
);
