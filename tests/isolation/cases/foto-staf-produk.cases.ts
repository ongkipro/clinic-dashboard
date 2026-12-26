// The photos of staff and products (0636, TEN-1): the route /saya/foto/<file> opens a photo of now of the caller's own clinic; the action sets and takes away. As A's owner,
// B's photo is not found by its exact name and every attempt on B's staff member and product is refused; as B's owner (positive control) all succeed.
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { publish } from "../../../src/modules/catalog/catalog";
import { assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { itemPhotos, openPhoto, removePhoto, setPhoto, staffPhotos } from "../../../src/modules/org/photos/photos";
import { pngOf } from "../../support/whole-png";
import { defineCases, type IsolationEnv } from "../case";

type Own = { acc: string; staffId: string; product: string };
const owners = new Map<string, Own>();
async function ownerOf(env: IsolationEnv, tenantId: string): Promise<Own> {
  const known = owners.get(tenantId);
  if (known) return known;
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`owner.fotostaf.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: "Owner foto" });
  const c = await env.owner.connect();
  try { await assignRole(c, { tenantId, staffId, role: "owner" }); } finally { c.release(); }
  const own = { acc, staffId, product: "" };
  own.product = (await as(env, tenantId, own, (db) => publish(db, { kind: "product", code: "FOTO-1" }, { name: "Serum foto", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1000 } as never, "Barang baru"))).itemId;
  owners.set(tenantId, own);
  return own;
}
async function as<T>(env: IsolationEnv, tenantId: string, own: Own, fn: (db: never) => Promise<T>): Promise<T> {
  return withTenantContext(env.app, await resolveContext(env.app, own.acc, { tenantId, actingRole: "owner" }), (db) => fn(db as never));
}
const asActor = async <T>(env: IsolationEnv, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, await ownerOf(env, env.actor.tenantId), fn);
let n = 0;
const latest = new Map<string, string>();
/** A new photo of B's staff member and product for every run. */
async function victim(env: IsolationEnv) {
  const t = env.victim.tenantId;
  const own = await ownerOf(env, t);
  const pic = pngOf(20, 20, [++n, 77, 5]);
  await as(env, t, own, async (db) => { await setPhoto(db, "staff", own.staffId, pic, null); await setPhoto(db, "item", own.product, pic, null); });
  const file = (await as(env, t, own, staffPhotos))[own.staffId];
  for (const s of [own.staffId, own.product, file]) env.victimSecret(s);
  latest.set(t, file);
  return { ...own, file };
}
const refused = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));

export default defineCases(
  {
    kind: "route",
    id: "/saya/foto/[file]#route",
    expect: "not-found",
    marker: (env) => latest.get(env.victim.tenantId) ?? "",
    async run(env) {
      const v = await victim(env);
      return asActor(env, async (db) => {
        const listed = Object.values({ ...(await staffPhotos(db)), ...(await itemPhotos(db, [v.product])) });
        const m = await openPhoto(db, v.file, null);
        return { status: m ? 200 : 404, body: { file: m || listed.includes(v.file) ? v.file : null } };
      });
    },
  },
  {
    kind: "action",
    id: "modules/org/photos/actions",
    marker: (env) => latest.get(env.victim.tenantId) ?? "",
    async run(env) {
      const v = await victim(env);
      const files = await asActor(env, staffPhotos);
      const other = pngOf(21, 21, [n, 1, 1]);
      return {
        attempts: {
          set_staff: await refused(asActor(env, (db) => setPhoto(db, "staff", v.staffId, other, null))),
          set_item: await refused(asActor(env, (db) => setPhoto(db, "item", v.product, other, null))),
          remove_staff: await refused(asActor(env, (db) => removePhoto(db, "staff", v.staffId))),
          remove_item: await refused(asActor(env, (db) => removePhoto(db, "item", v.product))),
        },
        body: { files: Object.values(files) },
      };
    },
  },
);
