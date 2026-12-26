// CW-5: the forms Catat Insiden, Mutu Layanan and Kartu Alat (report, repair, card) through their server actions on a real database: each posts and stores one row;
// the same press again, also after an answer that was lost, stores nothing new; a wrong role, a form of another clinic and an incomplete form store nothing.
// Only the request layer is replaced (as tests/pharmacy/resep-actions.test.ts). Synthetic data.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown, loseAnswer: false }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {} }) }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));
// The real transaction; `loseAnswer` drops the answer after the commit.
vi.mock("../../src/db/rls/context", async (orig) => {
  const real = await orig<typeof import("../../src/db/rls/context")>();
  return { ...real, withTenantContext: async (...args: Parameters<typeof real.withTenantContext>) => {
    const r = await real.withTenantContext(...args);
    if (io.loseAnswer) { io.loseAnswer = false; throw new Error("connection terminated"); }
    return r;
  } };
});

const { APP_GROUP_ROLE } = await import("../../src/db/rls/context");
const { openAppPool } = await import("../../src/db/rls/pool");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { renderedContext } = await import("../../src/modules/org/context/context");
const { createHarness, testPool } = await import("../rls/harness");
const incident = await import("../../src/app/(app)/keluhan/insiden/actions");
const quality = await import("../../src/app/(app)/kepatuhan/mutu/actions");
const device = await import("../../src/app/(app)/logbook/alat/actions");

process.env.DEPLOY_ENV = "local";
type T = { tenantId: string; b1: string };
type P = { acc: string; tenantId: string; role: Role; branch: string };
let h: Awaited<ReturnType<typeof createHarness>>; let app: pg.Pool; let owner: pg.Pool; let n = 0;
let A: T; let B: T; let NUR: P; let MGR: P; let FO: P; let FIN: P; let BMGR: P; let BNUR: P;

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Formulir Sintetis', 'emkm')`, [tenantId]);
  return { tenantId, b1: (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'F1', 'F1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`form${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Petugas Formulir ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (role !== "purchasing") await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 }); // Level 2: every branch
  return { acc, tenantId: t.tenantId, role, branch: t.b1 };
}
const laser = async (t: T) => (await h.admin.query(`insert into branch_devices (tenant_id, branch_id, device_type, label) values ($1, $2, 'laser', $3) returning id`, [t.tenantId, t.b1, `Laser ${++n}`])).rows[0].id as string;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  A = await tenant(); B = await tenant();
  NUR = await person(A, "nurse"); MGR = await person(A, "manager"); FO = await person(A, "fo_cashier"); FIN = await person(A, "purchasing");
  BMGR = await person(B, "manager"); BNUR = await person(B, "nurse");
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

type State = { error?: string; ok?: string; n?: number };
type Action = (p: State, f: FormData) => Promise<State>;
/** Posts the form as `p` has it on the screen; `key` is the one drawn with the form. A redirect after a save is an answer too. */
async function post(p: P, act: Action, fields: Record<string, string>, key: string, prev: State = {}): Promise<State> {
  const context = await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
  io.rc = { kind: "ok", active: { context, roles: [context.actingRole] } };
  const c = renderedContext(context);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: c.t, ctx_r: c.r, ctx_b: c.b, key, ...fields })) f.append(k, v);
  try {
    return await act(prev, f);
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("redirect ")) return { ok: e.message };
    throw e;
  }
}
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

type Case = {
  name: string; act: () => Action; table: string; by: () => P; refused: (() => P) | null; other: () => P;
  fields: () => Promise<Record<string, string>>; without: string; says: string; stored: Record<string, unknown>;
};
const reported = async () => {
  const id = await laser(A);
  await post(NUR, device.reportAction as Action, { branch: A.b1, device: id, usable: "no", problem: "Layar mati" }, crypto.randomUUID());
  return { id, report: (await h.admin.query(`select id from device_reports where device_id = $1`, [id])).rows[0].id as string };
};
const CASES: Case[] = [
  { name: "Catat Insiden", act: () => incident.reportAction as Action, table: "clinical_incidents", by: () => NUR, refused: null, /* every role reports what it saw (07) */ other: () => BNUR, without: "summary", says: "Tulis ringkasan kejadian.",
    fields: async () => ({ branch: A.b1, classification: "kpc", occurred_at: `${today()}T00:01`, summary: `Lantai licin ${++n}`, immediate_response: "Lantai dikeringkan" }),
    stored: { classification: "kpc", immediate_response: "Lantai dikeringkan" } },
  { name: "Mutu Layanan", act: () => quality.recordAction as Action, table: "quality_results", by: () => MGR, refused: () => FO, other: () => BMGR, without: "observed", says: "Tulis angka paling sedikit 1.",
    fields: async () => ({ branch: A.b1, indicator: "hand_hygiene", period: `${today().slice(0, 7)}-01`, observed: "200", met: "170", seen: "0" }), stored: { indicator: "hand_hygiene", observed: 200, met: 170 } },
  { name: "Laporkan Alat Bermasalah", act: () => device.reportAction as Action, table: "device_reports", by: () => NUR, refused: () => FIN, other: () => BNUR, without: "problem", says: "Tulis masalahnya, 3 sampai 500 huruf.",
    fields: async () => ({ branch: A.b1, device: await laser(A), usable: "no", problem: "Layar mati" }), stored: { usable: false, problem: "Layar mati" } },
  { name: "Sudah Bisa Dipakai", act: () => device.repairAction as Action, table: "logbook_entries", by: () => NUR, refused: () => FIN, other: () => BNUR, without: "repaired_by", says: "Tulis siapa yang memperbaiki, paling sedikit 2 huruf.",
    fields: async () => { const r = await reported(); return { branch: A.b1, device: r.id, seen: r.report, repaired_by: "Teknisi Uji", result: "ok", note: "" }; }, stored: { result: "ok" } },
  { name: "Kartu Alat", act: () => device.cardAction as Action, table: "device_cards", by: () => MGR, refused: () => FO, other: () => BMGR, without: "version", says: "Periksa kembali isian.",
    fields: async () => ({ branch: A.b1, device: await laser(A), version: "0", bought_on: "2026-01-10", warranty_until: "2027-01-10", technician_name: "Teknisi Uji", technician_phone: "0812 0000 0001", serial_no: "SN-UJI", permit_no: "" }),
    stored: { serial_no: "SN-UJI", technician_name: "Teknisi Uji" } },
];
const count = async (table: string) => (await h.admin.query(`select count(*)::int as c from ${table}`)).rows[0].c as number;

describe("clinical forms, posted", () => {
  it("Catat Insiden: the time typed is the clock of the branch, east of Jakarta too; a day that does not exist is refused", async () => {
    await h.admin.query(`update branches set timezone = 'Asia/Jayapura' where id = $1`, [A.b1]);
    const fields = { branch: A.b1, classification: "kpc", summary: "Lampu ruang mati", immediate_response: "Lampu diganti" };
    const [before, on] = [31, 30].map((d) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10)); // an incident is taken for a year at most
    expect((await post(NUR, incident.reportAction as Action, { ...fields, occurred_at: `${on}T08:30` }, crypto.randomUUID())).ok).toBeTruthy();
    expect((await h.admin.query(`select occurred_at from clinical_incidents where summary = 'Lampu ruang mati'`)).rows[0].occurred_at.toISOString()).toBe(`${before}T23:30:00.000Z`);
    expect((await post(NUR, incident.reportAction as Action, { ...fields, occurred_at: "2026-13-02T08:30" }, crypto.randomUUID())).error).toBe("Isi waktu kejadian.");
    await h.admin.query(`update branches set timezone = 'Asia/Jakarta' where id = $1`, [A.b1]);
  });
  it.each(CASES)("$name: one row, and the second press stores nothing new", async (c) => {
    const fields = await c.fields(); const before = await count(c.table); const key = crypto.randomUUID();
    const first = await post(c.by(), c.act(), fields, key);
    expect(first.error).toBeUndefined();
    expect(first.ok).toBeTruthy();
    expect(await count(c.table)).toBe(before + 1);
    expect((await h.admin.query(`select * from ${c.table} where tenant_id = $1 order by id desc limit 1`, [A.tenantId])).rows[0]).toMatchObject(c.stored);
    expect((await post(c.by(), c.act(), fields, key)).error).toBeUndefined();
    expect(await count(c.table)).toBe(before + 1);
  });
  it.each(CASES.filter((c) => c.name !== "Mutu Layanan"))("$name: the answer was lost after the save, the same form sent again stores nothing new", async (c) => {
    const fields = await c.fields(); const before = await count(c.table); const key = crypto.randomUUID();
    io.loseAnswer = true;
    const lost = await post(c.by(), c.act(), fields, key, { n: 2 });
    expect(lost).toMatchObject({ n: 2 }); // the form keeps its key
    expect(lost.error).toBeTruthy();
    expect((await post(c.by(), c.act(), fields, key, lost)).ok).toBeTruthy();
    expect(await count(c.table)).toBe(before + 1);
  });
  it.each(CASES)("$name: refused for a role without it, for another clinic and when a field is missing", async (c) => {
    const fields = await c.fields(); const before = await count(c.table);
    if (c.refused) expect((await post(c.refused(), c.act(), fields, crypto.randomUUID())).error).toBeTruthy();
    expect((await post(c.other(), c.act(), fields, crypto.randomUUID())).error).toBeTruthy(); // the ids of clinic A
    expect((await post(c.by(), c.act(), { ...fields, [c.without]: "" }, crypto.randomUUID())).error).toBe(c.says);
    expect(await count(c.table)).toBe(before);
  });
  it("a form that was drawn in another context is refused before the database", async () => {
    for (const c of CASES) {
      const before = await count(c.table);
      expect((await post(c.by(), c.act(), { ...(await c.fields()), ctx_b: crypto.randomUUID() }, crypto.randomUUID())).error).toBeTruthy();
      if (c.table !== "logbook_entries") expect(await count(c.table)).toBe(before);
    }
  });
});
