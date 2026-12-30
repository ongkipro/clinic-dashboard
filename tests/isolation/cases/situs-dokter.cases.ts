// DEL-2 cross-tenant negative cases for Persetujuan Dokter (/situs/dokter, /situs/dokter/[staffId]; PR-66, DEC-130).
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { doctorConsentsIn } from "../../../src/app/(app)/situs/dokter/data";
import { assignRole, createMembership } from "../../../src/modules/org/identity";
import { doctorListingHours, endDoctorConsent, recordDoctorConsent } from "../../../src/modules/public-site";
import { defineCases, type IsolationEnv, type Json } from "../case";
import { ensureConsentedDoctor } from "./public-site.cases";
import { asSitusOwner, ensurePublishedSiteSeed, ensureSitusOwner } from "./situs.cases";

const short = (t: string) => t.replace(/-/g, "").slice(-10);
const marker = (env: IsolationEnv) => `dr. SITUS-BRAND-${short(env.victim.tenantId).toUpperCase()}`;
const slug = (t: string) => `dr-${short(t).toLowerCase()}`;

// Both clinics have a doctor with a live consent; answers the victim's doctor.
async function seed(env: IsolationEnv) {
  await ensurePublishedSiteSeed(env, env.victim.tenantId, env.victim.branchId);
  await ensurePublishedSiteSeed(env, env.actor.tenantId, env.actor.branchId);
  env.victimSecret(marker(env));
  await ensureConsentedDoctor(env, env.victim.tenantId, env.victim.branchId);
  await ensureConsentedDoctor(env, env.actor.tenantId, env.actor.branchId);
  const r = await env.owner.query<{ staff_id: string; id: string }>(
    `select staff_id, id from doctor_listing_consents where tenant_id = $1 and state = 'granted' and public_slug = $2`, [env.victim.tenantId, slug(env.victim.tenantId)]);
  return { staffId: r.rows[0].staff_id, consentId: r.rows[0].id };
}
// The action withdraws, so every run gets its own doctor of the victim with a live consent.
async function freshDoctor(env: IsolationEnv) {
  const t = env.victim.tenantId, id = randomUUID().slice(0, 8);
  const name = `${marker(env)} ${id}`, docSlug = `dr-aksi-${id}`;
  const acc = (await env.owner.query<{ id: string }>(`insert into auth_user (name, email, two_factor_enabled) values ($1, $2, true) returning id`, [name, `doc.aksi.${id}@isolation.test`])).rows[0].id;
  const { staffId } = await createMembership(env.owner, { tenantId: t, accountId: acc, displayName: name });
  const c = await env.owner.connect();
  try {
    await assignRole(c, { tenantId: t, staffId, role: "doctor" });
  } finally {
    c.release();
  }
  const { id: consentId } = await asSitusOwner(env, t, (db) => recordDoctorConsent(db, randomUUID(), { staffId, publicSlug: docSlug, displayName: name, acknowledgementRef: "Formulir isolasi" }, null));
  return { staffId, consentId, name, slug: docSlug };
}
async function pageData(env: IsolationEnv) {
  const own = await ensureSitusOwner(env, env.actor.tenantId);
  return asSitusOwner(env, env.actor.tenantId, (db) => doctorConsentsIn(db, { role: "owner", staffId: own.staffId, staffName: "Owner", branchId: undefined }));
}
const asJson = (v: unknown): Json => JSON.parse(JSON.stringify(v)) as Json;

export default defineCases(
  {
    kind: "route",
    id: "/situs/dokter",
    expect: "filtered",
    marker,
    async run(env) {
      await seed(env);
      return { status: 200, body: asJson(await pageData(env)) };
    },
  },
  {
    kind: "route",
    id: "/situs/dokter/[staffId]",
    expect: "not-found",
    marker,
    async run(env) {
      const v = await seed(env);
      const row = (await pageData(env)).doctors.find((d) => d.staffId === v.staffId);
      return row ? { status: 200, body: asJson(row) } : { status: 404, body: null };
    },
  },
  {
    kind: "action",
    id: "app/(app)/situs/dokter/actions",
    marker,
    async run(env) {
      await seed(env);
      const v = await freshDoctor(env);
      const attempt = async (fn: (db: pg.ClientBase) => Promise<unknown>) => {
        try {
          await asSitusOwner(env, env.actor.tenantId, fn);
          return "done";
        } catch (e) {
          const code = (e as { code?: string }).code;
          return code?.startsWith("ERR_") ? code : ((e as { message?: string }).message ?? "").split(":")[0] || "refused";
        }
      };
      const renewVictim = await attempt((db) => recordDoctorConsent(db, randomUUID(), {
        staffId: v.staffId, publicSlug: v.slug, displayName: v.name, acknowledgementRef: "Formulir isolasi",
      }, v.consentId));
      const withdrawVictim = await attempt((db) => endDoctorConsent(db, randomUUID(), v.staffId, "clinic"));
      const readVictimHours = await attempt((db) => doctorListingHours(db, v.staffId));
      // What the caller reads back: the victim's doctor only when the caller is the victim.
      return { attempts: { renewVictim, withdrawVictim, readVictimHours }, body: asJson(await pageData(env)) };
    },
  },
);
