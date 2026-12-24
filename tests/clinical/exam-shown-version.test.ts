// The decision on a Beauty Consultant fact carries the version the sheet showed (rule 108, 0206; fu-clinical): Benar, Koreksi, Tidak ada
// alergi and Kembalikan. A value another doctor changed since is refused with the reload text and nothing is written; so is a post without
// a version or with a broken one. Through the server action against a real database; only the request layer is replaced. Synthetic data (MIG-2).
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {} }) }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));
vi.mock("../../src/auth/instance", () => ({ getAuth: async () => ({}) }));

const { APP_GROUP_ROLE, withTenantContext } = await import("../../src/db/rls/context");
const { openAppPool } = await import("../../src/db/rls/pool");
const { decideAllergy, examSheet, openExam } = await import("../../src/modules/clinical/exam/exam");
const { openIntake, saveIntake, sendIntake } = await import("../../src/modules/clinical/intake/intake");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { renderedContext } = await import("../../src/modules/org/context/context");
const { createHarness, testPool } = await import("../rls/harness");
const { verifyAction } = await import("../../src/app/(app)/pemeriksaan/actions");
const { STALE_VERSION } = await import("../../src/app/(app)/pemeriksaan/labels");
const { loadVisit } = await import("../../src/app/(app)/pendampingan/data");

process.env.DEPLOY_ENV = "local";

type P = { acc: string; tenantId: string; role: Role; branch: string };
let h: Awaited<ReturnType<typeof createHarness>>;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
let tenantId: string;
let DOC: P; let DOC2: P; let BC: P; let BC2: P; let BDOC: P;

async function clinic() {
  const id = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Versi Sintetis', 'emkm')`, [id]);
  const b = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [id, c])).rows[0].id as string;
  return { id, b1: await b("V1"), b2: await b("V2") };
}
async function person(tenant: string, role: Role, branch: string): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`ver${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: tenant, accountId: acc, displayName: `Staf Versi ${n}` });
  const staffRoleId = await assignRole(h.admin, { tenantId: tenant, staffId, role });
  await assignBranch(h.admin, { tenantId: tenant, staffRoleId, branchId: branch });
  return { acc, tenantId: tenant, role, branch };
}
const ctxOf = (p: P) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await ctxOf(p), fn);
const key = () => crypto.randomUUID();
type X = { visit: string; exam: string };

// One patient with an open visit at both branches; today's allergy answer of the first is the fact under test.
async function patientAtBoth(allergy = "Obat bius") {
  const patient = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), 'Pasien Versi', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`, [tenantId, DOC.branch])).rows[0].id as string;
  const open = async (doc: P, bc: P, facts: { kind: "allergy" | "medication"; value: string }[]) => {
    const visit = (await h.admin.query(
      `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1)) returning id`,
      [tenantId, doc.branch, patient])).rows[0].id as string;
    const { intakeId } = await as(bc, (db) => openIntake(db, key(), visit));
    await as(bc, (db) => saveIntake(db, key(), intakeId, { complaint: "Kontrol", facts }));
    await as(bc, (db) => sendIntake(db, key(), intakeId));
    return { visit, exam: (await as(doc, (db) => openExam(db, key(), visit))).examId };
  };
  const here = await open(DOC, BC, [{ kind: "allergy", value: allergy }]);
  const there = await open(DOC2, BC2, [{ kind: "medication", value: "Tidak ada" }]);
  const fact = (await h.admin.query(`select id from intake_facts where patient_id = $1 and kind = 'allergy'`, [patient])).rows[0].id as string;
  return { here, there, fact };
}
async function post(p: P, x: X, fields: Record<string, string | undefined>) {
  const context = await ctxOf(p);
  io.rc = { kind: "ok", active: { context } };
  const c = renderedContext(context);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: c.t, ctx_r: c.r, ctx_b: c.b, key: key(), visit: x.visit, exam: x.exam, ...fields })) if (v !== undefined) f.append(k, v);
  return verifyAction({}, f);
}
const cautionOf = async (p: P, x: X, fact: string) => (await as(p, (db) => examSheet(db, x.visit))).cautions.find((c) => c.fact_id === fact);
const rows = async (fact: string) => (await h.admin.query(`select examination_id, decision, corrected_value, version from intake_verifications where fact_id = $1 order by verified_at`, [fact])).rows;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  const a = await clinic();
  const b = await clinic();
  tenantId = a.id;
  DOC = await person(a.id, "doctor", a.b1); BC = await person(a.id, "bc", a.b1);
  DOC2 = await person(a.id, "doctor", a.b2); BC2 = await person(a.id, "bc", a.b2);
  BDOC = await person(b.id, "doctor", b.b1);
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

const DECISIONS: [string, Record<string, string>][] = [
  ["Benar", { decision: "confirmed" }],
  ["Koreksi", { decision: "corrected", value: "Artikain" }],
  ["Tidak ada alergi", { clear: "1" }],
];

describe("a decision on what the sheet showed", () => {
  it.each(DECISIONS)("%s: refused with the reload text when another doctor decided since; accepted on the value now shown", async (_name, fields) => {
    const x = await patientAtBoth();
    const before = (await cautionOf(DOC, x.here, x.fact))!.shown;
    expect(await post(DOC2, x.there, { fact: x.fact, decision: "corrected", value: "Lidokain", shown: before })).toMatchObject({ ok: "Koreksi tersimpan." });
    const refused = await post(DOC, x.here, { fact: x.fact, shown: before, ...fields });
    expect(refused).toMatchObject({ error: STALE_VERSION, n: 1 });
    expect(refused.ok).toBeUndefined();
    if (fields.value) expect(refused.values).toEqual({ value: fields.value }); // the typed correction stays in the form
    expect((await rows(x.fact)).map((r) => r.examination_id)).toEqual([x.there.exam]);
    expect((await cautionOf(DOC, x.here, x.fact))?.value).toBe("Lidokain");
    const after = await post(DOC, x.here, { fact: x.fact, shown: (await cautionOf(DOC, x.here, x.fact))!.shown, ...fields });
    // Rule 109: a standing allergy is cleared with a reason, in the red box; this post says where.
    if (fields.clear) expect(after.error).toMatch(/tombol Hapus di kotak alergi/);
    else expect(after.error).toBeUndefined();
    expect((await cautionOf(DOC, x.here, x.fact))?.value).toBe(fields.value ?? "Lidokain");
  });

  it.each(DECISIONS)("%s: a post without a version, or with a broken one, is refused and writes nothing", async (_name, fields) => {
    const x = await patientAtBoth();
    for (const shown of [undefined, "", "kemarin", "2026-10-01", "2026-10-01T00:00:00Z'; --"]) {
      expect(await post(DOC, x.here, { fact: x.fact, shown, ...fields })).toMatchObject({ error: STALE_VERSION });
    }
    expect(await rows(x.fact)).toEqual([]);
  });

  it("Kembalikan: carries the version of the clearing it lists; refused after another branch decided", async () => {
    const x = await patientAtBoth("Lateks");
    const clear = async () => { const { shown } = (await cautionOf(DOC2, x.there, x.fact))!; await as(DOC2, (db) => decideAllergy(db, key(), x.there.visit, x.fact, { decision: "cleared", reason: "Salah catat" }, shown)); };
    const listed = async () => (await as(DOC2, (db) => examSheet(db, x.there.visit))).cleared_allergies[0];
    const undo = (shown?: string) => post(DOC2, x.there, { fact: x.fact, decision: "confirmed", undo: "1", shown });
    await clear();
    expect(await undo()).toMatchObject({ error: STALE_VERSION });
    expect(await undo((await listed()).shown)).toMatchObject({ ok: "Alergi dikembalikan." });
    expect((await cautionOf(DOC2, x.there, x.fact))?.value).toBe("Lateks");
    await clear();
    const old = (await listed()).shown;
    const now = (await as(DOC, (db) => examSheet(db, x.here.visit))).intake!.facts.find((f) => f.id === x.fact)!;
    expect(await post(DOC, x.here, { fact: x.fact, decision: "corrected", value: "Lateks, ruam", shown: now.shown })).toMatchObject({ ok: "Koreksi tersimpan." });
    expect(await undo(old)).toMatchObject({ error: STALE_VERSION });
    expect((await cautionOf(DOC, x.here, x.fact))?.value).toBe("Lateks, ruam");
  });

  it("another clinic's doctor is refused, whatever version is sent, and learns nothing about the fact", async () => {
    const x = await patientAtBoth();
    const { shown } = (await cautionOf(DOC, x.here, x.fact))!;
    const texts = await Promise.all([shown!, "2026-10-01T00:00:00.000001+00:00"].map(async (s) => (await post(BDOC, x.here, { fact: x.fact, decision: "confirmed", shown: s })).error));
    expect(new Set(texts).size).toBe(1);
    expect(texts[0]).toContain("tidak ditemukan");
    expect(await rows(x.fact)).toEqual([]);
  });
});

// Riwayat names them beside "Tidak ada alergi" (intake-prior-line.test.ts), so they are read on every state of the page, not only a draft.
it("the Beauty Consultant's page reads the allergies still recorded after the intake was sent; another branch or clinic reads nothing", async () => {
  const x = await patientAtBoth("Penisilin");
  const load = async (p: P) => {
    io.rc = { kind: "ok", active: { context: await ctxOf(p) } };
    return loadVisit(x.here.visit);
  };
  const d = await load(BC);
  expect(d.kind === "ok" && [d.page.intake?.state, d.cautions?.map((c) => c.value)]).toEqual(["sent", ["Penisilin"]]);
  for (const p of [BC2, await person(BDOC.tenantId, "bc", BDOC.branch)]) expect(await load(p)).toEqual({ kind: "not-found" });
});

// Rule 108 at the front desk (_alergi/front-desk.tsx, P20): a merge never re-points a visit, so the open visit may stand under the merged file.
it("Catat Alergi at the front desk finds the open visit of a merged file; not a closed one, another branch's, nor another role", async () => {
  const { FrontDeskAllergy } = await import("../../src/app/(app)/pemeriksaan/_alergi/front-desk");
  const FO = await person(tenantId, "fo_cashier", DOC.branch!);
  const x = await patientAtBoth();
  const gone = (await h.admin.query(`select patient_id from visits where id = $1`, [x.here.visit])).rows[0].patient_id as string;
  const other = await patientAtBoth();
  const keep = (await h.admin.query(`select patient_id from visits where id = $1`, [other.here.visit])).rows[0].patient_id as string;
  await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where patient_id = $1`, [keep]);
  const found = async (who: P, patient: string) => {
    io.rc = { kind: "ok", active: { context: await ctxOf(who) } };
    return ((await FrontDeskAllergy({ patient })) as { props: { visit: string } } | null)?.props.visit;
  };
  expect(await found(FO, keep)).toBeUndefined();
  await h.admin.query(`insert into patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as) values ($1, $2, $3, 'Berkas ganda sintetis', (select id from staff where tenant_id = $1 limit 1), 'records_officer')`, [tenantId, keep, gone]);
  expect(await found(FO, keep)).toBe(x.here.visit); // this branch's visit, not the one open at the other branch
  expect(await found(BC, keep)).toBeUndefined();
  await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [x.here.visit]);
  expect(await found(FO, keep)).toBeUndefined();
});
