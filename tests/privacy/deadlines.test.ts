// AU-money-4 (0553): the 72 hours of a request about personal data and of a data breach, on the first page of the privacy officers and in the bell.
// Told once at 24 hours or less and once when late, gone when the matter is answered; no name in it. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { kekRing, setKekRingForTests } from "../../src/lib/keys/runtime";
import { createLead } from "../../src/modules/crm/leads/leads";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { decideContact, requestContactClearing } from "../../src/modules/privacy/contacts/contacts";
import { privacyDeadlines, runPrivacyDeadlineScan } from "../../src/modules/privacy/deadlines";
import { assessBreach, concludeBreach, recordBreach } from "../../src/modules/privacy/privacy";
import { closeDsr, logDsr } from "../../src/modules/privacy/requests";
import { createHarness, type Harness, testPool } from "../rls/harness";

vi.mock("server-only", () => ({}));
process.env.DEPLOY_ENV = "local";
const { readAdminHome } = await import("../../src/app/(app)/ringkasan/admin-pusat/load");
const { attentionItems, deadlineAttention } = await import("../../src/app/(app)/ringkasan/owner/model");
const { loadAttention } = await import("../../src/app/(app)/ringkasan/owner/attention");

const HOUR = 3_600_000;
const ago = (h: number) => new Date(Date.now() - h * HOUR);
let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { id: string; branch: string };
type P = { acc: string; staffId: string; t: T; role: Role };
async function tenant(name: string): Promise<T> {
  const id = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [id, name]);
  return { id, branch: (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, 'DL1', 'Kemang', 'Asia/Jakarta', 'Jl. Uji') returning id`, [id])).rows[0].id };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`dl${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.id, accountId: acc, displayName: `Staf ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.id, staffId, role });
  if (role === "fo_cashier") await assignBranch(h.admin, { tenantId: t.id, staffRoleId: rid, branchId: t.branch });
  return { acc, staffId, t, role };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.t.id, actingRole: p.role, activeBranchId: p.role === "fo_cashier" ? p.t.branch : undefined }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => e.code ?? e.message);
const key = () => crypto.randomUUID();
const bell = async (t: T, subject?: string) => (await h.admin.query(
  `select type, recipient_role as role, recipient_staff_id as staff, settled_at is not null as gone from notifications
    where tenant_id = $1 and ($2::uuid is null or subject_id = $2) and type ~ '^(data_request|breach)_' order by type, recipient_role nulls last`, [t.id, subject ?? null])).rows;
const request = (p: P, received: Date) => as(p, (db) => logDsr(db, key(), { patientId: null, requester: "patient", right: "access", channel: "in_person", receivedAt: received })).then((r) => r.id);
const breach = (p: P, aware: Date) => as(p, (db) => recordBreach(db, key(), { awareAt: aware, description: "Laptop hilang milik Siti Rahasia", affectedCount: 3, dataCategories: "Nama" })).then((r) => r.breachId);

let A: T; let B: T; let OWN: P; let DPO: P; let ADM: P; let FO: P; let CS: P; let BOWN: P;
const oldRing = (() => { try { return kekRing(); } catch { return null; } })();
beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 4)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Klinik Tenggat Sintetis"); B = await tenant("PT Klinik Lain Tenggat Sintetis");
  OWN = await person(A, "owner"); DPO = await person(A, "admin_pusat"); ADM = await person(A, "admin_pusat"); FO = await person(A, "fo_cashier"); CS = await person(A, "central_cs");
  BOWN = await person(B, "owner");
  await h.admin.query(`insert into staff_duties (tenant_id, staff_id, duty, assigned_by) values ($1, $2, 'data_protection', $3)`, [A.id, DPO.staffId, OWN.staffId]);
}, 300_000);
afterAll(async () => {
  setKekRingForTests(oldRing as never);
  await owner?.end(); await app?.end(); await h?.close();
});

describe("the first page", () => {
  it("shows what waits with the time left, for the Owner and the data-protection officer; nobody else reads it; the other clinic sees nothing", async () => {
    expect(await as(OWN, privacyDeadlines)).toEqual([]);
    const r = await request(OWN, ago(95));
    await breach(OWN, ago(1));
    for (const p of [OWN, DPO]) {
      const got = await as(p, privacyDeadlines);
      expect(got.map((x) => [x.kind, x.n, x.late])).toEqual([["data_subject_request", 1, 1], ["breach", 1, 0]]);
      expect(got[0].id).toBe(r);
      expect(attentionItems(deadlineAttention(got))).toEqual([
        // the breach stands first (FIRST in owner/model.ts): its 72 hours are the hardest limit
        { key: "kebocoran", count: "1", label: "kebocoran data belum diberitahukan", detail: expect.stringMatching(/^sisa 7[01] jam$/), href: "/privasi?bagian=kebocoran" },
        { key: "data_pasien", count: "1", label: "permintaan data pasien belum dijawab", detail: "lewat 23 jam", href: `/privasi/permintaan/${r}` },
      ]);
    }
    for (const p of [ADM, FO, CS]) expect(await code(as(p, privacyDeadlines))).toBe("42501");
    expect(await as(BOWN, privacyDeadlines)).toEqual([]);
    // the pages themselves: the strip of the Owner, the home of Admin Pusat with and without the duty
    expect((await as(OWN, (db) => loadAttention(db, "owner", [A.branch], null))).slice(0, 3).map((a) => [a.key, "count" in a && a.count])).toEqual([["data_pasien", 1], ["data_calon", 0], ["kebocoran", 1]]);
    expect(attentionItems((await as(DPO, (db) => readAdminHome(db))).attention).map((a) => a.key)).toEqual(["kebocoran", "data_pasien"]);
    expect(attentionItems((await as(ADM, (db) => readAdminHome(db))).attention)).toEqual([]);
  });

  it("words: several, late, under an hour, and a reader that failed is said, never an empty queue", () => {
    const say = (x: { n: number; late: number; minutes: number }) => (deadlineAttention([{ kind: "breach", id: null, ...x }])[2] as { detail?: string }).detail;
    expect([say({ n: 3, late: 0, minutes: 130 }), say({ n: 3, late: 2, minutes: -90 }), say({ n: 1, late: 0, minutes: 59 }), say({ n: 1, late: 1, minutes: -5 })])
      .toEqual(["terdekat sisa 2 jam", "2 lewat batas", "sisa kurang dari 1 jam", "baru saja lewat batas"]);
    expect(attentionItems(deadlineAttention(null))).toMatchObject([{ key: "data_pasien", unavailable: expect.any(String) }]);
    expect(attentionItems(deadlineAttention([]))).toEqual([]);
  });
});

describe("the bell", () => {
  it("tells the Owner and the officer once at 24 hours and once when late, and leaves when answered; no name; nothing for the other clinic", async () => {
    await runPrivacyDeadlineScan(app);
    await runPrivacyDeadlineScan(app); // twice: told once
    const late = (await bell(A));
    expect(late).toEqual([{ type: "data_request_late", role: "owner", staff: null, gone: false }, { type: "data_request_late", role: null, staff: DPO.staffId, gone: false }]);

    const b = await breach(OWN, ago(50)); // 22 hours left
    await runPrivacyDeadlineScan(app);
    expect(await bell(A, b)).toEqual([{ type: "breach_near", role: "owner", staff: null, gone: false }, { type: "breach_near", role: null, staff: DPO.staffId, gone: false }]);
    await runPrivacyDeadlineScan(app, new Date(Date.now() + 23 * HOUR).toISOString());
    expect((await bell(A, b)).map((x) => [x.type, x.gone])).toEqual([["breach_late", false], ["breach_late", false], ["breach_near", true], ["breach_near", true]]);
    await as(OWN, (db) => assessBreach(db, key(), b));
    expect((await bell(A, b)).filter((x) => !x.gone)).toHaveLength(2); // looked into, not yet told: it still waits
    await as(OWN, (db) => concludeBreach(db, key(), b, false, "Laptop terkunci dan tidak ada data yang keluar"));
    expect((await bell(A, b)).filter((x) => !x.gone)).toEqual([]);

    expect(await bell(B)).toEqual([]);
    const all = JSON.stringify((await h.admin.query(`select n.*, t.label from notifications n join notification_types t on t.key = n.type where n.tenant_id = $1`, [A.id])).rows);
    expect(all).not.toMatch(/Siti|Rahasia|Laptop/);
  });

  it("a request that is closed leaves the first page and the bell", async () => {
    const [{ id }] = (await as(OWN, privacyDeadlines)).filter((x) => x.kind === "data_subject_request");
    await as(OWN, (db) => closeDsr(db, id!, { outcome: "withdrawn", basisCode: "withdrawn_by_requester", withdrawalSource: "in_person", withdrawalAttestation: "Pemohon membatalkan di meja depan" }));
    expect((await bell(A, id!)).every((x) => x.gone)).toBe(true);
    expect((await as(OWN, privacyDeadlines)).map((x) => x.kind)).not.toContain("data_subject_request");
  });

  it("a prospective patient's request: told, and both of its notices leave when it is decided", async () => {
    const { leadId } = await as(CS, (db) => createLead(db, key(), { source: "instagram", contactName: "Budi Sintetis", contactPhone: "+6281200000553" } as never));
    const id = await as(CS, (db) => requestContactClearing(db, key(), { kind: "question", leadId, askedAt: ago(60) }));
    await runPrivacyDeadlineScan(app);
    expect((await bell(A, id)).map((x) => x.type)).toEqual(["data_request_near", "data_request_near"]);
    expect((await as(DPO, privacyDeadlines)).find((x) => x.kind === "contact_clearing")).toMatchObject({ n: 1, late: 0, id });
    await as(DPO, (db) => decideContact(db, key(), id, { state: "answered", told: "whatsapp" }));
    expect((await h.admin.query(`select count(*)::int c from notifications where subject_id = $1 and settled_at is null`, [id])).rows[0].c).toBe(0);
    expect((await as(DPO, privacyDeadlines)).map((x) => x.kind)).not.toContain("contact_clearing");
  });

  it("the scan runs on the worker's unbound connection only", async () => {
    expect(await code(as(OWN, (db) => db.query(`select privacy_deadline_scan_tenant($1)`, [A.id])))).toBe("42501");
  });
});
