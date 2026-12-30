// Real-patient gate reasons in Owner's go-live list (row 1): parity with real_patient_gate(),
// local vs production filtering, live clinic production hold, and tenant isolation on PostgreSQL.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { SAMPLES } from "../../src/app/(app)/kepatuhan/samples";
import { goLiveRows, heldOnly, readGoLive } from "../../src/app/(app)/ringkasan/owner/go-live";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { decideEvidence, register, uploadEvidence } from "../../src/modules/compliance/compliance";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { TENANT_OBLIGATIONS } from "../../src/modules/platform/residency";
import { createHarness, type Harness, testPool } from "../rls/harness";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", async (o) => ({ ...(await o<object>()), requestContext: async () => io.rc, appPool: async () => io.pool }));

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

async function tenant(state = "onboarding"): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Gate Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("G1"), b2: await br("G2") };
}
async function give(p: Omit<P, "role">, role: Role, ...branches: string[]): Promise<P> {
  const rid = await assignRole(h.admin, { tenantId: p.tenantId, staffId: p.staffId, role });
  for (const b of WIDE.includes(role) ? [] : branches) await assignBranch(h.admin, { tenantId: p.tenantId, staffRoleId: rid, branchId: b });
  return { ...p, role, branch: WIDE.includes(role) ? undefined : branches[0] };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`gate${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Gate ${n}` });
  return give({ acc, staffId, tenantId: t.tenantId }, role, ...(branches.length ? branches : [t.b1]));
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const pdf = (s = String(++n)) => Buffer.from(`%PDF-1.7\nsintetis ${s}\n%%EOF\n`);

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

describe("first-patient gate in go-live list", () => {
  it("parity: every code real_patient_gate() can emit maps to a specific row in goLiveRows", async () => {
    const prosrc = (await h.admin.query<{ prosrc: string }>(
      `select prosrc from pg_proc where pronamespace = 'public'::regnamespace and proname = 'real_patient_gate'`,
    )).rows[0]?.prosrc ?? "";
    const literals = [...new Set([...prosrc.matchAll(/'([a-z_]+:[a-z_:]*)'/g)].map((m) => m[1]))];
    expect(literals.length).toBeGreaterThanOrEqual(8);

    const loopMatch = /array\[([^\]]*)\]\s*LOOP/i.exec(prosrc);
    expect(loopMatch).not.toBeNull();
    const keys = [...loopMatch![1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect([...keys].sort()).toEqual([...TENANT_OBLIGATIONS].sort());

    const allCodes = [
      ...literals.filter((c) => c !== "obligation:").map((c) => (c.endsWith(":") ? `${c}database` : c)),
      ...keys.map((k) => `obligation:${k}`),
    ];
    for (const code of allCodes) {
      const { rows } = goLiveRows([code], [], []);
      expect(rows, code).toHaveLength(1);
      expect(rows[0].title, code).not.toBe("Pemeriksaan akhir");
      expect(rows[0].title, code).not.toBe("Dokumen wajib klinik");
    }
  });

  it("onboarding clinic sees privacy papers in local, plus residency codes in production; gate codes alone never say open", async () => {
    const t = await tenant("onboarding");
    const own = await person(t, "owner");

    const local = await as(own, (db) => readGoLive(db, { DEPLOY_ENV: "local" }));
    expect(local).not.toBeNull();
    expect(local!.codes).toContain("obligation:appointment_dpo");
    expect(local!.codes).toContain("obligation:dpia");
    expect(local!.codes.some((c) => c.startsWith("residency:"))).toBe(false);
    expect(local!.codes.some((c) => c.startsWith("obligation:vendor_"))).toBe(false);

    const prod = await as(own, (db) => readGoLive(db, { DEPLOY_ENV: "production" }));
    expect(prod).not.toBeNull();
    expect(prod!.codes).toContain("obligation:appointment_dpo");
    expect(prod!.codes).toContain("obligation:dpia");
    expect(prod!.codes).toContain("residency:unattested");

    // (4) All go-live points gone, only the gate codes of (2) remain: never says "KlinikMu membuka klinik".
    const gateOnly = local!.codes.filter((c) => c.startsWith("obligation:"));
    expect(gateOnly).toContain("obligation:dpia");
    const { rows } = goLiveRows(gateOnly, local!.branches, [], local!.papers);
    expect(rows.map((r) => r.title)).not.toContain("KlinikMu membuka klinik");
    expect(rows.map((r) => r.note).join(" ")).not.toContain("Semua syarat sudah lengkap");
    expect(heldOnly(rows)).toBe(true);
  });

  it("live clinic returns null in local, returns obligation:dpia in production, and ignores another clinic's approved papers", async () => {
    const t1 = await tenant("live");
    const own1 = await person(t1, "owner");

    // Second clinic approves all three tenant real-patient obligations; must never satisfy clinic 1.
    const t2 = await tenant("live");
    const own2 = await person(t2, "owner");
    for (const k of TENANT_OBLIGATIONS) {
      await as(own2, async (db) => {
        const { fileId } = await uploadEvidence(db, { obligationKey: k, fileName: `${k}.pdf`, content: pdf(), expertName: "Pemilik Sintetis", documentDate: "2026-01-10" });
        const row = (await register(db)).find((r) => r.obligationKey === k)!;
        await decideEvidence(db, row.itemId!, fileId, "approved", undefined, "2028-01-10");
      });
    }

    expect(await as(own1, (db) => readGoLive(db, { DEPLOY_ENV: "local" }))).toBeNull();

    const prod = await as(own1, (db) => readGoLive(db, { DEPLOY_ENV: "production" }));
    expect(prod).not.toBeNull();
    expect(prod!.codes).toContain("obligation:dpia");
    expect(prod!.codes).toContain("obligation:appointment_dpo");

    // Suspended clinic in production returns null (new_booking capability is false).
    await h.admin.query(`update tenants_registry set lifecycle_state = 'suspended' where id = $1`, [t1.tenantId]);
    expect(await as(own1, (db) => readGoLive(db, { DEPLOY_ENV: "production" }))).toBeNull();
  });

  it("a gate that cannot be read is a point of its own before the clinic is live, and leaves the rest of the list", async () => {
    const t = await tenant("onboarding");
    const own = await person(t, "owner");
    const broken = (db: pg.PoolClient) => new Proxy(db, { get: (o, k) => k !== "query" ? Reflect.get(o, k)
      : (sql: string, v?: unknown[]) => (sql.includes("real_patient_gate_status") ? o.query("select 1/0") : o.query(sql, v)) });
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = (await as(own, (db) => readGoLive(broken(db), { DEPLOY_ENV: "production" })))!;
      expect(r.codes).toContain("gate:unread");
      expect(r.codes.some((c) => c.startsWith("clinical:"))).toBe(true);
      expect(r.branches).toHaveLength(2);
      await h.admin.query(`update tenants_registry set lifecycle_state = 'live' where id = $1`, [t.tenantId]);
      expect(await as(own, (db) => readGoLive(broken(db), { DEPLOY_ENV: "production" }))).toBeNull();
    } finally { said.mockRestore(); }
  });

  it("Kepatuhan counts the missing papers that hold real patients: all of them for a new Owner, none for Finance", async () => {
    const t = await tenant("onboarding");
    const { loadRegister } = await import("../../src/app/(app)/kepatuhan/data");
    const ask = async (p: P) => {
      io.pool = app;
      io.rc = { kind: "ok", active: { context: await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), branches: [{ id: t.b1 }] } };
      const r = await loadRegister(undefined);
      if (r.kind !== "ok") throw new Error(r.kind);
      return r;
    };
    const own = await ask(await person(t, "owner"));
    // The agreement and the eight papers that have a sample.
    expect(own.holding).toBe(1 + Object.keys(SAMPLES).length);
    expect(own.missing).toBeGreaterThan(own.holding);
    expect((await ask(await person(t, "finance"))).holding).toBe(0);
  });
});
