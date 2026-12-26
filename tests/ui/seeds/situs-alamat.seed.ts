// Seed for tests/ui/situs-alamat.spec.ts (pnpm ui:run; not part of pnpm test): six clinics whose sites and own domains stand at different points of
// drizzle/0426, and two people of KlinikMu. Synthetic; the domains are made up and nothing is looked up. Writes $UI_OUT/seed.json.
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createAuth } from "../../../src/auth/server";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../../src/db/rls/context";
import { openAppPool } from "../../../src/db/rls/pool";
import { bootstrapFirstPlatformOwner } from "../../../src/db/vendor-bootstrap";
import { assignRole, createMembership, roleSource } from "../../../src/modules/org/identity";
import { createVendorStaff } from "../../../src/modules/vendor/staff/staff";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the Alamat Situs browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const h = await createHarness();
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE])), vendorUrl = h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE]));
  const app = await openAppPool({ connectionString: appUrl, max: 3 }), authPool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE), owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const auth = createAuth({ pool: authPool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(app) });
  const password = "kuda-laut berenang 2026"; // synthetic
  async function clinic(slug: string, name: string, state: "draft" | "published") {
    const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, `PT ${name}`]);
    await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'B1', 'Cabang Satu', 'Asia/Jakarta')`, [tenantId]);
    const email = `owner.${slug}@klinik-sintetis.test`;
    const acc = (await auth.createStaffAccount({ email, name: `Owner ${name}`, password })).id;
    const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: `Owner ${name}` });
    await assignRole(h.admin, { tenantId, staffId, role: "owner" });
    await h.admin.query(`insert into public_sites (tenant_id, slug, state, first_published_at, brand_name, updated_by) values ($1, $2, $3, $4, $5, $6)`,
      [tenantId, slug, state === "draft" ? "draft" : "unpublished", state === "draft" ? null : new Date(), name, staffId]);
    const reader = `marketing.${slug}@klinik-sintetis.test`;
    const m = await createMembership(owner, { tenantId, accountId: (await auth.createStaffAccount({ email: reader, name: `Marketing ${name}`, password })).id, displayName: `Marketing ${name}` });
    await assignRole(h.admin, { tenantId, staffId: m.staffId, role: "marketing" });
    return { tenantId, email, reader };
  }
  async function domain(c: { tenantId: string }, name: string, cols: Record<string, unknown>) {
    const v = { tenant_id: c.tenantId, kind: "own", name, domain: name.replace(/^(www|booking)\./, ""), proof: randomBytes(24).toString("base64url"), state_since: new Date(Date.now() - 26 * 3600_000), ...cols };
    await h.admin.query(`insert into site_hostnames (${Object.keys(v).join(", ")}) values (${Object.keys(v).map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(v));
  }
  const now = new Date(), soon = new Date(Date.now() + 6 * 86400_000);
  const baru = await clinic("klinik-baru", "Klinik Baru Sintetis", "draft");
  const pasang = await clinic("klinik-melati", "Klinik Melati Sintetis", "published");
  const aktif = await clinic("klinik-anggrek", "Klinik Anggrek Sintetis", "published");
  const rusak = await clinic("klinik-kenanga", "Klinik Kenanga Sintetis", "published");
  const live = { proof_seen_at: now, activated_at: now, probe_ok_at: now, probe_good: 2, turnstile_slot: 1, turnstile_ok_at: now };
  await domain(aktif, "www.klinikanggrek.co.id", { state: "active", is_main: true, ...live });
  await domain(rusak, "www.klinikkenanga.com", { state: "failed", reason: "cname_wrong", wanted_main: true, ...live, probe_bad: 3 });
  const po = "po.domain@vendor-sintetis.test";
  await bootstrapFirstPlatformOwner(h.ownerUrl(), { email: po, name: "Pemilik Platform", cidr: "203.0.113.0/24", label: "Kantor vendor", password, confirm: password });
  // The second person: a colleague at KlinikMu. The new staff function wants the caller's second factor; it is set only around the call.
  const op2 = "dukungan.domain@vendor-sintetis.test", second = (await auth.createStaffAccount({ email: op2, name: "Sari Dukungan", password })).id;
  const boss = (await h.admin.query(`update auth_user set two_factor_enabled = true where email = $1 returning id`, [po])).rows[0].id as string;
  const c = await owner.connect();
  try { await createVendorStaff(c, { accountId: boss, ip: "203.0.113.10", mfaAt: new Date() }, second, "Sari Dukungan", ["support"]); } finally { c.release(); }
  await h.admin.query(`update auth_user set two_factor_enabled = false where id = $1`, [boss]);
  // Two clinics that say the same domain is theirs: this one's proof came second. And one that changes its domain: the old one serves, the new one waits for its CNAME.
  const rebut = await clinic("klinik-rebut", "Klinik Rebut Sintetis", "published");
  await domain(rebut, "www.klinikanggrek.co.id", { state: "waiting", reason: "name_taken", wanted_main: true, deadline_at: soon });
  const pindah = await clinic("klinik-pindah", "Klinik Pindah Sintetis", "published");
  await domain(pindah, "www.kliniklama.co.id", { state: "active", is_main: true, wanted_main: true, ...live });
  const both = { proof: randomBytes(24).toString("base64url"), domain: "klinikbaru.id", state: "checking", proof_seen_at: now, turnstile_slot: 1, deadline_at: soon };
  await domain(pindah, "klinikbaru.id", { ...both, reason: "cname_wrong" });
  await domain(pindah, "www.klinikbaru.id", { ...both, reason: "certificate" });
  // A name that waits for the hand of KlinikMu, recorded by nobody yet.
  const tangan = await clinic("klinik-dahlia", "Klinik Dahlia Sintetis", "published");
  await domain(tangan, "booking.klinikdahlia.id", { state: "checking", reason: "turnstile", wanted_main: true, proof_seen_at: now, turnstile_slot: 1, deadline_at: soon });
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ password, baru: baru.email, pasang: pasang.email, aktif: aktif.email, rusak: rusak.email, rebut: rebut.email, pindah: pindah.email, marketing: rusak.reader, po, op2, appUrl, authUrl, vendorUrl, db: h.dbName, specEnv: { APP_BASE: process.env.UI_BASE } }));
  await app.end(); await authPool.end(); await owner.end();
});
