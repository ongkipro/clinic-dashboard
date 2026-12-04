// HYG-AUDIT-10 (0173): the public hero photo / logo route. B's published hero photo, requested under A's slug, is not found; the
// positive control (B's own slug) returns the bytes carrying B's marker. Runs the route's handler (handler.ts; route.ts only adds
// appPool()) on the isolation app pool.
import { createHash } from "node:crypto";
import { publishPublicSite } from "../../../src/modules/public-site";
import { handlePublicMediaGet } from "../../../src/app/(public)/media/public/[slug]/[file]/handler";
import { putSiteMedia } from "../../../src/modules/public-site/media";
import { defineCases, type IsolationEnv } from "../case";
import { asSitusOwner, ensurePublishedSiteSeed } from "./situs.cases";

const marker = (tenantId: string) => `MEDIA-HERO-${tenantId.replace(/-/g, "").slice(-10).toUpperCase()}`;
// A PNG header the server sniff accepts, then the tenant's marker.
const heroOf = (tenantId: string) =>
  Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d4948445200000002000000010806000000", "hex"), Buffer.from(marker(tenantId))]);
const done = new Set<string>();

async function publishedHero(env: IsolationEnv, tenantId: string, branchId: string) {
  const seed = await ensurePublishedSiteSeed(env, tenantId, branchId);
  const bytes = heroOf(tenantId);
  if (!done.has(tenantId)) {
    await asSitusOwner(env, tenantId, async (db) => {
      await putSiteMedia(db, "hero", bytes, null);
      const out = await publishPublicSite(db);
      if (!out.ok) throw new Error(`isolation seed: republish refused (${out.reason})`);
    });
    done.add(tenantId);
  }
  return { slug: seed.slug, file: `${createHash("sha256").update(bytes).digest("hex")}.png` };
}

export default defineCases({
  kind: "route",
  id: "/media/public/[slug]/[file]#route",
  expect: "not-found",
  marker: (env) => marker(env.victim.tenantId),
  async run(env) {
    const victim = await publishedHero(env, env.victim.tenantId, env.victim.branchId);
    const actor = await publishedHero(env, env.actor.tenantId, env.actor.branchId);
    env.victimSecret(marker(env.victim.tenantId));
    const res = await handlePublicMediaGet(actor.slug, victim.file, { db: env.app, objects: null });
    if (res.status !== 200) return { status: res.status, body: null };
    return { status: 200, body: { image: Buffer.from(await res.arrayBuffer()).toString("latin1") } };
  },
});
