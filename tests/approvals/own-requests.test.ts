// Rank 13 (PR-44, PR-54; 0200): the person who asks learns the decision, for every approval type of the registry and for role requests
// (clinical requests: tests/clinical/requests.test.ts, session swaps: tests/packages/packages.test.ts), and reads their own requests in
// Permintaan Saya: own rows only, in any role, never another person's and never another clinic's. Synthetic data.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { cancelApproval, decideApproval, ownerSelfApprove, requestApproval } from "../../src/modules/approvals/approvals";
import { APPROVAL_TYPES } from "../../src/modules/approvals/inbox";
import { ownRequests } from "../../src/modules/approvals/own-requests";
import { list as notifications } from "../../src/modules/notifications/notifications";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { endMembership } from "../../src/modules/org/access/access";
import { answerOwnerGrant, assignRole as askRole, decideRoleRequest, withdrawOwnerGrant } from "../../src/modules/org/roles/roles";
import { createHarness, type Harness, testPool } from "../rls/harness";

vi.mock("server-only", () => ({}));

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch: string; name: string };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "central_cs", "marketing", "auditor"];

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [tenantId, c, `Cabang ${c}`])).rows[0].id as string;
  return { tenantId, b1: await br("B1"), b2: await br("B2") };
}
async function person(t: T, roles: Role[], branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`own${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const name = `Staf Pengaju ${n}`;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
  for (const role of roles) {
    const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
    if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  }
  return { acc, staffId, tenantId: t.tenantId, role: roles[0], branch, name };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>, role: Role = p.role) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: role, activeBranchId: WIDE.includes(role) ? undefined : p.branch }), fn);
const told = (p: P, role?: Role) => as(p, async (db) => (await notifications(db, { limit: 200 })).filter((x) => x.type.startsWith("request_")), role);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));

let A: T; let B: T; let OWN: P;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, ["owner"]);
});
afterAll(async () => { await owner?.end(); await app?.end(); await h?.close(); });

describe("the proposer is told, for every approval type of the registry", () => {
  it("approval and refusal each raise one personal notice about the request; nobody else gets it", async () => {
    const types = (await h.admin.query(`select key, requester_roles, approver_roles from approval_types order by key`)).rows as { key: string; requester_roles: Role[]; approver_roles: Role[] }[];
    expect(types.map((t) => t.key).sort()).toEqual(Object.keys(APPROVAL_TYPES).sort());
    const deciders = new Map<Role, P>();
    for (const t of types) {
      const role = t.requester_roles.find((r) => r !== "owner") ?? t.requester_roles[0];
      const p = await person(A, [role]);
      const by = t.approver_roles[0];
      if (!deciders.has(by)) deciders.set(by, by === "owner" ? OWN : await person(A, [by]));
      for (const approve of [true, false]) {
        // HYG-AUDIT-59 (0170): a late record correction is never approved, so its proposer can only be refused.
        if (t.key === "record_late_correction" && approve) continue;
        const id = await as(p, (db) => requestApproval(db, { type: t.key, subjectKind: "contoh", subjectId: crypto.randomUUID(), reason: "Alasan pengaju", amountRupiah: 250_000 }));
        expect(await told(p), `${t.key} still waiting`).toHaveLength(approve || t.key === "record_late_correction" ? 0 : 1);
        await as(deciders.get(by)!, (db) => decideApproval(db, id, approve, approve ? undefined : "Bukti belum ada"));
        const mine = (await told(p)).filter((x) => x.subjectId === id);
        expect(mine.map((x) => [x.type, x.label, x.subjectKind]), `${t.key} ${approve}`).toEqual([[approve ? "request_approved" : "request_declined", approve ? "Permintaan Anda disetujui" : "Permintaan Anda ditolak", "approval"]]);
        // the notice of who decides (0675) is another matter: tests/approvals/waiting-at-desk.test.ts
        const all = (await h.admin.query(`select recipient_role, recipient_staff_id, raised_by from notifications where subject_id = $1 and type <> 'approval_waiting_now'`, [id])).rows;
        expect(all).toEqual([{ recipient_role: null, recipient_staff_id: p.staffId, raised_by: deciders.get(by)!.staffId }]);
        const [row] = (await as(p, (db) => ownRequests(db, { ids: [id] }))).rows;
        expect(row).toMatchObject({ source: "approval", kind: t.key, state: approve ? "approved" : "declined", requestedAs: role, reason: "Alasan pengaju", amount: 250_000,
          deciderName: deciders.get(by)!.name, decidedAs: by, decisionReason: approve ? null : "Bukti belum ada" });
      }
    }
  });
  it("a cancelled request and an Owner's own recorded decision tell nobody", async () => {
    const fo = await person(A, ["fo_cashier"]);
    const id = await as(fo, (db) => requestApproval(db, { type: "refund_exception", subjectKind: "refund", subjectId: crypto.randomUUID() }));
    await as(fo, (db) => cancelApproval(db, id));
    const self = await as(OWN, (db) => ownerSelfApprove(db, { type: "write_off", subjectKind: "receivable", subjectId: crypto.randomUUID(), reason: "Pasien pindah kota, piutang kecil" }));
    // the withdrawn request may have told who decides (0675); the Owner's own decision was never a request and tells nobody anything
    expect((await h.admin.query(`select count(*)::int as n from notifications where subject_id = $1 and type <> 'approval_waiting_now'`, [id])).rows[0].n).toBe(0);
    expect((await h.admin.query(`select count(*)::int as n from notifications where subject_id = $1`, [self])).rows[0].n).toBe(0);
    expect((await as(fo, (db) => ownRequests(db))).rows.map((r) => [r.id, r.state])).toEqual([[id, "cancelled"]]);
    expect((await as(OWN, (db) => ownRequests(db))).rows).toEqual([]); // never a request
  });
  it("the notice follows the person into another role, and rolls back with a decision that fails", async () => {
    const p = await person(A, ["pharmacist", "marketing"]);
    const id = await as(p, (db) => requestApproval(db, { type: "disposal", subjectKind: "batch", subjectId: crypto.randomUUID() }));
    await expect(as(OWN, async (db) => { await decideApproval(db, id, true); throw new Error("later step failed"); })).rejects.toThrow("later step failed");
    expect(await told(p)).toEqual([]);
    await as(OWN, (db) => decideApproval(db, id, true));
    expect(await told(p, "marketing")).toHaveLength(1);
    expect((await as(p, (db) => ownRequests(db), "marketing")).rows.map((r) => r.id)).toEqual([id]);
  });
});

describe("role requests", () => {
  const ask = async (p: P, staffId: string, role: Role) => ((await as(p, (db) => askRole(db, staffId, role))) as { requestId: string }).requestId;
  it("the Admin Pusat learns the Owner's answer; an Owner grant is told only when its recipient answered", async () => {
    const ap = await person(A, ["admin_pusat"]);
    const s = await person(A, ["fo_cashier"]);
    const yes = await ask(ap, s.staffId, "finance");
    await as(OWN, (db) => decideRoleRequest(db, yes, true));
    const no = await ask(ap, s.staffId, "auditor");
    await as(OWN, (db) => decideRoleRequest(db, no, false));
    expect((await told(ap)).map((x) => [x.type, x.subjectKind, x.subjectId]).sort()).toEqual([["request_approved", "role_request", yes], ["request_declined", "role_request", no]].sort());
    const rows = (await as(ap, (db) => ownRequests(db))).rows;
    expect(rows.find((r) => r.id === yes)).toMatchObject({ state: "approved", decidedAs: "owner", deciderName: OWN.name, about: { role: "finance", person: s.name } });
    const grant = await ask(ap, s.staffId, "owner");
    await as(OWN, (db) => decideRoleRequest(db, grant, true));
    expect((await as(ap, (db) => ownRequests(db, { state: "pending" }))).rows).toMatchObject([{ id: grant, state: "confirming", decidedAt: null, deciderName: null }]);
    expect(await told(ap)).toHaveLength(2);
    await as(s, (db) => answerOwnerGrant(db, grant, false));
    expect((await told(ap)).filter((x) => x.subjectId === grant).map((x) => x.type)).toEqual(["request_declined"]);
    // The row cannot say whether an Owner or the recipient refused, nor when: no name and no time (decided_at is the time of the grant).
    expect((await as(ap, (db) => ownRequests(db, { ids: [grant] }))).rows).toMatchObject([{ state: "declined", decidedAs: null, deciderName: null, decidedAt: null }]);
    const bap = await person(B, ["admin_pusat"]);
    for (const x of [OWN, s, bap]) expect((await as(x, (db) => ownRequests(db, { ids: [yes, no, grant] }))).rows, x.name).toEqual([]); // the decider, the subject, another clinic
  });
  it("an Owner who offers the Owner role is told the recipient's answer, and nothing when they withdraw it themselves", async () => {
    const s = await person(A, ["fo_cashier"]);
    const s2 = await person(A, ["fo_cashier"]);
    const offer = await ask(OWN, s.staffId, "owner");
    expect((await as(OWN, (db) => ownRequests(db, { state: "pending" }))).rows.map((r) => [r.id, r.state])).toEqual([[offer, "confirming"]]);
    await as(s, (db) => answerOwnerGrant(db, offer, true));
    expect((await told(OWN)).filter((x) => x.subjectId === offer).map((x) => x.type)).toEqual(["request_approved"]);
    expect((await as(OWN, (db) => ownRequests(db, { ids: [offer] }))).rows).toMatchObject([{ state: "approved", deciderName: null, decidedAt: expect.any(Date) }]); // the recipient answered (at confirmed_at), no decider to name
    const back = await ask(OWN, s2.staffId, "owner");
    await as(OWN, (db) => withdrawOwnerGrant(db, back));
    expect((await told(OWN)).filter((x) => x.subjectId === back)).toEqual([]);
  });
});

describe("Permintaan Saya: own rows only", () => {
  it("filters, order, limit; a colleague, the decider and another clinic read nothing of it", async () => {
    const p = await person(B, ["pharmacist"]);
    const other = await person(B, ["pharmacist"]);
    const ownB = await person(B, ["owner"]);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push(await as(p, (db) => requestApproval(db, { type: "stock_adjustment", subjectKind: "stock_count", subjectId: crypto.randomUUID(), reason: `Selisih ${i}` })));
    await as(ownB, (db) => decideApproval(db, ids[0], false, "Hitung ulang"));
    const all = await as(p, (db) => ownRequests(db));
    expect(all.rows.map((r) => r.id)).toEqual([ids[0], ids[2], ids[1]]); // the last thing that happened first
    expect(all.rows[0]).toMatchObject({ branchId: B.b1, branchName: "Cabang B1" });
    expect((await as(p, (db) => ownRequests(db, { state: "pending" }))).rows.map((r) => r.id)).toEqual([ids[2], ids[1]]);
    expect((await as(p, (db) => ownRequests(db, { state: "decided" }))).rows.map((r) => r.id)).toEqual([ids[0]]);
    expect(await as(p, (db) => ownRequests(db, { limit: 1 }))).toMatchObject({ more: true, rows: [{ id: ids[0] }] });
    for (const x of [other, ownB, OWN, await person(A, ["pharmacist"])]) {
      expect((await as(x, (db) => ownRequests(db, { ids }))).rows, x.name).toEqual([]);
      expect((await told(x)).filter((y) => ids.includes(y.subjectId)), x.name).toEqual([]);
    }
  });
  it("refuses a context without an active membership in the bound role, and direct calls outside the app role", async () => {
    const p = await person(A, ["nurse"]);
    const ctx = await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: "nurse", activeBranchId: p.branch });
    expect(await code(withTenantContext(app, { ...ctx, roles: ["owner"] }, (db) => ownRequests(db)))).toBe("ERR_FORBIDDEN");
    await as(OWN, (db) => endMembership(db, p.staffId));
    expect(await code(withTenantContext(app, ctx, (db) => ownRequests(db)))).toBe("ERR_FORBIDDEN"); // a session older than the end of the membership
    expect((await h.admin.query(`select has_function_privilege('public', 'own_requests(text, uuid[], integer)', 'execute') as p,
      has_function_privilege('clinic_app', 'own_requests(text, uuid[], integer)', 'execute') as a, has_function_privilege('clinic_app', 'request_tell_proposer()', 'execute') as t`)).rows[0]).toEqual({ p: false, a: true, t: false });
  });
});

describe("copy: a title, a detail and an outcome for every kind", () => {
  it("names no internal code and says who decides", async () => {
    const m = await import("../../src/app/(app)/saya/permintaan/labels");
    const base = { id: "x", source: "approval", kind: "refund_exception", state: "pending", requestedAt: new Date("2026-12-20T03:00:00Z"), requestedAs: "fo_cashier", branchId: "b1", branchName: "Cabang", decidedAt: null,
      decidedAs: null, deciderName: null, reason: null, decisionReason: null, amount: 1_250_000, about: null } as Parameters<typeof m.titleOf>[0];
    for (const kind of Object.keys(APPROVAL_TYPES)) {
      expect(m.titleOf({ ...base, kind })).not.toMatch(/_/);
      expect(m.waitsFor({ ...base, kind })).toMatch(/^Menunggu keputusan [A-Z]/);
    }
    expect(m.titleOf({ ...base, kind: "jenis_baru" })).toBe("Permintaan persetujuan");
    expect(m.aboutOf({ ...base, kind: "setting_change_owner", about: { setting: "SET-11" } })).not.toMatch(/SET-|_/);
    expect(m.aboutOf({ ...base, source: "role_request", kind: "grant", about: { role: "finance", person: "Sari" } })).toMatch(/ untuk Sari$/);
    expect(m.outcomeOf({ ...base, state: "declined", deciderName: "Ratna", decidedAs: "owner", decidedAt: new Date("2026-12-21T03:00:00Z") })).toBe("Ditolak oleh Ratna sebagai Owner · 21 Des 2026, 10.00 WIB");
    expect(m.outcomeOf({ ...base, source: "role_request", state: "declined" })).toBe("Ditolak");
    const clinical = { ...base, source: "clinical_request" as const, kind: "addition", state: "declined" as const, amount: null };
    expect(m.openTarget(clinical, { role: "nurse", branchId: "b1" })?.href).toBe("/permintaan/x");
    expect(m.openTarget(clinical, { role: "nurse", branchId: "b2" })).toBeNull(); // the page reads the active branch only
    expect(m.openTarget(clinical, { role: "marketing", branchId: null })).toBeNull();
    // Why it was refused: Permintaan Klinis shows it to the clinical roles at that branch, never to a BC (0076), so a BC is sent to the doctor.
    const doctor = /^Alasannya bisa memuat isi klinis, .* Tanyakan ke dokter yang memutuskan\.$/;
    expect(m.reasonNote(clinical, { role: "nurse", branchId: "b1" })).toBe("Alasannya ada di Permintaan Klinis.");
    expect(m.reasonNote(clinical, { role: "nurse", branchId: "b2" })).toBe("Alasannya dapat dibaca di Permintaan Klinis dengan peran dan cabang saat Anda mengajukan.");
    for (const branchId of ["b1", "b2"]) expect(m.reasonNote({ ...clinical, requestedAs: "bc" }, { role: "bc", branchId })).toMatch(doctor);
    expect(m.reasonNote({ ...clinical, requestedAs: "bc" }, { role: "marketing", branchId: null })).toMatch(doctor);
    expect(m.reasonNote({ ...clinical, state: "approved" }, { role: "bc", branchId: "b1" })).toBeNull();
    // A bill opens where Kasir reads it: the active branch, or any branch for a role without one.
    const bill = { ...base, about: { invoice_id: "i1", invoice: "INV-1" } };
    expect([m.aboutOf(bill), m.openTarget(bill, { role: "fo_cashier", branchId: "b1" })?.href, m.openTarget(bill, { role: "finance", branchId: null })?.href]).toEqual(["Tagihan INV-1", "/kasir/i1", "/kasir/i1"]);
    expect([m.openTarget(bill, { role: "fo_cashier", branchId: "b2" }), m.openTarget(bill, { role: "nurse", branchId: "b1" })]).toEqual([null, null]);
    expect(m.openTarget({ ...base, kind: "write_off", about: { receivable_id: "r1", invoice: "INV-1" } }, { role: "fo_cashier", branchId: "b1" })?.href).toBe("/piutang/r1");
    for (const [source, kind] of [["clinical_request", "addition"], ["clinical_request", "plan_change"], ["clinical_request", "substitution"], ["role_request", "grant"], ["package_substitution", "package_substitution"]] as const) {
      const r = { ...base, source, kind, amount: null };
      for (const t of [m.titleOf(r), m.waitsFor(r), m.reasonNote({ ...r, state: "declined" }, { role: "bc", branchId: "b1" }) ?? ""]) expect(t).not.toMatch(/_|\u2014|keranjang|checkout|pesanan|pembeli|pengiriman/i);
      expect(m.waitsFor(r)).toMatch(/^Menunggu keputusan [A-Z]/);
    }
    const swap = { ...base, source: "package_substitution" as const, amount: -50_000, about: { patient_id: "p1", from: "Facial", to: "Peeling" } };
    expect([m.aboutOf(swap), m.amountOf(swap), m.openTarget(swap, { role: "bc", branchId: "b1" })]).toEqual(["Facial menjadi Peeling", "Rp50.000 masuk saldo pasien", null]);
    expect(m.openTarget(swap, { role: "fo_cashier", branchId: "b1" })?.href).toBe("/kasir/paket-saldo/p1");
  });
});
