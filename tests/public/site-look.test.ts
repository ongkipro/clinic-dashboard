// The look of the public site (drizzle/0430, CLINIC-SITE.md 4.1): who may save it, what the table refuses, that it is live without a publication, that
// two people do not overwrite each other, and that the preview shows what is not published without publishing it.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ROLES } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { renderedContext } from "../../src/modules/org/context/context";
import { assignRole, createMembership } from "../../src/modules/org/identity";
import { previewPublicSite, publishPublicSite, resolvePublicSiteBySlug, saveSiteSettings, unpublishPublicSite } from "../../src/modules/public-site";
import { getSiteLook, normalizeLook, saveSiteLook, sectionOrder, type SiteLookForm } from "../../src/modules/public-site/look";
import { putSiteMedia, readOwnMedia, readPublicMedia } from "../../src/modules/public-site/media";
import type { SectionId } from "../../src/site-designs/_contract";
import { readableAccent } from "../../src/styles/tokens";
import type { IsolationEnv } from "../isolation/case";
import { asSitusOwner, ensurePublishedSiteSeed } from "../isolation/cases/situs.cases";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { pngOf } from "../support/whole-png";

// The two form posts of Tampilan run against the same database (VW-6): only who is signed in is given here.
const who = vi.hoisted(() => ({ pool: null as unknown, context: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("../../src/modules/org/context/store", async (real) => ({ ...(await real<object>()), requestContext: async () => ({ kind: "ok", active: { context: who.context } }), appPool: async () => who.pool }));
const { backToDefaultAction, saveLookAction } = await import("../../src/app/(app)/situs/tampilan/actions");

const png = (s: string) => pngOf(2, 1, undefined, s);
const fileOf = (ref: string) => ref.slice(ref.lastIndexOf("/") + 1);

describe("look values", () => {
  it("anything unknown falls back to the default; an order names every section once", () => {
    expect(normalizeLook({ mood: "neon", cover: "video", order: ["cabang", "cabang", "x"], heroSmall: "https://x.test/a.png" })).toMatchObject({
      mood: "tenang", cover: "foto", order: ["cabang", "perawatan", "dokter", "cara"], steps: true, heroSmall: null });
    expect(sectionOrder("cara")).toEqual(["perawatan", "dokter", "cabang", "cara"]);
  });
  it("a colour that cannot be read is darkened, one that can stays", () => {
    expect(readableAccent("#FFD60A")).toMatchObject({ changed: true });
    expect(readableAccent("#101010")).toEqual({ accent: "#101010", changed: false });
    expect(normalizeLook({ accent: "#FFD60A" }).accent).toBe(readableAccent("#FFD60A").accent);
    expect(normalizeLook(null, "red; background:url(x)").accent).toMatch(/^#[0-9A-F]{6}$/i);
  });
});

describe("look and preview in the database", () => {
  let h: Harness;
  let app: pg.Pool;
  let owner: pg.Pool;
  let env: IsolationEnv;
  let slug: string;
  const A = { tenantId: "", branchId: "" };
  let signed: Record<string, string> = {}; // what ContextFields puts into every form
  const own = <R>(fn: (db: pg.ClientBase) => Promise<R>) => asSitusOwner(env, A.tenantId, fn);
  const look = () => own((db) => getSiteLook(db)) as Promise<SiteLookForm>;

  beforeAll(async () => {
    h = await createHarness();
    app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
    owner = testPool({ connectionString: h.ownerUrl(), max: 3 });
    A.tenantId = (await h.admin.query<{ id: string }>(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Tampilan', 'emkm')`, [A.tenantId]);
    A.branchId = (await h.admin.query<{ id: string }>(`insert into branches (tenant_id, code, name, timezone, licence_number) values ($1, 'tmp', 'Cabang Tampilan', 'Asia/Jakarta', '503/7/2026') returning id`, [A.tenantId])).rows[0].id;
    env = { app, owner } as unknown as IsolationEnv;
    slug = (await ensurePublishedSiteSeed(env, A.tenantId, A.branchId)).slug;
  });
  afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

  const live = async () => {
    const r = await resolvePublicSiteBySlug(slug, app);
    if (r.state !== "published") throw new Error("not published");
    return r;
  };

  it("is live at once, without a new version; the licence number shows only when switched on", async () => {
    const before = await live();
    expect(before.look).toMatchObject({ mood: "tenang", cover: "foto", steps: true });
    expect(before.licences).toEqual({});
    const now = await look();
    expect(now.licences).toBe(true);
    await own((db) => saveSiteLook(db, { ...now, mood: "hangat", cover: "gambar", order: ["cabang", "perawatan", "cara", "dokter"], steps: false, licence: true, accent: "#8C4A5B" }));
    const after = await live();
    expect(after.version).toBe(before.version);
    expect(after.look).toMatchObject({ mood: "hangat", cover: "gambar", order: ["cabang", "perawatan", "cara", "dokter"], steps: false, accent: "#8C4A5B" });
    expect(after.licences).toEqual({ tmp: "503/7/2026" });
  });

  it("two people: the second save from an old form is refused and changes nothing", async () => {
    const seen = await look();
    await own((db) => saveSiteLook(db, { ...seen, mood: "tegas" }));
    await expect(own((db) => saveSiteLook(db, { ...seen, mood: "tenang" }))).rejects.toThrow(/ERR_CONFLICT/);
    expect((await look()).mood).toBe("tegas");
  });

  it("the table refuses a mood, a cover or an order outside the lists", async () => {
    const now = await look();
    for (const bad of [{ mood: "neon" as never }, { cover: "video" as never }, { order: ["cabang", "cabang", "cara", "dokter"] as SectionId[] }, { order: ["cabang"] as SectionId[] }, { accent: "red" }]) {
      await expect(own((db) => saveSiteLook(db, { ...now, ...bad })), JSON.stringify(bad)).rejects.toMatchObject({ code: "23514" });
    }
  });

  it("only the editors of the site: the facility head and the front office are refused, and nobody without a clinic", async () => {
    const now = await look();
    for (const role of ["facility_head", "fo_cashier"] as const) {
      const acc = (await owner.query<{ id: string }>(`insert into auth_user (name, email, two_factor_enabled) values ('x', $1, true) returning id`, [`${role}@look.test`])).rows[0].id;
      const { staffId } = await createMembership(owner, { tenantId: A.tenantId, accountId: acc, displayName: role });
      const c = await owner.connect();
      try { await assignRole(c, { tenantId: A.tenantId, staffId, role }); } finally { c.release(); }
      const as = (fn: (db: pg.PoolClient) => Promise<unknown>) => withTenantContext(app, { tenantId: A.tenantId, staffId, roles: [role], allowedBranchIds: [A.branchId], activeBranchId: A.branchId }, fn);
      for (const [name, fn] of Object.entries({ view: getSiteLook, save: (db: pg.PoolClient) => saveSiteLook(db, now), preview: previewPublicSite, media: (db: pg.PoolClient) => readOwnMedia(db, `${"0".repeat(64)}.png`, null) })) {
        await expect(as(fn), `${role} ${name}`).rejects.toThrow(/ERR_FORBIDDEN/);
      }
    }
    await expect(app.query(`select site_look_view()`)).rejects.toThrow();
    await expect(app.query(`select site_preview_facts()`)).rejects.toThrow();
  });

  it("nobody else takes the clinic's site offline (VW-6)", async () => {
    const audits = async () => Number((await h.admin.query(`select count(*) n from audit_events where tenant_id = $1 and reason_code = 'public_site_unpublished'`, [A.tenantId])).rows[0].n);
    for (const role of ROLES.filter((r) => !["owner", "admin_pusat", "marketing"].includes(r))) {
      const acc = (await owner.query<{ id: string }>(`insert into auth_user (name, email, two_factor_enabled) values ('x', $1, true) returning id`, [`${role}@turun.test`])).rows[0].id;
      const { staffId } = await createMembership(owner, { tenantId: A.tenantId, accountId: acc, displayName: role });
      const c = await owner.connect();
      try { await assignRole(c, { tenantId: A.tenantId, staffId, role }); } finally { c.release(); }
      await expect(withTenantContext(app, { tenantId: A.tenantId, staffId, roles: [role], allowedBranchIds: [A.branchId], activeBranchId: A.branchId }, (db) => unpublishPublicSite(db)), role).rejects.toThrow(/ERR_FORBIDDEN/);
    }
    await expect(app.query(`select site_unpublish()`)).rejects.toThrow();
    expect((await live()).slug).toBe(slug); // still open for patients
    expect(await audits()).toBe(0);
    // the control: marketing may, it is written down, and the site opens again by a publication
    expect(await own((db) => unpublishPublicSite(db))).toEqual({ state: "unpublished", slug });
    expect((await resolvePublicSiteBySlug(slug, app)).state).toBe("not_found");
    expect(await audits()).toBe(1);
    expect(await own((db) => publishPublicSite(db))).toMatchObject({ ok: true });
  });

  it("the look form: a second press stores nothing new, an old form is refused in words (VW-6)", async () => {
    await own(async (db) => { who.context = (await db.query(`select app_staff_id() id`)).rows[0].id; });
    who.context = { tenantId: A.tenantId, staffId: who.context, roles: ["owner"], actingRole: "owner", allowedBranchIds: "*" };
    who.pool = app;
    signed = renderedContext(who.context as never);
    const now = await look();
    const form = (o: Record<string, string>) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({ mood: now.mood, cover: now.cover, accent: now.accent ?? "#0A6E86", rev: String(now.rev), steps: "on", ...o })) f.set(k, v);
      for (const s of now.order) f.append("order", s);
      for (const [k, v] of Object.entries(signed)) f.set(`ctx_${k}`, v);
      return f;
    };
    const audits = async () => Number((await h.admin.query(`select count(*) n from audit_events where tenant_id = $1`, [A.tenantId])).rows[0].n);
    const mood = now.mood === "tegas" ? "hangat" : "tegas";
    const post = form({ mood });
    expect((await saveLookAction({}, post)).ok).toMatch(/^Tampilan tersimpan/);
    const [after, written] = [await look(), await audits()];
    expect(after.mood).toBe(mood); expect(after.rev).not.toBe(now.rev);
    expect((await saveLookAction({}, post)).ok).toMatch(/^Tampilan tersimpan/); // the same press again
    expect([await look(), await audits()]).toEqual([after, written]);
    expect((await saveLookAction({}, form({ cover: now.cover === "gambar" ? "foto" : "gambar" }))).error).toMatch(/diubah orang lain/);
    expect((await saveLookAction({}, form({ mood: "neon" }))).error).toMatch(/belum lengkap/);
    expect((await saveLookAction({}, form({ accent: "red" }))).error).toMatch(/^Warna harus/);
    expect([await look(), await audits()]).toEqual([after, written]);
  });

  it("back to the default look: the second press says it already is, and stores nothing (VW-6)", async () => {
    const acc = (await h.admin.query(`insert into auth_user (name, email) values ('v', 'v@look.test') returning id`)).rows[0].id;
    const v = (await h.admin.query(`insert into vendor_staff (account_id, display_name) values ($1, 'Vendor Uji') returning id`, [acc])).rows[0].id;
    const d = (await h.admin.query(`insert into tenant_site_designs (tenant_id, design_key, contract, created_by, state, opened_at, activated_by, activated_at, decision_ref, reason)
      values ($1, 'contoh-studio', 1, $2, 'active', now(), $2, now(), 'DEC-148', 'uji') returning id`, [A.tenantId, v])).rows[0].id;
    const row = async () => (await h.admin.query(`select state, ended_by_clinic, ended_at from tenant_site_designs where id = $1`, [d])).rows[0];
    const f = new FormData();
    for (const [k, v] of Object.entries(signed)) f.set(`ctx_${k}`, v);
    expect((await backToDefaultAction({}, f)).ok).toBe("Situs memakai tampilan standar lagi.");
    const ended = await row();
    expect(ended).toMatchObject({ state: "ended", ended_by_clinic: (who.context as { staffId: string }).staffId });
    expect((await backToDefaultAction({}, f)).ok).toBe("Situs sudah memakai tampilan standar.");
    expect(await row()).toEqual(ended);
    expect((await h.admin.query(`select 1 from audit_events where object_id = $1 and reason_code = 'site_design_default'`, [d])).rowCount).toBe(1);
  });

  it("the preview shows the name and the photo that are not published; patients still get the published ones", async () => {
    const { ref } = await own((db) => putSiteMedia(db, "hero", png("baru"), null));
    const small = await own((db) => putSiteMedia(db, "hero_small", png("baru kecil"), null));
    await own((db) => saveSiteSettings(db, { slug, brandName: "Nama Baru", heroPhoto: ref, showTreatments: true, showBranches: true, accentHex: "#8C4A5B" }));
    const seen = await own((db) => previewPublicSite(db));
    expect(seen.dto).toMatchObject({ brand: "Nama Baru", heroPhoto: ref });
    expect((await live()).dto.brand).not.toBe("Nama Baru");
    expect((await live()).look.heroSmall).toBeNull(); // the small copy waits for its photo
    expect((await own((db) => readOwnMedia(db, fileOf(ref), null)))?.bytes.equals(png("baru"))).toBe(true);
    expect(await readPublicMedia(app, slug, fileOf(ref), null)).toBeNull();
    expect(await readPublicMedia(app, slug, fileOf(small.ref), null)).toBeNull();
    // another photo drops the small copy of the old one
    expect(await own((db) => publishPublicSite(db))).toMatchObject({ ok: true });
    const shown = (await live()).look.heroSmall;
    expect(shown).toBe(small.ref);
    // the photo is live now: a small copy sent on its own would be a picture that nobody published
    const alone = await own((db) => putSiteMedia(db, "hero_small", png("tidak terbit"), null));
    expect((await live()).look.heroSmall).toBe(shown);
    expect(await readPublicMedia(app, slug, fileOf(alone.ref), null)).toBeNull();
    await own((db) => putSiteMedia(db, "hero", png("lain"), null));
    expect((await look()).heroSmall).toBeNull();
  });
});
