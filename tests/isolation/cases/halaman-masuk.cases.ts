// The look of the sign-in pages (0647, TEN-1): Pengaturan > Halaman Masuk shows the Owner only their own clinic's name, link and pictures; saving with a picture of another clinic is refused.
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { putSignInLogo, saveSignInLook, signInLook } from "../../../src/modules/org/sign-in-look/look";
import { pngOf } from "../../support/whole-png";
import { defineCases, type IsolationEnv } from "../case";

const owners = new Map<string, string>();
async function as<T>(env: IsolationEnv, tenantId: string, fn: (db: never) => Promise<T>): Promise<T> {
  let acc = owners.get(tenantId);
  if (!acc) {
    await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
    acc = (await env.owner.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`owner.masuk.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: "Owner masuk" });
    const c = await env.owner.connect();
    try { await assignRole(c, { tenantId, staffId, role: "owner" }); } finally { c.release(); }
    owners.set(tenantId, acc);
  }
  return withTenantContext(env.app, await resolveContext(env.app, acc, { tenantId, actingRole: "owner" }), (db) => fn(db as never));
}
let n = 0;
const keys = new Map<string, string>();
/** A new logo and version of B for every run. */
async function victim(env: IsolationEnv) {
  const t = env.victim.tenantId;
  const pic = pngOf(30, 12, [++n, 9, 60]);
  const logo = await as(env, t, async (db) => {
    const sha = await putSignInLogo(db, pic, null);
    keys.set(t, (await saveSignInLook(db, { seen: (await signInLook(db)).version, enabled: true, logo: sha })).key);
    return sha;
  });
  for (const s of [logo, keys.get(t)!]) env.victimSecret(s);
  return logo;
}
const marker = (env: IsolationEnv) => keys.get(env.victim.tenantId) ?? "";

export default defineCases(
  { kind: "route", id: "/pengaturan/halaman-masuk", expect: "filtered", marker, async run(env) {
    await victim(env);
    return { status: 200, body: { ...(await as(env, env.actor.tenantId, signInLook)) } };
  } },
  { kind: "action", id: "app/(app)/pengaturan/halaman-masuk/actions", marker, async run(env) {
    const logo = await victim(env);
    const attempt = await as(env, env.actor.tenantId, async (db) => saveSignInLook(db, { seen: (await signInLook(db)).version, enabled: true, logo }))
      .then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
    return { attempts: { save_their_logo: attempt }, body: { ...(await as(env, env.actor.tenantId, signInLook)) } };
  } },
);
