// AU-people-settings-13, -14, -15, -17 (0575, 0576), real PostgreSQL: Terima Kembali opens the same record again (roles of the invitation, permits and history kept,
// old sign-ins stay out, nobody takes themselves back, first day respected); the phone of a colleague and who may read or change it; the file of a permit and the
// notice for whoever may check it; the access log names an invited person before and after they accept.
import { createHash } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { accessLog, endMembership } from "../../src/modules/org/access/access";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { addCredentialFile, credentialFile, credentialFiles } from "../../src/modules/org/licences/files";
import { decideCredential, listCredentials, recordCredential } from "../../src/modules/org/licences/licences";
import { acceptInvite, cancelInvite, earlierTimes, invitationReturn, invite, inviteBack, listInvitations, listStaff, openReturn, renewInvite, setStaffPhone, staffContact } from "../../src/modules/org/staff/staff";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness, app: pg.Pool, owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; email: string; staffId: string; membershipId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "admin_pusat", "finance"];

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Kembali Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("B1"), b2: await br("B2") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const email = `kembali${++n}@klinik-sintetis.test`;
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [email])).rows[0].id as string;
  const { staffId, membershipId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, email, staffId, membershipId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
}
const session = async (acc: string) => (await h.admin.query(`insert into auth_session (user_id, token, expires_at, created_at, updated_at, user_agent, last_active_at)
  values ($1, $2, now() + interval '12 hours', now() - interval '5 minutes', now(), 'Tablet', now()) returning id`, [acc, crypto.randomUUID()])).rows[0].id as string;
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? ""} ${e.message}`));
const wib = (days = 0) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const dead = async (p: P, s: string) => (await h.admin.query(`select staff_session_revoked($1, $2) as r`, [p.membershipId, s])).rows[0].r as boolean;
const PDF = Buffer.from("%PDF-1.4\nsintetis\n%%EOF\n");
const str = () => ({ kind: "str" as const, number: `STR-${++n}`, issuer: "Konsil Kesehatan Indonesia", profession: "dokter" as const, validFrom: "2024-01-01", expiresOn: null });
const key = () => crypto.randomUUID();

let A: T, B: T, OWN: P, AP: P, MGR: P, MGR2: P, FH: P, BOWN: P;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); AP = await person(A, "admin_pusat"); FH = await person(A, "facility_head");
  MGR = await person(A, "manager"); MGR2 = await person(A, "manager", A.b2); BOWN = await person(B, "owner");
});
afterAll(async () => { await owner?.end(); await app?.end(); await h?.close(); });

describe("Terima Kembali (item 13)", () => {
  it("leave and come back: same record, new role and branch, permit and earlier time kept, old sign-in dead, new one alive", async () => {
    const doc = await person(A, "doctor");
    const old = await session(doc.acc);
    const { credentialId } = await as(OWN, (db) => recordCredential(db, key(), doc.staffId, str()));
    await as(OWN, (db) => endMembership(db, doc.staffId));
    const between = await session(doc.acc); // signed in (another clinic) after leaving, before the invitation
    const i = await as(AP, (db) => inviteBack(db, { staffId: doc.staffId, roles: ["doctor", "manager"], branchIds: [A.b2], startOn: wib(), phone: "+6281234567890" }));
    expect([i.email, i.name]).toEqual([doc.email, (await h.admin.query(`select display_name from staff where id = $1`, [doc.staffId])).rows[0].display_name]);
    expect(await as(OWN, (db) => openReturn(db, doc.staffId))).toMatchObject({ startOn: wib(), roles: ["doctor", "manager"] });
    expect(await invitationReturn(app, i.token, old)).toEqual({ startOn: wib(), started: true, oldSession: true });
    const fresh = await session(doc.acc);
    expect((await invitationReturn(app, i.token, fresh))?.oldSession).toBe(false);

    expect((await acceptInvite(app, i.token, doc.acc)).staffId).toBe(doc.staffId);
    expect([await dead(doc, old), await dead(doc, between), await dead(doc, fresh)]).toEqual([true, true, false]);
    const now = (await as(OWN, (db) => listStaff(db))).find((s) => s.staffId === doc.staffId)!;
    expect(now.active).toBe(true);
    expect(now.to).toBeNull();
    expect(now.roles.map((r) => [r.role, r.branchIds]).sort()).toEqual([["doctor", [A.b2]], ["manager", [A.b2]]]);
    expect((await as(OWN, (db) => listCredentials(db, [doc.staffId]))).map((c) => c.id)).toEqual([credentialId]);
    const before = await as(OWN, (db) => earlierTimes(db, doc.staffId));
    expect(before).toHaveLength(1);
    expect(before[0].roles).toEqual(["doctor"]);
    expect(before[0].to.getTime()).toBeLessThan(now.from.getTime());
    expect(await as(OWN, (db) => staffContact(db, doc.staffId))).toEqual({ phone: "+6281234567890", email: doc.email });
    // the link is used up
    expect(await code(acceptInvite(app, i.token, doc.acc))).toBe("ERR_NOT_FOUND");
  });

  it("the link waits for the first day; Kirim Ulang and Batalkan keep it a return", async () => {
    const p = await person(A, "fo_cashier");
    await as(OWN, (db) => endMembership(db, p.staffId));
    const i = await as(OWN, (db) => inviteBack(db, { staffId: p.staffId, roles: ["fo_cashier"], branchIds: [A.b1], startOn: wib(3), phone: "+628111" + "0000999" }));
    expect((await invitationReturn(app, i.token, null))?.started).toBe(false);
    expect(await code(acceptInvite(app, i.token, p.acc))).toBe("ERR_VERSION_CONFLICT");
    const again = await as(OWN, (db) => renewInvite(db, i.invitationId));
    expect([again.startOn, again.phone]).toEqual([wib(3), "+6281110000999"]);
    expect(await invitationReturn(app, i.token, null)).toBeNull();
    expect((await invitationReturn(app, again.token, null))?.startOn).toBe(wib(3));
    const row = (await as(OWN, (db) => listInvitations(db))).find((x) => x.email === p.email && x.state === "pending")!;
    expect(row.returns).toBe(wib(3));
    expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now() + 9 * 86_400_000);
    await as(OWN, (db) => cancelInvite(db, row.id));
    expect(await as(OWN, (db) => openReturn(db, p.staffId))).toBeNull();
    expect((await as(OWN, (db) => listStaff(db))).find((s) => s.staffId === p.staffId)!.active).toBe(false);
  });

  it("refused: oneself, a working colleague, a second open one, a past or far day, a role Admin Pusat may not give, manager, another clinic, another person's account", async () => {
    const p = await person(A, "nurse");
    const back = (by: P, over: Partial<Parameters<typeof inviteBack>[1]> = {}) => code(as(by, (db) => inviteBack(db, { staffId: p.staffId, roles: ["nurse"], branchIds: [A.b1], startOn: wib(), ...over })));
    expect(await back(OWN)).toBe("ERR_VERSION_CONFLICT"); // still works here
    await as(OWN, (db) => endMembership(db, p.staffId));
    expect(await back(OWN, { staffId: OWN.staffId, roles: ["owner"], branchIds: [] })).toBe("ERR_FORBIDDEN"); // oneself
    expect(await back(MGR)).toBe("ERR_FORBIDDEN");
    expect(await back(FH)).toBe("ERR_FORBIDDEN");
    expect(await back(BOWN)).toBe("ERR_NOT_FOUND");
    expect(await back(AP, { roles: ["facility_head"] })).toBe("ERR_FORBIDDEN");
    expect(await back(OWN, { startOn: wib(-1) })).toBe("ERR_FORBIDDEN");
    expect(await back(OWN, { startOn: wib(61) })).toBe("ERR_FORBIDDEN");
    expect(await back(OWN, { branchIds: [] })).toBe("ERR_FORBIDDEN");
    expect(await back(OWN, { branchIds: [B.b1] })).toBe("ERR_NOT_FOUND");
    // pressed twice: one invitation
    expect((await Promise.all([back(OWN), back(OWN)])).sort()).toEqual(["ERR_IDEMPOTENCY_CONFLICT", "ok"]);
    const token = (await as(OWN, async (db) => { const o = (await openReturn(db, p.staffId))!; return renewInvite(db, o.id); })).token;
    expect(await code(acceptInvite(app, token, MGR.acc))).toBe("ERR_FORBIDDEN");
    // as a new person with the same e-mail it stays refused
    expect(await code(as(OWN, (db) => invite(db, { email: p.email, name: "Orang Baru", roles: ["nurse"], branchIds: [A.b1] })))).not.toBe("ok");
  });

  it("an ended Owner: Admin Pusat may not take them back; the Owner may", async () => {
    const o2 = await person(A, "owner");
    await as(OWN, (db) => endMembership(db, o2.staffId));
    const go = (by: P) => code(as(by, (db) => inviteBack(db, { staffId: o2.staffId, roles: ["manager"], branchIds: [A.b1], startOn: wib() })));
    expect(await go(AP)).toBe("ERR_FORBIDDEN");
    expect(await go(OWN)).toBe("ok");
  });

  it("Pulihkan Akses for somebody away only while their return invitation is open", async () => {
    const p = await person(A, "bc");
    await as(OWN, (db) => endMembership(db, p.staffId));
    const recover = () => code(as(OWN, (db) => db.query(`select account_recovery_issue($1, $2, 'Bertemu langsung, KTP dicocokkan', 30)`, [p.staffId, createHash("sha256").update(key()).digest("hex")])));
    expect(await recover()).toMatch(/ERR_NOT_FOUND/);
    await as(OWN, (db) => inviteBack(db, { staffId: p.staffId, roles: ["bc"], branchIds: [A.b1], startOn: wib() }));
    expect(await recover()).toBe("ok");
  });
});

describe("phone (item 14)", () => {
  it("invited with a phone; Owner and Admin Pusat read phone and e-mail, the manager the phone of the own branch, nobody else", async () => {
    const i = await as(OWN, (db) => invite(db, { email: `baru${++n}@klinik-sintetis.test`, name: "Rekan Baru", roles: ["nurse"], branchIds: [A.b1], phone: "+6281298765432" }));
    const email = (await h.admin.query(`select email from staff_invitations where id = $1`, [i.invitationId])).rows[0].email as string;
    const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [email])).rows[0].id as string;
    expect(await invitationReturn(app, i.token, null)).toBeNull();
    const { staffId } = await acceptInvite(app, i.token, acc);
    for (const p of [OWN, AP]) expect(await as(p, (db) => staffContact(db, staffId))).toEqual({ phone: "+6281298765432", email });
    expect(await as(MGR, (db) => staffContact(db, staffId))).toEqual({ phone: "+6281298765432", email: null });
    expect(await code(as(MGR2, (db) => staffContact(db, staffId)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(FH, (db) => staffContact(db, staffId)))).toBe("ERR_FORBIDDEN");
    expect(await code(as(BOWN, (db) => staffContact(db, staffId)))).toBe("ERR_NOT_FOUND");
    // change: the manager of the branch may, others not, a wrong number not; the number never in the audit log
    await as(MGR, (db) => setStaffPhone(db, staffId, "+6281200000001"));
    expect(await code(as(MGR2, (db) => setStaffPhone(db, staffId, "+6281200000002")))).toBe("ERR_NOT_FOUND");
    expect(await code(as(FH, (db) => setStaffPhone(db, staffId, "+6281200000002")))).toBe("ERR_FORBIDDEN");
    expect(await code(as(OWN, (db) => setStaffPhone(db, staffId, "0812")))).toBe("ERR_INVALID_INPUT");
    expect((await as(OWN, (db) => staffContact(db, staffId))).phone).toBe("+6281200000001");
    expect((await h.admin.query(`select count(*)::int as n from audit_events where object_id = $1 and reason_code = 'staff_phone_changed'`, [staffId])).rows[0].n).toBe(1);
    await as(OWN, (db) => setStaffPhone(db, staffId, null));
    expect((await as(OWN, (db) => staffContact(db, staffId))).phone).toBeNull();
    expect(await code(as(OWN, (db) => db.query(`select * from staff_contacts`)))).toMatch(/42501/); // no grant on the table
  });
});

describe("permit file and notice (item 15)", () => {
  const bell = async (credential: string) => (await h.admin.query(`select recipient_staff_id, settled_at is not null as done from notifications where type = 'credential_waiting' and subject_id = $1`, [credential])).rows;
  it("recorded with its file: the facility head is told, opens it, verifies; the notice ends", async () => {
    const doc = await person(A, "doctor");
    const { credentialId } = await as(AP, async (db) => { const r = await recordCredential(db, "k-file-0001", doc.staffId, str()); await addCredentialFile(db, "k-file-0001", r.credentialId, { fileName: "str/dokter.pdf", content: PDF }); return r; });
    expect(await bell(credentialId)).toEqual([{ recipient_staff_id: FH.staffId, done: false }]);
    expect(await as(FH, (db) => credentialFiles(db, [credentialId]))).toEqual({ [credentialId]: "str_dokter.pdf" });
    const f = await as(FH, (db) => credentialFile(db, credentialId));
    expect([f.mediaType, f.content.equals(PDF)]).toEqual(["application/pdf", true]);
    expect((await h.admin.query(`select count(*)::int as n from audit_events where reason_code = 'credential_file_downloaded' and object_id = $1`, [credentialId])).rows[0].n).toBe(1);
    // the same press again replays; a second file is refused
    await as(AP, (db) => addCredentialFile(db, "k-file-0001", credentialId, { fileName: "str/dokter.pdf", content: PDF }));
    expect(await code(as(AP, (db) => addCredentialFile(db, key(), credentialId, { fileName: "lain.pdf", content: PDF })))).toBe("ERR_VERSION_CONFLICT");
    // others: the manager, the desk and another clinic cannot add; another clinic cannot open
    const fo = await person(A, "fo_cashier");
    for (const p of [MGR, FH, fo]) expect(await code(as(p, (db) => addCredentialFile(db, key(), credentialId, { fileName: "x.pdf", content: PDF })))).toBe("ERR_FORBIDDEN");
    for (const p of [fo, BOWN]) expect(await code(as(p, (db) => credentialFile(db, credentialId)))).not.toBe("ok");
    expect(await as(BOWN, (db) => credentialFiles(db, [credentialId]))).toEqual({});
    await as(FH, (db) => decideCredential(db, key(), credentialId, true));
    expect((await bell(credentialId)).every((x) => x.done)).toBe(true);
  });
  it("without a file: added while it waits, never after the decision; a wrong kind of file leaves no permit; rejected ends the notice", async () => {
    const doc = await person(A, "doctor");
    const bad = Buffer.from("MZ not a paper");
    expect(await code(as(OWN, async (db) => { const r = await recordCredential(db, "k-bad-0001", doc.staffId, str()); await addCredentialFile(db, "k-bad-0001", r.credentialId, { fileName: "x.exe", content: bad }); }))).toBe("ERR_INVALID_FILE");
    expect(await as(OWN, (db) => listCredentials(db, [doc.staffId]))).toEqual([]);
    const { credentialId } = await as(OWN, (db) => recordCredential(db, key(), doc.staffId, str()));
    expect(await as(FH, (db) => credentialFiles(db, [credentialId]))).toEqual({});
    await as(FH, (db) => decideCredential(db, key(), credentialId, false, "Nomor tidak sesuai kartu"));
    expect(await code(as(OWN, (db) => addCredentialFile(db, key(), credentialId, { fileName: "x.pdf", content: PDF })))).toBe("ERR_VERSION_CONFLICT");
    expect((await bell(credentialId)).every((x) => x.done)).toBe(true);
  });
  it("the facility head's own permit does not ask the facility head", async () => {
    const { credentialId } = await as(OWN, (db) => recordCredential(db, key(), FH.staffId, str()));
    expect((await bell(credentialId)).map((x) => x.recipient_staff_id)).not.toContain(FH.staffId);
    // with two heads in the branch the other one is asked, never the holder
    const second = await person(A, "facility_head");
    const own = await as(OWN, (db) => recordCredential(db, key(), second.staffId, str()));
    expect((await bell(own.credentialId)).map((x) => x.recipient_staff_id)).toEqual([FH.staffId]);
  });
});

describe("access log (item 17)", () => {
  it("names the person, roles and branches of an open and of an accepted invitation", async () => {
    const i = await as(OWN, (db) => invite(db, { email: `log${++n}@klinik-sintetis.test`, name: "Sari Terundang", roles: ["therapist"], branchIds: [A.b2] }));
    const of = async () => (await as(OWN, (db) => accessLog(db, 500))).filter((x) => x.objectId === i.invitationId);
    expect(await of()).toMatchObject([{ reason: "invitation_created", targetStaffId: null, invited: { name: "Sari Terundang", roles: ["therapist"], branchIds: [A.b2] } }]);
    const acc = (await h.admin.query(`insert into auth_user (name, email) select 'X', email from staff_invitations where id = $1 returning id`, [i.invitationId])).rows[0].id as string;
    const { staffId } = await acceptInvite(app, i.token, acc);
    expect((await of()).map((x) => [x.reason, x.targetStaffId, x.invited?.name])).toEqual([["invitation_accepted", staffId, "Sari Terundang"], ["invitation_created", staffId, "Sari Terundang"]]);
    expect((await as(BOWN, (db) => accessLog(db, 500))).filter((x) => x.objectId === i.invitationId)).toEqual([]);
  });
});
