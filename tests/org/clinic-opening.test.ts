// N07 — a new clinic can open (migration 0213), on PostgreSQL with synthetic clinics.
//   1. The only Owner checks the permit of the facility head when nobody else can: file, note, mark, audit reason; every other case refused.
//   2. The responsible person of a branch holds the facility head role there; a cashier is refused by the command.
//   3. The four dated papers per branch: record, read by role and branch, download audited, reminders 60, 30 and 7 days before, no lock.
//   4. The Owner's go-live points are the vendor's.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { listPapers, openChanges, paperFile, recordPaper, runPaperReminders, runPracticeScan, type PaperInput } from "../../src/modules/compliance/papers";
import { list as notifications } from "../../src/modules/notifications/notifications";
import { updateProfile } from "../../src/modules/org/branches/branches";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { credentialProofFile, credentialProofs, verifyCredentialAlone } from "../../src/modules/org/licences/alone";
import { credentialValid, decidable, decideCredential, endCredential, listCredentials, recordCredential, runCredentialAlerts, type CredentialInput } from "../../src/modules/org/licences/licences";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

async function tenant(state = "live"): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Buka Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("K1"), b2: await br("K2") };
}
async function give(p: Omit<P, "role">, role: Role, ...branches: string[]): Promise<P> {
  const rid = await assignRole(h.admin, { tenantId: p.tenantId, staffId: p.staffId, role });
  for (const b of WIDE.includes(role) ? [] : branches) await assignBranch(h.admin, { tenantId: p.tenantId, staffRoleId: rid, branchId: b });
  return { ...p, role, branch: WIDE.includes(role) ? undefined : branches[0] };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`buka${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Buka ${n}` });
  return give({ acc, staffId, tenantId: t.tenantId }, role, ...(branches.length ? branches : [t.b1]));
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? [e.code, (e as { reason?: string }).reason].filter(Boolean).join(":") : `raw:${e.code ?? e.message}`));
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
const plus = (d: string, days: number) => new Date(Date.parse(`${d}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const pdf = (s = String(++n)) => Buffer.from(`%PDF-1.7\nsintetis ${s}\n%%EOF\n`);
const str = (): CredentialInput => ({ kind: "str", number: `STR-${++n}`, issuer: "Konsil Kesehatan Indonesia", profession: "dokter", validFrom: "2024-01-01" });
const sip = (branchId: string, expiresOn = plus(today(), 300)): CredentialInput => ({ kind: "sip", number: `SIP-${++n}`, issuer: "Dinas Kesehatan Kota", profession: "dokter", branchId, validFrom: "2024-01-01", expiresOn });
const proof = (note = "Dicocokkan dengan kartu asli") => ({ fileName: "sip-asli.pdf", content: pdf(), note });
const audits = async (tenantId: string, reason: string) => (await h.admin.query(`select action, object_kind, object_id, reason from audit_events where tenant_id = $1 and reason_code = $2 order by seq`, [tenantId, reason])).rows;

let B: T; let BOWN: P;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  B = await tenant();
  BOWN = await person(B, "owner");
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

// One Owner and one doctor who is also the facility head: the smallest clinic.
async function small(state = "onboarding") {
  const t = await tenant(state);
  const own = await person(t, "owner");
  const doc = await person(t, "doctor", t.b1);
  const pj = await give(doc, "facility_head", t.b1);
  return { t, own, doc, pj };
}
const record = (p: P, staffId: string, i: CredentialInput) => as(p, (db) => recordCredential(db, key(), staffId, i)).then((r) => r.credentialId);
const alone = (p: P, id: string, k = key(), i = proof()) => as(p, (db) => verifyCredentialAlone(db, k, id, i));

describe("the only Owner checks the permit of the facility head", () => {
  it("one Owner and one doctor open the clinic: both permits checked with file, note, mark and audit reason, and the doctor may treat", async () => {
    const { t, own, doc } = await small();
    const ids = [await record(own, doc.staffId, str()), await record(own, doc.staffId, sip(t.b1))];
    for (const id of ids) {
      expect((await as(own, (db) => decidable(db, [id]))).get(id)).toEqual({ ok: false, why: "alone" });
      expect(await code(as(own, (db) => decideCredential(db, key(), id, true)))).toMatch(/^ERR_APPROVER_IS_REQUESTER/); // the normal way stays closed
      expect(await code(alone(own, id))).toBe("ok");
    }
    expect(await as(own, (db) => credentialValid(db, doc.staffId, t.b1))).toBe(true);
    const rows = await as(own, (db) => listCredentials(db, [doc.staffId]));
    expect(rows.map((r) => [r.state, r.selfChecked, r.decidedBy])).toEqual([["verified", true, own.staffId], ["verified", true, own.staffId]]);
    expect((await audits(t.tenantId, "credential_verified_alone")).map((r) => [r.action, r.object_kind, r.reason])).toEqual([["approval", "staff_credential", null], ["approval", "staff_credential", null]]);
    expect(await audits(t.tenantId, "credential_verified")).toEqual([]);
    const ev = (await h.admin.query(`select payload from domain_events where aggregate_id = $1 order by occurred_at`, [ids[1]])).rows.map((r) => r.payload);
    expect(ev.map((e) => e.change)).toEqual(["credential_recorded", "credential_verified_alone"]);
    expect(JSON.stringify(ev)).not.toMatch(/Dicocokkan|sip-asli/);
    // A verified permit is ended as any other, and the mark stays.
    await as(own, (db) => endCredential(db, key(), ids[1], "revoked", "Salah nomor izin"));
    expect((await as(own, (db) => listCredentials(db, [doc.staffId]))).find((r) => r.id === ids[1])).toMatchObject({ state: "revoked", selfChecked: true });
  });

  it("the Owner who is the facility head himself may do it too", async () => {
    const t = await tenant();
    const own = await person(t, "owner");
    await give(own, "facility_head", t.b1);
    const id = await record(own, own.staffId, sip(t.b1));
    expect(await code(alone(own, id))).toBe("ok");
  });

  it("a second Owner who wrote the permit down does not make the first one the only one (r-access)", async () => {
    const { t, own } = await small();
    const other = await person(t, "owner");
    await give(own, "facility_head", t.b2);
    await give(own, "doctor", t.b2);
    const id = await record(other, own.staffId, sip(t.b2));
    expect(await code(alone(own, id))).toBe("ERR_FORBIDDEN:other_verifier");
  });
  it("an Owner does not check the own permit while another Owner can, also the one who invited them (r-access)", async () => {
    const { t, own } = await small();
    await give(own, "facility_head", t.b2);
    await give(own, "doctor", t.b2);
    const id = await record(own, own.staffId, sip(t.b2));
    const other = await person(t, "owner");
    await h.admin.query(`insert into staff_invitations (tenant_id, email, display_name, roles, branch_ids, token_hash, invited_by, expires_at, state, accepted_staff_id, closed_at)
      values ($1, 'undangan@klinik-sintetis.test', 'Undangan', '{doctor}', array[$4::uuid], repeat('a', 64), $2, now() + interval '1 day', 'accepted', $3, now())`, [t.tenantId, other.staffId, own.staffId, t.b2]); // joined as a doctor, Owner later
    expect(await code(alone(own, id))).toBe("ERR_FORBIDDEN:other_verifier");
    expect(await code(alone(other, id))).toBe("ok");
  });
  it("a double click checks once; the same key with another file is refused", async () => {
    const { t, own, doc } = await small();
    const id = await record(own, doc.staffId, sip(t.b1));
    const k = key();
    const i = proof();
    const both = await Promise.all([alone(own, id, k, i), alone(own, id, k, i)]);
    expect(both.map((r) => r.replayed).sort()).toEqual([false, true]);
    expect(both[0].proofId).toBe(both[1].proofId);
    expect(await code(alone(own, id, k, proof()))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    expect(await code(alone(own, id))).toBe("ERR_VERSION_CONFLICT:not_pending");
    expect((await h.admin.query(`select count(*)::int as n from credential_proofs where credential_id = $1`, [id])).rows[0].n).toBe(1);
  });

  it("refused while another facility head or another Owner can check it, for a doctor who is not the facility head, and when not needed", async () => {
    const { t, own, doc } = await small();
    const id = await record(own, doc.staffId, sip(t.b1));
    const other = await person(t, "owner");
    expect(await code(alone(own, id))).toBe("ERR_FORBIDDEN:other_verifier");
    expect((await as(own, (db) => decidable(db, [id]))).get(id)!.why).toBe("recorder");
    expect(await code(alone(other, id))).toBe("ERR_FORBIDDEN:not_needed"); // the normal Verifikasi is open to the second Owner
    await h.admin.query(`update memberships set effective_to = now() where id = (select membership_id from staff where id = $1)`, [other.staffId]);
    const second = await person(t, "facility_head", t.b1);
    expect(await code(alone(own, id))).toBe("ERR_FORBIDDEN:other_verifier");
    expect((await as(own, (db) => decidable(db, [id]))).get(id)!.why).toBe("facility_head");
    await h.admin.query(`update memberships set effective_to = now() where id = (select membership_id from staff where id = $1)`, [second.staffId]);
    expect(await code(alone(own, id))).toBe("ok");
    const plain = await person(t, "doctor", t.b1);
    expect(await code(alone(own, await record(own, plain.staffId, sip(t.b1))))).toBe("ERR_FORBIDDEN:not_facility_head");
    // Facility head of K1 only: their permit at K2 is an ordinary permit.
    const wide = await small();
    const rid = (await h.admin.query(`select id from staff_roles where staff_id = $1 and role = 'doctor'`, [wide.doc.staffId])).rows[0].id as string;
    await assignBranch(h.admin, { tenantId: wide.t.tenantId, staffRoleId: rid, branchId: wide.t.b2 });
    expect(await code(alone(wide.own, await record(wide.own, wide.doc.staffId, sip(wide.t.b2))))).toBe("ERR_FORBIDDEN:not_facility_head");
  });

  it("refused for every other role, another clinic, a missing note, a wrong file and an expired permit", async () => {
    const { t, own, doc, pj } = await small();
    const ap = await person(t, "admin_pusat");
    const id = await record(own, doc.staffId, sip(t.b1));
    for (const p of [ap, pj, doc, await person(t, "manager", t.b1), await person(t, "finance"), await person(t, "auditor"), await person(t, "fo_cashier", t.b1)]) {
      expect(await code(alone(p, id)), p.role).toMatch(/^ERR_FORBIDDEN/);
    }
    expect(await code(alone(BOWN, id))).toMatch(/^ERR_NOT_FOUND/);
    expect(await code(alone(own, id, key(), { ...proof(), note: "ok" }))).toBe("ERR_INVALID_INPUT:note");
    expect(await code(alone(own, id, key(), { ...proof(), content: Buffer.from("bukan pdf") }))).toMatch(/^ERR_INVALID_FILE/);
    expect(await code(alone(own, id, key(), { ...proof(), content: Buffer.concat([pdf(), Buffer.alloc(5 * 1024 * 1024)]) }))).toMatch(/^ERR_INVALID_FILE/);
    const old = await record(own, doc.staffId, { ...sip(t.b1, plus(today(), -1)), replaces: id });
    expect(await code(alone(own, old))).toMatch(/^ERR_CREDENTIAL_INVALID/);
    expect(await as(own, (db) => credentialValid(db, doc.staffId, t.b1))).toBe(false);
    const s = await small("suspended");
    await h.admin.query(`update tenants_registry set lifecycle_state = 'live' where id = $1`, [s.t.tenantId]);
    const held = await record(s.own, s.doc.staffId, sip(s.t.b1));
    await h.admin.query(`update tenants_registry set lifecycle_state = 'suspended' where id = $1`, [s.t.tenantId]);
    expect(await code(alone(s.own, held))).toMatch(/^ERR_TENANT_SUSPENDED/);
  });

  it("the proof is read by whoever reads the credential, each download audited; other branches, roles and clinics get nothing", async () => {
    const { t, own, doc } = await small();
    const id = await record(own, doc.staffId, sip(t.b1));
    const i = proof();
    await alone(own, id, key(), i);
    const ap = await person(t, "admin_pusat");
    const list = (p: P) => as(p, (db) => credentialProofs(db, [id]));
    expect(await list(ap)).toMatchObject([{ credentialId: id, fileName: "sip-asli.pdf", note: i.note }]);
    const f = await as(ap, (db) => credentialProofFile(db, id));
    expect([f.mediaType, f.content.equals(i.content)]).toEqual(["application/pdf", true]);
    expect((await audits(t.tenantId, "credential_proof_downloaded")).map((r) => [r.action, r.object_kind])).toEqual([["export", "credential_proof"]]);
    for (const p of [await person(t, "manager", t.b2), await person(t, "facility_head", t.b2), await person(t, "finance"), await person(t, "fo_cashier", t.b1), BOWN]) {
      expect(await list(p), p.role).toEqual([]);
      expect(await code(as(p, (db) => credentialProofFile(db, id))), p.role).toMatch(/^ERR_NOT_FOUND/);
    }
    await expect(as(own, (db) => db.query(`select 1 from credential_proofs`))).rejects.toMatchObject({ code: "42501" });
  });

  it("the mark needs the proof and the proof never changes", async () => {
    const { t, own, doc } = await small();
    const id = await record(own, doc.staffId, sip(t.b1));
    const set = (sql: string) => h.admin.query(`update staff_credentials set ${sql} where id = $1`, [id]);
    await expect(set(`state = 'verified', self_checked = true, decided_by = '${own.staffId}', decided_at = now()`)).rejects.toThrow(/self-check mark/);
    await expect(set(`state = 'verified', decided_by = '${own.staffId}', decided_at = now()`)).rejects.toThrow(/verifier_check/);
    await alone(own, id);
    await expect(set(`state = 'revoked', self_checked = false, ended_by = '${own.staffId}', ended_at = now(), end_reason = 'uji coba'`)).rejects.toThrow(/self-check mark/);
    await expect(h.admin.query(`update credential_proofs set note = 'catatan lain sekali' where credential_id = $1`, [id])).rejects.toThrow(/never changed/);
    await expect(h.admin.query(`delete from credential_proofs where credential_id = $1`, [id])).rejects.toThrow(/never changed/);
    await expect(h.admin.query(`truncate credential_proofs`)).rejects.toThrow();
  });
});

describe("the responsible person of a branch", () => {
  it("a cashier, an Owner and the facility head of another branch are refused; the facility head of the branch is accepted", async () => {
    const { t, own, pj } = await small("live");
    const set = (staffId: string, more: Record<string, string> = {}) => code(as(own, (db) => updateProfile(db, t.b1, { responsible_staff_id: staffId, ...more })));
    expect(await set((await person(t, "fo_cashier", t.b1)).staffId)).toBe("ERR_INVALID_INPUT:responsible_staff");
    expect(await set(own.staffId)).toBe("ERR_INVALID_INPUT:responsible_staff");
    expect(await set((await person(t, "facility_head", t.b2)).staffId)).toBe("ERR_INVALID_INPUT:responsible_staff");
    expect(await set(pj.staffId)).toBe("ok");
  });
  it("a wrong person recorded before the rule stays while the other licence data is saved, and cannot be chosen again", async () => {
    const { t, own, pj } = await small("live");
    const cashier = await person(t, "fo_cashier", t.b1);
    await h.admin.query(`update branches set responsible_staff_id = $2 where id = $1`, [t.b1, cashier.staffId]);
    const set = (staffId: string) => code(as(own, (db) => updateProfile(db, t.b1, { responsible_staff_id: staffId, licence_number: "503/1" })));
    expect(await set(cashier.staffId)).toBe("ok");
    expect(await set(pj.staffId)).toBe("ok");
    expect(await set(cashier.staffId)).toBe("ERR_INVALID_INPUT:responsible_staff");
  });
});

describe("dated papers per branch", () => {
  const paper = (o: Partial<PaperInput> = {}): PaperInput => ({ kind: "akreditasi", number: "AKR-1", issuer: "Lembaga Sintetis", documentDate: "2026-01-02", validUntil: plus(today(), 60), fileName: "akreditasi.pdf", content: pdf(), ...o });
  const rec = (p: P, branch: string, o: Partial<PaperInput> = {}, k = key()) => as(p, (db) => recordPaper(db, k, branch, paper(o))).then((r) => r.paperId);

  it("Owner and Admin Pusat record; the newest is current; the older stays; a double click records once", async () => {
    const t = await tenant();
    const own = await person(t, "owner");
    const ap = await person(t, "admin_pusat");
    const k = key();
    const one = paper();
    const both = await Promise.all([1, 2].map(() => as(own, (db) => recordPaper(db, k, t.b1, one))));
    expect([both[0].paperId === both[1].paperId, both.map((r) => r.replayed).sort()]).toEqual([true, [false, true]]);
    const next = await rec(ap, t.b1, { validUntil: plus(today(), 900) });
    const rows = await as(own, listPapers);
    expect(rows.map((r) => [r.id, r.current, r.daysLeft])).toEqual([[next, true, 900], [both[0].paperId, false, 60]]);
    expect((await audits(t.tenantId, "branch_paper_recorded")).map((r) => [r.action, r.object_kind, r.reason])).toEqual([["settings_change", "branch_paper", null], ["settings_change", "branch_paper", null]]);
  });

  it("two people at once keep both, the last one is current; the same key with another date is refused; a suspended clinic waits", async () => {
    const t = await tenant();
    const own = await person(t, "owner");
    const ap = await person(t, "admin_pusat");
    const ids = await Promise.all([rec(own, t.b1), rec(ap, t.b1)]);
    const rows = await as(own, listPapers);
    expect(rows.map((r) => r.id).sort()).toEqual([...ids].sort());
    expect(rows.map((r) => r.current)).toEqual([true, false]);
    const k = key();
    await rec(own, t.b2, {}, k);
    expect(await code(rec(own, t.b2, { validUntil: plus(today(), 61) }, k))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    expect(await code(rec(ap, t.b2, {}, k))).toBe("ERR_IDEMPOTENCY_CONFLICT"); // somebody else's key
    await h.admin.query(`update tenants_registry set lifecycle_state = 'suspended' where id = $1`, [t.tenantId]);
    expect(await code(rec(own, t.b1))).toMatch(/^ERR_TENANT_SUSPENDED/);
    expect(await as(own, listPapers)).toHaveLength(3);
  });

  it("the reminder reaches the Owner, Admin Pusat and the facility head of that branch only", async () => {
    const t = await tenant();
    const own = await person(t, "owner");
    const id = await rec(own, t.b1, { validUntil: plus(today(), 5) });
    await runPaperReminders(app);
    const sees = async (p: P) => ((await as(p, (db) => notifications(db))) as unknown as { type: string; subjectId: string }[]).filter((x) => x.subjectId === id).length;
    for (const p of [own, await person(t, "admin_pusat"), await person(t, "facility_head", t.b1)]) expect(await sees(p), p.role).toBe(1);
    for (const p of [await person(t, "facility_head", t.b2), await person(t, "manager", t.b1), await person(t, "auditor"), BOWN]) expect(await sees(p), p.role).toBe(0);
  });

  it("refused: other roles, another clinic's branch, dates that cannot be, a contract without an end date, a file that is no document", async () => {
    const t = await tenant();
    const own = await person(t, "owner");
    for (const r of ["facility_head", "manager", "doctor", "fo_cashier"] as Role[]) expect(await code(rec(await person(t, r, t.b1), t.b1)), r).toMatch(/^ERR_FORBIDDEN/);
    for (const r of ["finance", "auditor", "marketing"] as Role[]) expect(await code(rec(await person(t, r), t.b1)), r).toMatch(/^ERR_FORBIDDEN/);
    expect(await code(rec(own, B.b1))).toMatch(/^ERR_NOT_FOUND/);
    expect(await code(rec(own, t.b1, { documentDate: plus(today(), 1) }))).toBe("ERR_INVALID_INPUT:dates");
    expect(await code(rec(own, t.b1, { validUntil: "2025-12-31" }))).toBe("ERR_INVALID_INPUT:dates");
    expect(await code(rec(own, t.b1, { documentDate: "2026-02-31" }))).toBe("ERR_INVALID_INPUT:paper");
    expect(await code(rec(own, t.b1, { kind: "kontrak_limbah", validUntil: null }))).toBe("ERR_INVALID_INPUT:valid_until");
    expect(await code(rec(own, t.b1, { content: Buffer.from("halo") }))).toMatch(/^ERR_INVALID_FILE/);
    expect(await code(rec(own, t.b1, { kind: "laporan_penanggung_jawab", validUntil: null, number: null }))).toBe("ok");
  });

  it("read: Owner, Admin Pusat and Auditor the clinic, the facility head their branch; nobody else; each download audited", async () => {
    const t = await tenant();
    const own = await person(t, "owner");
    const p1 = await rec(own, t.b1);
    const p2 = await rec(own, t.b2);
    const sees = async (p: P) => (await as(p, listPapers)).map((r) => r.id).sort();
    for (const r of ["owner", "admin_pusat", "auditor"] as Role[]) expect(await sees(await person(t, r)), r).toEqual([p1, p2].sort());
    const fh = await person(t, "facility_head", t.b1);
    expect(await sees(fh)).toEqual([p1]);
    expect((await as(fh, (db) => paperFile(db, p1))).mediaType).toBe("application/pdf");
    expect(await code(as(fh, (db) => paperFile(db, p2)))).toMatch(/^ERR_NOT_FOUND/);
    for (const p of [await person(t, "manager", t.b1), await person(t, "finance"), await person(t, "fo_cashier", t.b1), BOWN]) {
      expect(await sees(p), p.role).toEqual([]);
      expect(await code(as(p, (db) => paperFile(db, p1))), p.role).toMatch(/^ERR_NOT_FOUND/);
    }
    expect((await audits(t.tenantId, "branch_paper_downloaded")).map((r) => r.object_id)).toEqual([p1]);
    for (const role of ["clinic_app", "clinic_vendor", "clinic_operator"]) {
      for (const table of ["branch_papers", "branch_paper_alerts", "credential_proofs"]) {
        expect((await h.admin.query(`select has_table_privilege($1, $2, 'select') or has_any_column_privilege($1, $2, 'select') as ok`, [role, `public.${table}`])).rows[0].ok, `${role} ${table}`).toBe(false);
      }
    }
    for (const f of ["branch_paper_list()", "branch_paper_content(uuid)", "branch_paper_record(uuid,jsonb,bytea)", "credential_proof_content(uuid)", "credential_verify_alone(uuid,jsonb,bytea)", "clinic_go_live_points()"]) {
      for (const role of ["clinic_vendor", "clinic_operator"]) expect((await h.admin.query(`select has_function_privilege($1, $2, 'execute') as ok`, [role, `public.${f}`])).rows[0].ok, `${role} ${f}`).toBe(false);
    }
  });

  it("reminds 60, 30 and 7 days before, once each, for the current paper only; nothing is locked when it has passed", async () => {
    const t = await tenant();
    const own = await person(t, "owner");
    const fh = await person(t, "facility_head", t.b1);
    const until = plus(today(), 200);
    const id = await rec(own, t.b1, { validUntil: until });
    const sent = async () => (await h.admin.query(`select threshold from branch_paper_alerts where paper_id = $1 order by id`, [id])).rows.map((r) => r.threshold);
    for (const d of [61, 60, 59, 30, 7, 7, 1, -1]) await runPaperReminders(app, plus(until, -d));
    expect(await sent()).toEqual([60, 30, 7]);
    const got = (await as(fh, (db) => notifications(db))) as unknown as { type: string; subjectId: string }[];
    expect(got.filter((x) => x.type === "branch_paper_expiry").map((x) => x.subjectId)).toEqual([id, id, id]);
    const late = await rec(own, t.b2, { validUntil: plus(today(), 20) });
    await rec(own, t.b2, { validUntil: plus(today(), 700) }); // renewed: the old date is silent
    await runPaperReminders(app);
    expect((await h.admin.query(`select count(*)::int as n from branch_paper_alerts where paper_id = $1`, [late])).rows[0].n).toBe(0);
    await expect(as(own, (db) => db.query(`select branch_paper_scan_tenant($1)`, [t.tenantId]))).rejects.toThrow(/unbound worker/);
    // Only a reminder: no gate names a paper.
    expect((await h.admin.query(`select count(*)::int as n from feature_gates where obligation_key ~ 'paper|akreditasi|sertifikat'`)).rows[0].n).toBe(0);
    await expect(h.admin.query(`update branch_papers set valid_until = '2030-01-01' where id = $1`, [id])).rejects.toThrow(/never changed/);
    await runCredentialAlerts(app); // the neighbouring daily job is untouched
  });
});

describe("SOP, contract and other papers; a change of doctor or responsible person (0387)", () => {
  const paper = (o: Partial<PaperInput> = {}): PaperInput => ({ kind: "sop", title: "SOP sterilisasi", issuer: "Owner Uji", documentDate: "2026-01-02", validUntil: plus(today(), 20), fileName: "sop.pdf", content: pdf(), ...o });
  const rec = (p: P, branch: string, o: Partial<PaperInput> = {}) => as(p, (db) => recordPaper(db, key(), branch, paper(o))).then((r) => r.paperId);
  const got = async (t: T, type: string) => (await h.admin.query(`select recipient_role, branch_id, subject_id from notifications where tenant_id = $1 and type = $2 order by branch_id, subject_id, recipient_role`, [t.tenantId, type])).rows;

  it("several of one kind stand beside each other; the same name, however typed, replaces the older one and silences it", async () => {
    const { t, own } = await small("live");
    const a = await rec(own, t.b1); const b = await rec(own, t.b1, { title: "SOP kebersihan ruang", validUntil: null });
    const c = await rec(own, t.b1, { title: "sop STERILISASI", validUntil: plus(today(), 400) });
    expect((await as(own, listPapers)).map((p) => [p.id, p.current]).sort()).toEqual([[a, false], [b, true], [c, true]].sort());
    await runPaperReminders(app);
    expect(await got(t, "branch_paper_expiry")).toEqual([]);
    for (const [o, want] of [[{ title: null }, "title"], [{ title: "x" }, "title"], [{ kind: "akreditasi" }, "title"], [{ private: true }, "paper"]] as const)
      expect(await code(rec(own, t.b1, o as Partial<PaperInput>)), JSON.stringify(o)).toBe(`ERR_INVALID_INPUT:${want}`);
  });
  it("a private contract is Owner's and Admin Pusat's: list, file and reminder", async () => {
    const { t, own, pj } = await small("live");
    const ap = await person(t, "admin_pusat"); const au = await person(t, "auditor");
    const secret = await rec(own, t.b1, { kind: "perjanjian", title: "Kontrak staf", private: true });
    const plain = await rec(ap, t.b1, { kind: "perjanjian", title: "Sewa ruko" });
    for (const p of [own, ap]) expect((await as(p, listPapers)).map((x) => [x.id, x.private]).sort(), p.role).toEqual([[secret, true], [plain, false]].sort());
    for (const p of [pj, au]) {
      expect((await as(p, listPapers)).map((x) => x.id), p.role).toEqual([plain]);
      expect(await code(as(p, (db) => paperFile(db, secret))), p.role).toMatch(/^ERR_NOT_FOUND/);
    }
    await runPaperReminders(app);
    expect((await got(t, "branch_paper_expiry")).filter((x) => x.subject_id === secret).map((x) => x.recipient_role)).toEqual(["admin_pusat", "owner"]);
    expect((await got(t, "branch_paper_expiry")).filter((x) => x.subject_id === plain).map((x) => x.recipient_role)).toEqual(["admin_pusat", "facility_head", "owner"]);
  });
  it("tells Owner and Admin Pusat once per change until a report is stored; the first look and a clinic still being set up tell nobody", async () => {
    const { t, own, doc, pj } = await small("live");
    await runPracticeScan(app);
    expect(await got(t, "branch_practice_changed")).toEqual([]);
    expect(await as(own, openChanges)).toEqual([]);
    const next = await person(t, "doctor", t.b1);
    await Promise.all([runPracticeScan(app), runPracticeScan(app)]); // two workers at once
    expect((await got(t, "branch_practice_changed")).map((x) => [x.recipient_role, x.branch_id])).toEqual([["admin_pusat", t.b1], ["owner", t.b1]]);
    expect((await as(pj, openChanges)).map((c) => [c.branchId, c.part, c.change, c.on])).toEqual([[t.b1, "doctor", "start", today()]]);
    await rec(own, t.b1, { kind: "laporan_penanggung_jawab", title: null, validUntil: null });
    expect(await as(own, openChanges)).toEqual([]);
    await h.admin.query(`update branches set responsible_staff_id = $2 where id = $1`, [t.b1, doc.staffId]);
    await h.admin.query(`update memberships set effective_to = clock_timestamp() where id = (select membership_id from staff where id = $1)`, [next.staffId]);
    await runPracticeScan(app); await runPracticeScan(app);
    expect((await as(own, openChanges)).map((c) => [c.part, c.change]).sort()).toEqual([["doctor", "stop"], ["responsible", "start"]]);
    expect(await got(t, "branch_practice_changed")).toHaveLength(4);
    expect(await code(as(await person(t, "manager", t.b1), openChanges))).toBe("ok");
    expect(await as(await person(t, "manager", t.b1), openChanges)).toEqual([]);
    const other = await small("live");
    expect(await as(other.own, openChanges)).toEqual([]); // another clinic
    await expect(as(own, (db) => db.query(`select branch_practice_scan_tenant($1)`, [t.tenantId]))).rejects.toThrow(/unbound worker/);
    await expect(h.admin.query(`delete from branch_practice_changes where tenant_id = $1`, [t.tenantId])).rejects.toThrow(/never changed/);
    const setup = await small("onboarding");
    await runPracticeScan(app); await person(setup.t, "doctor", setup.t.b1); await runPracticeScan(app);
    expect(await got(setup.t, "branch_practice_changed")).toEqual([]);
  });
});

describe("the go-live points of the Owner", () => {
  const points = (p: P) => as(p, async (db) => (await db.query(`select clinic_go_live_points() as v`)).rows[0].v as string[] | null);
  it("are the vendor's points for the same clinic, in the same order, before go-live only", async () => {
    const { t, own } = await small();
    await h.admin.query(`select onboarding_checklist_seed($1)`, [t.tenantId]);
    const vendor = (await h.admin.query(`select tenant_go_live_blockers($1) as b`, [t.tenantId])).rows[0].b as string[];
    expect(vendor.length).toBeGreaterThan(8);
    expect(vendor[0]).toBe("agreement:processor_agreement_signed");
    expect(await points(own)).toEqual(vendor);
    await h.admin.query(`update onboarding_checklist_items set status = 'done' where tenant_id = $1 and item = 'catalog'`, [t.tenantId]);
    expect(await points(own)).toEqual(vendor.filter((x) => x !== "checklist:catalog"));
    await h.admin.query(`update tenants_registry set lifecycle_state = 'live' where id = $1`, [t.tenantId]);
    expect(await points(own)).toBeNull();
  });
  it("are refused to every other role", async () => {
    const { t, doc } = await small();
    for (const p of [doc, await person(t, "admin_pusat"), await person(t, "finance"), await person(t, "manager", t.b1)]) await expect(points(p), p.role).rejects.toMatchObject({ code: "42501" });
  });
});
