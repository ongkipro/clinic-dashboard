// The photo of a staff member or a product of a finished demo (0636), from a picture file: small (at most 1024 px and 512 KB), without camera data. As the owner does it in the app.
//   node --import ./scripts/demo/register-ts.mjs scripts/demo/photo.ts staff "<name or e-mail>" <file>  product <code> <file>  ...
// Needs DATABASE_URL and APP_DATABASE_URL (with an object store: its variables too), and passes the guards of the seed: staging in the environment and in the database.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context.ts";
import { openAppPool } from "../../src/db/rls/pool.ts";
import { resolveContext } from "../../src/modules/org/identity.ts";
import { setPhoto } from "../../src/modules/org/photos/photos.ts";
import { assertStagingOnly, type DemoEnv, guardVerifiedPool, randomAdvisoryLockKey, readDbIdentity } from "./guard.ts";
import { SITE } from "./today.ts";

export type DemoPhoto = { kind: "staff" | "product"; who: string; file: string };

export async function setDemoPhotos(photos: DemoPhoto[], o: { ownerDatabaseUrl: string; appDatabaseUrl: string; env?: DemoEnv }): Promise<number> {
  const owner = new pg.Pool({ connectionString: o.ownerDatabaseUrl, max: 2 });
  let app: pg.Pool | undefined;
  const fence = await owner.connect();
  try {
    await fence.query("begin");
    await assertStagingOnly(fence, o.env ?? process.env);
    const runProbeKey = randomAdvisoryLockKey();
    await fence.query(`select pg_advisory_xact_lock($1)`, [runProbeKey]);
    app = guardVerifiedPool(await openAppPool({ connectionString: o.appDatabaseUrl, max: 2 }, APP_GROUP_ROLE), {
      leaderIdentity: await readDbIdentity(fence), label: "appDatabaseUrl", runProbeKey, assertFenceAlive: () => {},
    });
    const tenantId = (await fence.query<{ t: string }>(`select tenant_id as t from public_sites where slug = $1`, [SITE])).rows[0]?.t;
    if (!tenantId) throw new Error("demo photo: no demo clinic in this database, run the seed first");
    const people = (await fence.query<{ email: string; account: string; staff: string; name: string }>(
      `select a.email, a.id as account, s.id as staff, s.display_name as name from staff s join memberships m on m.tenant_id = s.tenant_id and m.id = s.membership_id join auth_user a on a.id = m.account_id
        where s.tenant_id = $1`, [tenantId])).rows;
    const boss = people.find((p) => p.email === "owner.demo@klinik-estetika.test");
    if (!boss) throw new Error("demo photo: the owner's account is not in this demo");
    const ctx = await resolveContext(app, boss.account, { tenantId, actingRole: "owner" });
    for (const p of photos) {
      const hits = p.kind === "staff" ? people.filter((x) => x.email === p.who || x.name === p.who).map((x) => x.staff)
        : (await fence.query<{ id: string }>(`select id from catalog_items where tenant_id = $1 and code = $2 and kind in ('product', 'material')`, [tenantId, p.who])).rows.map((x) => x.id);
      if (hits.length !== 1) throw new Error(`demo photo: ${hits.length} match for ${p.kind} "${p.who}"`);
      await withTenantContext(app, ctx, (db) => setPhoto(db, p.kind === "staff" ? "staff" : "item", hits[0], readFileSync(p.file)));
    }
    return photos.length;
  } finally {
    await fence.query("rollback").catch(() => {});
    fence.release();
    await app?.end().catch(() => {});
    await owner.end().catch(() => {});
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { DATABASE_URL: ownerDatabaseUrl, APP_DATABASE_URL: appDatabaseUrl } = process.env;
  const args = process.argv.slice(2);
  const photos = Array.from({ length: Math.ceil(args.length / 3) }, (_, i) => args.slice(i * 3, i * 3 + 3)).map(([kind, who, file]) => ({ kind, who, file }) as DemoPhoto);
  if (!ownerDatabaseUrl || !appDatabaseUrl || photos.length === 0 || photos.some((p) => (p.kind !== "staff" && p.kind !== "product") || !p.who || !p.file)) {
    console.error('DATABASE_URL and APP_DATABASE_URL are required; arguments: staff "<name or e-mail>" <file>, or product <code> <file>, once or more');
    process.exit(1);
  }
  console.log(JSON.stringify({ event: "demo_photos_set", photos: await setDemoPhotos(photos, { ownerDatabaseUrl, appDatabaseUrl }) }));
}
