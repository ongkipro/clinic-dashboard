// DEL-2 cross-tenant negative cases for Situs Klinik > Tampilan and the preview (drizzle/0430): the look, the unpublished copy and the unpublished
// pictures of another clinic.
import { getSiteLook, saveSiteLook } from "../../../src/modules/public-site/look";
import { previewPublicSite } from "../../../src/modules/public-site";
import { putSiteMedia, readOwnMedia } from "../../../src/modules/public-site/media";
import { defineCases, type IsolationEnv, type Json } from "../case";
import { asSitusOwner, ensurePublishedSiteSeed } from "./situs.cases";
import { pngOf } from "../../support/whole-png";

const asJson = (v: unknown): Json => JSON.parse(JSON.stringify(v)) as Json;
const brand = (env: IsolationEnv) => `SITUS-BRAND-${env.victim.tenantId.replace(/-/g, "").slice(-10).toUpperCase()}`;
const png = (tenantId: string) => pngOf(2, 1, undefined, `look ${tenantId}`);

async function seed(env: IsolationEnv): Promise<string> {
  for (const t of [env.actor, env.victim]) await ensurePublishedSiteSeed(env, t.tenantId, t.branchId);
  const { ref } = await asSitusOwner(env, env.victim.tenantId, (db) => putSiteMedia(db, "hero", png(env.victim.tenantId), null)); // not published
  const file = ref.slice(ref.lastIndexOf("/") + 1);
  env.victimSecret(brand(env));
  env.victimSecret(file);
  return file;
}

export default defineCases(
  {
    kind: "route", id: "/situs/tampilan", expect: "filtered", marker: brand,
    async run(env) {
      await seed(env);
      return { status: 200, body: asJson(await asSitusOwner(env, env.actor.tenantId, async (db) => ({ look: await getSiteLook(db), site: await previewPublicSite(db) }))) };
    },
  },
  {
    kind: "route", id: "/situs/pratinjau/[[...path]]", expect: "filtered", marker: brand,
    async run(env) {
      await seed(env);
      return { status: 200, body: asJson(await asSitusOwner(env, env.actor.tenantId, (db) => previewPublicSite(db))) };
    },
  },
  {
    kind: "route", id: "/situs/pratinjau/berkas/[file]#route", expect: "not-found", marker: (env) => `look ${env.victim.tenantId}`,
    async run(env) {
      const file = await seed(env);
      const m = await asSitusOwner(env, env.actor.tenantId, (db) => readOwnMedia(db, file, null));
      return m ? { status: 200, body: m.bytes.toString("latin1") } : { status: 404, body: null };
    },
  },
  {
    // The save names no clinic at all: it can only change the caller's own site, so the victim's look must stay as it was.
    kind: "action", id: "app/(app)/situs/tampilan/actions", marker: brand,
    async run(env) {
      await seed(env);
      const of = (tenantId: string) => asSitusOwner(env, tenantId, (db) => getSiteLook(db));
      const [own, before] = [(await of(env.actor.tenantId))!, (await of(env.victim.tenantId))!];
      const same = env.actor.tenantId === env.victim.tenantId;
      await asSitusOwner(env, env.actor.tenantId, (db) => saveSiteLook(db, { ...own, mood: own.mood === "tegas" ? "hangat" : "tegas" }));
      const after = (await of(env.victim.tenantId))!;
      return { attempts: { changeVictimLook: after.rev === before.rev && after.mood === before.mood ? "ERR_NOT_FOUND" : "done" }, body: same ? { look: "own", brand: brand(env) } : null };
    },
  },
);
