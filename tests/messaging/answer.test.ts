// VF-1 (PR-28, migration 0482): answering many chats. Quick replies of the clinic, the internal note that can never reach the sender, search and pages of
// the inbox, and Buat Janji beside a chat (two people who offer one place make one booking). VW-9: the words of the texts to copy. The actions run against
// the test database; only the request is replaced. No live Meta call: fetch is watched. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { bookedText, fillReply, heldText, offerText } from "../../src/lib/quick-reply";
import * as M from "../../src/lib/ready-messages";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { FOLLOWUP_RULES } from "../../src/modules/crm/schema";
import { publish } from "../../src/modules/catalog/catalog";
import { inboundText } from "../../src/modules/messaging/inbox/fixtures";
import { INBOX_PAGE, inboxPage, inboxThread, receiveMetaWebhook, updateConversation } from "../../src/modules/messaging/inbox/inbox";
import { mockMetaAppSecret, signMeta } from "../../src/modules/messaging/inbox/mock";
import { addNote, chatNotes, quickReplies, saveQuickReply } from "../../src/modules/messaging/inbox/replies";
import { createLead, leadGet } from "../../src/modules/crm/leads/leads";
import { countMenu } from "../../src/components/shell/counts";
import { mockWabaGraphPort } from "../../src/modules/messaging/waba/mock";
import { addWaNumber, completeWabaSignup, startWabaSignup } from "../../src/modules/messaging/waba/waba";
import { setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { renderedContext } from "../../src/modules/org/context/context";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { setWeek } from "../../src/modules/scheduling/rosters/rosters";
import { openRequestsAt } from "../../src/app/(app)/ringkasan/cabang/today";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
const io = vi.hoisted(() => ({ ctx: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }), appPool: async () => io.pool }));
const { chatBookAction, noteAction, quickReplyAction } = await import("../../src/app/(app)/pesan/answer-actions");

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "admin_pusat", "central_cs", "marketing", "finance"];
let A: T; let B: T; let OWN: P; let ADM: P; let CS: P; let CS2: P; let MGR: P; let FO: P; let FO2: P; let BC: P; let FIN: P; let DOC: P; let BOWN: P; let BCS: P;
let wa: { waba: string; pn: string; pn2: string };
const key = () => crypto.randomUUID();
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const code = async (x: Promise<unknown>) => (await why(x)).split(":")[0];
const q = async (sql: string, args: unknown[] = []) => (await h.admin.query(sql, args)).rows;
async function tenant(): Promise<T> {
  const tenantId = (await q(`insert into tenants_registry (lifecycle_state) values ('live') returning id`))[0].id as string;
  await q(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Balas Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string, name: string) => (await q(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [tenantId, c, name]))[0].id as string;
  return { tenantId, b1: await br("BL1", "Kemang"), b2: await br("BL2", "Bintaro") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await q(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`balas${++n}@klinik-sintetis.test`]))[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Balas ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
}
const ctxOf = (p: P) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await ctxOf(p), fn);
/** A form of the page posted by `p`. */
async function post<S>(p: P, action: (s: S, f: FormData) => Promise<S>, values: Record<string, string>, state = {} as S): Promise<S> {
  io.ctx = await ctxOf(p);
  const c = renderedContext(io.ctx as never);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: c.t, ctx_r: c.r, ctx_b: c.b, ...values })) f.set(k, v);
  return action(state, f);
}
async function patient(t: T, name: string, phone?: string): Promise<string> {
  const id = (await q(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $3,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`, [t.tenantId, name, t.b1]))[0].id as string;
  if (phone) await q(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t.tenantId, id, `+${phone}`]);
  return id;
}
let seq = 0;
async function chat(from: string, name: string, text = "Halo, mau tanya jadwal", pn = wa.pn): Promise<string> {
  const body = JSON.stringify(inboundText({ wabaId: wa.waba, phoneNumberId: pn }, { id: `wamid.BALAS${Date.now()}${++seq}`, from, name, text, at: Math.floor(Date.now() / 1000) }));
  expect((await receiveMetaWebhook(app, body, signMeta(mockMetaAppSecret()!, body))).outcomes).toEqual(["processed"]);
  return (await q(`select id from conversations where tenant_id = $1 and contact_wa_id = $2`, [A.tenantId, from]))[0].id as string;
}
const day = (d: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + d * 86_400_000));
let consult: { itemId: string; versionId: string };
const fetchSpy = vi.fn();

beforeAll(async () => {
  vi.stubGlobal("fetch", fetchSpy);
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 8)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  io.pool = app;
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); ADM = await person(A, "admin_pusat"); CS = await person(A, "central_cs"); CS2 = await person(A, "central_cs"); MGR = await person(A, "manager");
  FO = await person(A, "fo_cashier"); FO2 = await person(A, "fo_cashier", A.b2); BC = await person(A, "bc"); FIN = await person(A, "finance"); DOC = await person(A, "doctor");
  BOWN = await person(B, "owner"); BCS = await person(B, "central_cs");
  const g = mockWabaGraphPort();
  const { wabaId } = await as(OWN, (db) => startWabaSignup(db, key(), { onboardingChannel: "cloud_api" }));
  await as(OWN, (db) => completeWabaSignup(db, wabaId, "code-verified", { port: g }));
  const [pn, pn2] = [`6${Date.now()}1`, `6${Date.now()}2`];
  await as(OWN, (db) => addWaNumber(db, key(), wabaId, { branchId: A.b1, phoneNumber: "+628121000001", phoneNumberId: pn }, { port: g }));
  await as(OWN, (db) => addWaNumber(db, key(), wabaId, { branchId: A.b2, phoneNumber: "+628121000002", phoneNumberId: pn2 }, { port: g }));
  wa = { waba: (await q(`select meta_waba_id m from waba_accounts where id = $1`, [wabaId]))[0].m as string, pn, pn2 };
  // one doctor, one room, every day of two weeks
  await as(OWN, (db) => setHours(db, A.b1, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "09:00", closes: "20:00" }))));
  await as(OWN, (db) => upsertRoom(db, A.b1, { name: "Konsul", kind: "consultation" }));
  const v = await as(OWN, (db) => publish(db, { kind: "service", code: "BALAS" }, { name: "Konsultasi Balas", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 300_000,
    category: "consultation", prep_min: 10, treatment_min: 30, buffer_min: 10, indications: "Indikasi", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan",
    eligibility: [{ role: "doctor", mode: "performs" }], resources: [{ kind: "room", code: "consultation" }] } as never, "Layanan baru"));
  consult = v;
  const FH = await person(A, "facility_head");
  if (v.approvalId) await as(FH, (db) => decideApproval(db, v.approvalId!, true));
  await as(OWN, (db) => setServices(db, A.b1, [consult.itemId]));
  const monday = (d: string) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x; };
  const start = monday(day(9)); // the week of the bookings below: with day 8 it was the week before when today is a Saturday
  const week = [0, 1, 2, 3, 4, 5, 6].map((i) => { const x = new Date(start); x.setUTCDate(x.getUTCDate() + i); return x.toISOString().slice(0, 10); });
  await as(OWN, (db) => setWeek(db, A.b1, week[0], [DOC.staffId], week.map((date) => ({ staffId: DOC.staffId, date, starts: "09:00", ends: "20:00", kind: "work" as const }))));
}, 300_000);
afterAll(async () => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  setKekRingForTests(undefined);
  await Promise.allSettled([app?.end(), owner?.end()]);
  await h?.close();
});

describe("Balasan Cepat", () => {
  const input = (o = {}) => ({ branchId: null, title: "Jam buka", body: "Halo {nama}, {cabang} buka setiap hari.", active: true, ...o });
  it("CS writes one for every branch; everyone who answers reads it; a double press makes one", async () => {
    const k = key();
    const id = await as(CS, (db) => saveQuickReply(db, k, input()));
    expect(await as(CS, (db) => saveQuickReply(db, k, input()))).toBe(id);
    for (const p of [OWN, ADM, MGR, FO, BC]) expect((await as(p, quickReplies)).replies.map((r) => r.id), p.role).toContain(id);
    expect((await as(FO, quickReplies)).can_write).toBe(false);
    expect(await q(`select count(*)::int c from audit_events where object_id::text = $1 and reason_code = 'quick_reply_saved'`, [id])).toEqual([{ c: 1 }]);
  });
  it("a manager writes for the own branch only, and another branch does not see it", async () => {
    expect(await code(as(MGR, (db) => saveQuickReply(db, key(), input())))).toBe("ERR_NOT_FOUND");
    expect(await code(as(MGR, (db) => saveQuickReply(db, key(), input({ branchId: A.b2 }))))).toBe("ERR_NOT_FOUND");
    const id = await as(MGR, (db) => saveQuickReply(db, key(), input({ branchId: A.b1, title: "Parkir" })));
    expect((await as(FO, quickReplies)).replies.map((r) => r.id)).toContain(id);
    expect((await as(FO2, quickReplies)).replies.map((r) => r.id)).not.toContain(id);
    const all = (await as(CS, quickReplies)).replies.find((r) => r.branch_id === null)!;
    expect(await code(as(MGR, (db) => saveQuickReply(db, key(), input({ id: all.id, version: all.version, branchId: A.b1 }))))).toBe("ERR_NOT_FOUND");
  });
  it("roles that only read cannot write; Finance cannot read; the last writer must have seen the newest version", async () => {
    for (const p of [FO, BC]) expect(await code(as(p, (db) => saveQuickReply(db, key(), input()))), p.role).toBe("ERR_FORBIDDEN");
    expect(await code(as(FIN, quickReplies))).toBe("ERR_FORBIDDEN");
    const r = (await as(CS, quickReplies)).replies.find((x) => x.title === "Jam buka")!;
    await as(CS, (db) => saveQuickReply(db, key(), input({ id: r.id, version: r.version, title: "Jam buka klinik" })));
    expect(await why(as(ADM, (db) => saveQuickReply(db, key(), input({ id: r.id, version: r.version }))))).toBe("ERR_VERSION_CONFLICT:changed");
    const said = await post(ADM, quickReplyAction, { key: key(), id: r.id, version: String(r.version), title: "Jam buka", body: "Isi yang lama", do: "save" });
    expect(said).toMatchObject({ error: expect.stringContaining("baru saja diubah orang lain"), values: { body: "Isi yang lama" } });
  });
  it("another clinic sees and changes nothing", async () => {
    const r = (await as(CS, quickReplies)).replies[0];
    expect((await as(BOWN, quickReplies)).replies).toEqual([]);
    expect(await code(as(BCS, (db) => saveQuickReply(db, key(), input({ id: r.id, version: r.version }))))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BCS, (db) => saveQuickReply(db, key(), input({ branchId: A.b1 }))))).toBe("ERR_NOT_FOUND");
  });
  it("30 at most; archiving one makes room; nothing is deleted", async () => {
    const used = (await as(CS, quickReplies)).used;
    for (let i = used; i < 30; i++) await as(CS, (db) => saveQuickReply(db, key(), input({ title: `Isi ${i}` })));
    expect(await why(as(CS, (db) => saveQuickReply(db, key(), input({ title: "Ke-31" }))))).toBe("ERR_VERSION_CONFLICT:reply_limit");
    const r = (await as(CS, quickReplies)).replies.find((x) => x.title === "Isi 5")!;
    expect(await post(CS, quickReplyAction, { key: key(), id: r.id, version: "1", title: r.title, body: r.body, do: "archive" })).toMatchObject({ ok: "Balasan diarsipkan." });
    await as(CS, (db) => saveQuickReply(db, key(), input({ title: "Ke-31" })));
    expect((await as(FO, quickReplies)).replies.map((x) => x.id)).not.toContain(r.id);
    await expect(h.admin.query(`delete from quick_replies where id = $1`, [r.id])).rejects.toThrow(/archived, never deleted/);
  });
});

describe("Catatan internal", () => {
  let c: string;
  beforeAll(async () => { c = await chat("6281300000001", "Rina Sintetis"); });
  it("is sealed, reaches nobody outside, and a double press writes one", async () => {
    const k = key();
    const sent = Number((await q(`select count(*) c from messages`))[0].c) + Number((await q(`select count(*) c from outbound_messages`))[0].c);
    expect(await post(FO, noteAction, { key: k, conversation: c, note: "Minta ditelepon setelah jam 5" })).toMatchObject({ ok: "Catatan disimpan." });
    await post(FO, noteAction, { key: k, conversation: c, note: "Minta ditelepon setelah jam 5" });
    const notes = await as(CS, (db) => chatNotes(db, c));
    expect(notes.map((x) => x.body)).toEqual(["Minta ditelepon setelah jam 5"]);
    expect(Number((await q(`select count(*) c from messages`))[0].c) + Number((await q(`select count(*) c from outbound_messages`))[0].c)).toBe(sent);
    for (const t of ["conversation_notes", "audit_events", "domain_events", "idempotency_records"]) expect(JSON.stringify(await q(`select * from ${t} where tenant_id = $1`, [A.tenantId])), t).not.toContain("Minta ditelepon");
    // the only functions of the database that read the table are the note's own
    const readers = (await q(`select proname from pg_proc where prosrc ~ 'conversation_notes' order by 1`)).map((r) => r.proname);
    expect(readers).toEqual(["conversation_notes_clear", "inbox_note_add", "inbox_note_list"]);
  });
  it("another branch, a role without the inbox and another clinic neither read nor write it; the owner reads only", async () => {
    for (const p of [FO2, BCS]) {
      expect(await code(as(p, (db) => chatNotes(db, c))), p.role).toBe("ERR_NOT_FOUND");
      expect(await code(as(p, (db) => addNote(db, key(), c, "Coba"))), p.role).toBe("ERR_NOT_FOUND");
    }
    for (const p of [FIN, DOC]) expect(await code(as(p, (db) => chatNotes(db, c))), p.role).toBe("ERR_FORBIDDEN");
    expect((await as(OWN, (db) => chatNotes(db, c))).length).toBe(1);
    expect(await code(as(OWN, (db) => addNote(db, key(), c, "Coba")))).toBe("ERR_FORBIDDEN");
  });
  it("never changes, and goes away together with the chat", async () => {
    await expect(h.admin.query(`update conversation_notes set author_as = 'bc' where conversation_id = $1`, [c])).rejects.toThrow(/never changes/);
    await expect(h.admin.query(`delete from conversation_notes where conversation_id = $1`, [c])).rejects.toThrow(/only with the text of its chat/);
  });
});

describe("Sudah dibalas di WhatsApp (0592)", () => {
  const seen = async (p: P, id: string) => (await as(p, (db) => inboxThread(db, id))).conversation.last_inbound_at!;
  const row = async (p: P, id: string) => (await as(p, (db) => inboxPage(db, {}))).conversations.find((x) => x.id === id);
  it("ends the wait in the list, the menu and the lead, once; a new message starts it again", async () => {
    const id = await chat("6281377770001", "Tunggu Uji"), menu = async () => (await as(CS, (db) => countMenu(db, { role: "central_cs", branchId: null }))).pesan!;
    const { leadId } = await as(CS, (db) => createLead(db, key(), { source: "whatsapp", conversationId: id }));
    expect((await row(FO, id))?.awaiting_reply).toBe(true);
    const before = await menu(), at = await seen(FO, id);
    const messages = (await as(FO, (db) => inboxThread(db, id))).messages.length;
    const waits = async () => (await as(MGR, (db) => openRequestsAt(db, A.b1))).chats!.n; // the manager's home (AU-money-6)
    const seenByManager = await waits();
    expect(seenByManager).toBe((await as(MGR, (db) => inboxPage(db, { filter: "unanswered" }))).conversations.length);
    for (const p of [FO, CS]) await as(p, (db) => updateConversation(db, id, { action: "answered", seenAt: at }));
    expect(await waits()).toBe(seenByManager - 1);
    expect((await row(FO, id))?.awaiting_reply).toBe(false);
    expect(await menu()).toBe(before - 1);
    const t = await as(CS, (db) => inboxThread(db, id));
    expect(t.messages).toHaveLength(messages); // it is not a message: nothing was sent from here
    expect((await q(`select answered_outside_by as by from conversations where id = $1`, [id]))[0].by).toBe(FO.staffId); // the second press changed nothing
    expect((await as(CS, (db) => leadGet(db, leadId))).lead.first_response_at).not.toBeNull();
    await new Promise((r) => setTimeout(r, 1_100)); // WhatsApp counts in seconds
    await chat("6281377770001", "Tunggu Uji", "Masih ada?");
    expect((await row(FO, id))?.awaiting_reply).toBe(true);
    expect(await why(as(FO, (db) => updateConversation(db, id, { action: "answered", seenAt: at })))).toBe("ERR_VERSION_CONFLICT:new_message");
    expect((await row(FO, id))?.awaiting_reply).toBe(true);
  });
  it("is refused for the owner, another branch, a role without the inbox, another clinic and a finished chat", async () => {
    const id = await chat("6281377770002", "Tolak Uji"), at = await seen(CS, id), press = (p: P, seenAt = at) => why(as(p, (db) => updateConversation(db, id, { action: "answered", seenAt })));
    for (const p of [OWN, FIN]) expect(await press(p), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [FO2, BCS]) expect(await press(p), p.role).toMatch(/^ERR_NOT_FOUND/);
    expect(await press(CS, "kemarin")).toBe("ERR_INVALID_INPUT:seen_at");
    await as(CS, (db) => updateConversation(db, id, { action: "close" }));
    expect(await press(CS)).toBe("ERR_VERSION_CONFLICT:nothing_to_answer");
  });
});

describe("search and pages", () => {
  it("finds a patient by name, a stranger by the name in WhatsApp, and a number written any way; other branches and clinics by role", async () => {
    const a = await chat("6281311112222", "Dewi Kontak"), b = await chat("6281333334444", "Salah Nama"), other = await chat("6281355556666", "Dewi Bintaro", "Halo", wa.pn2);
    await q(`update conversations set patient_id = $2 where id = $1`, [b, await patient(A, "Dewi Lestari")]);
    const find = async (p: P, search: string) => (await as(p, (db) => inboxPage(db, { search }))).conversations.map((x) => x.id).sort();
    expect(await find(CS, "dewi")).toEqual([a, b, other].sort());
    expect(await find(FO, "dewi")).toEqual([a, b].sort());
    for (const w of ["0813 1111", "+62 813-1111", "11112222"]) expect(await find(CS, w), w).toEqual([a]);
    expect(await find(CS, "%")).toEqual([]);
    expect(await find(BCS, "dewi")).toEqual([]);
    expect(await code(as(FIN, (db) => inboxPage(db, { search: "dewi" })))).toBe("ERR_FORBIDDEN");
    await as(CS, (db) => updateConversation(db, a, { action: "close" }));
    expect((await as(CS, (db) => inboxPage(db, {}))).conversations.map((x) => x.id)).not.toContain(a);
    expect(await find(CS, "Dewi Kontak")).toEqual([a]); // a finished chat is found too
  });
  it("5,000 chats: a page holds 50, the total is right, and the page is quick", async () => {
    await h.admin.query(`alter table conversations disable trigger user`);
    await h.admin.query(`insert into conversations (tenant_id, branch_id, waba_id, wa_number_id, contact_wa_id, state, labels, last_inbound_at, window_expires_at, created_at)
      select c.tenant_id, c.branch_id, c.waba_id, c.wa_number_id, '6289' || lpad(i::text, 9, '0'), 'open', '{}', now() - i * interval '1 minute', now() - i * interval '1 minute' + interval '24 hours', now() - i * interval '1 minute'
        from (select * from conversations where tenant_id = $1 and branch_id = $2 limit 1) c, generate_series(1, 5000) i`, [A.tenantId, A.b1]);
    await h.admin.query(`alter table conversations enable trigger user`);
    await h.admin.query(`analyze conversations`);
    const first = await as(CS, (db) => inboxPage(db, {}));
    expect(first.conversations).toHaveLength(INBOX_PAGE);
    expect(first.total).toBeGreaterThanOrEqual(5000);
    const last = await as(CS, (db) => inboxPage(db, { page: Math.ceil(first.total / INBOX_PAGE) }));
    expect(last.conversations.length).toBe(first.total % INBOX_PAGE || INBOX_PAGE);
    expect(last.conversations.map((x) => x.id)).not.toContain(first.conversations[0].id);
    const t0 = performance.now();
    await as(CS, (db) => inboxPage(db, {}));
    const took = performance.now() - t0;
    console.log(`inbox_page of 5,000 chats: ${Math.round(took)} ms`);
    expect(took).toBeLessThan(2_500);
  });
});

describe("Buat Janji beside the chat", () => {
  it("two CS offer the same place: one booking, the other hears that the time is gone; a second press books nothing twice", async () => {
    const [c1, c2] = [await chat("6281400000001", "Satu"), await chat("6281400000002", "Dua")];
    const [p1, p2] = [await patient(A, "Pasien Satu", "6281400000001"), await patient(A, "Pasien Dua", "6281400000002")];
    const start = `${new Date(`${day(9)}T10:00:00+07:00`).toISOString()}|${DOC.staffId}`;
    const form = (conversation: string, pt: string, k = key()) => ({ key: k, conversation, patient: pt, branch: A.b1, version: consult.versionId, start, unmatched: "1", lead: "" });
    const k1 = key();
    const first = await post(CS, chatBookAction, form(c1, p1, k1));
    expect(first).toMatchObject({ done: { start: start.split("|")[0] } });
    expect(await post(CS2, chatBookAction, form(c2, p2))).toMatchObject({ error: "Jam itu baru saja terisi. Cek jam kosong lagi." });
    expect((await post(CS, chatBookAction, form(c1, p1, k1))).done?.appointment).toBe(first.done!.appointment);
    expect(await q(`select count(*)::int c from appointments where tenant_id = $1 and channel = 'whatsapp'`, [A.tenantId])).toEqual([{ c: 1 }]);
    expect((await q(`select patient_id from conversations where id = $1`, [c1]))[0].patient_id).toBe(p1); // the chat is now this patient's
  });
  it("another clinic's staff book nothing with these ids", async () => {
    const c1 = await chat("6281400000003", "Tiga"), p1 = await patient(A, "Pasien Tiga");
    const s = await post(BCS, chatBookAction, { key: key(), conversation: c1, patient: p1, branch: A.b1, version: consult.versionId, start: `${new Date(`${day(9)}T14:00:00+07:00`).toISOString()}|${DOC.staffId}`, unmatched: "1", lead: "" });
    expect(s.done).toBeUndefined();
    expect(s.error).toBeTruthy();
    expect(await q(`select count(*)::int c from appointments where patient_id = $1`, [p1])).toEqual([{ c: 0 }]);
  });
});

describe("the words", () => {
  const f = { clinic: "Klinik Sintetis", contact: "WhatsApp 0811" };
  const who = { name: "Rina", branch: "Kemang", booking: "https://klinik.test/booking" };
  it("a quick reply fills the name, branch and booking address; what is unknown stays visible or goes away", () => {
    expect(fillReply("Halo {nama}, daftar di {link_booking} untuk {cabang}.", who)).toBe("Halo Rina, daftar di https://klinik.test/booking untuk Kemang.");
    expect(fillReply("Halo {nama}, daftar di {link_booking}.", { name: null, branch: null, booking: null })).toBe("Halo, daftar di [isi: alamat booking].");
    expect(fillReply("Halo {nama}", { ...who, name: "$& {cabang}" })).toContain("$&"); // a name is text, never a pattern
  });
  it("three free times at most, in the clock of the branch, without the service", () => {
    const s = ["03", "02", "05", "04"].map((x) => `2027-01-04T${x}:00:00Z`);
    const t = offerText(s, "Kemang", "Asia/Jakarta", "WIB");
    expect(t.split("\n").filter((l) => l.startsWith("- "))).toEqual(["09", "10", "11"].map((x) => `- Senin, 4 Januari pukul ${x}.00 WIB`));
    expect(offerText(s.slice(0, 1), "Kemang", "Asia/Makassar", "WITA")).toContain("Senin, 4 Januari pukul 11.00 WITA");
    expect(bookedText(s[0], "Kemang", "Asia/Jakarta", "WIB")).toContain("4 Januari 2027 pukul 10.00 WIB di Kemang");
    expect(heldText(s[0], s[2], "Kemang", "Asia/Jakarta", "WIB")).toBe(
      "Senin, 04 Januari 2027 pukul 10.00 WIB di Kemang kami tahan sampai Senin, 04 Januari 2027 pukul 12.00 WIB. Cara membayar DP kami kirim di chat ini.",
    );
  });
  it("every reason of Tindak Lanjut has its own text; none names a treatment, product or finding; the promotional ones carry the way out", () => {
    const fallback = M.followupText(f, "tidak_dikenal", who);
    // referral_thanks has the text of its voucher (thanksText, tests/promo/friend-thanks.test.ts): nothing is promised before it is given
    for (const r of FOLLOWUP_RULES.filter((x) => x !== "referral_thanks")) {
      const t = M.followupText(f, r, who);
      expect(t, r).not.toBe(fallback);
      expect(t, r).toMatch(/^Halo Rina, ini Klinik Sintetis Kemang\. /);
      expect(t, r).not.toMatch(/undefined|null|—|botox|filler|laser|jerawat|diagnosis|diskon|promo terbaik|keranjang|checkout|pesanan|pembeli/i);
      expect(/BERHENTI/.test(t), r).toBe(r === "dormant" || r === "product_refill");
      expect(M.followupText(f, r, { name: null, branch: null, booking: null }), r).toMatch(/^Halo, ini Klinik Sintetis\. /);
    }
  });
  it("clinic and branch are not said twice, and a sentence starts after a full stop", () => {
    const said = (clinic: string, branch: string) => M.followupText({ ...f, clinic }, "no_show", { ...who, branch });
    expect(said("Klinik Tirasena", "Tirasena Kemang")).toContain("ini Tirasena Kemang. ");
    expect(said("Klinik Tirasena", "Klinik Tirasena Kemang")).toContain("ini Klinik Tirasena Kemang. ");
    expect(said("Klinik Tirasena", "Kemang")).toContain("ini Klinik Tirasena Kemang. ");
    for (const r of FOLLOWUP_RULES) expect(M.followupText(f, r, who), r).not.toMatch(/: Balas/);
  });
  it("a bill says what is owed, a receipt what was paid, in rupiah", () => {
    expect(M.billText(f, who, { number: "INV-1", owed: 1_250_000 })).toContain("Sisa tagihan INV-1 Anda Rp1.250.000.");
    const r = { number: "ST-1", paid: 500_000, owed: 0, at: "25 Desember 2026" };
    expect(M.receiptText(f, who, r)).toContain("pembayaran Rp500.000 sudah kami terima pada 25 Desember 2026, struk ST-1.");
    expect(M.receiptText(f, who, r)).not.toContain("Sisa tagihan");
    expect(M.receiptText(f, who, { ...r, owed: 10_000 })).toContain("Sisa tagihan Rp10.000.");
  });
});
