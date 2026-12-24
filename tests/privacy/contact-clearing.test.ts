// ACCESS-12 / -13 / -30 (0228): clearing on request for a lead and the unlinked chat of the same number together, with its report and the "do not
// contact" mark; questions passed on to the privacy officer. A patient is never cleared here; an open complaint holds it; a cleared row never
// changes again; no name, number or message content stays, not in the webhook receipts either. Synthetic data (MIG-2); no network (DEC-082).
import { createHash } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decryptField } from "../../src/lib/keys/envelope";
import { kekRing, setKekRingForTests, tenantKeys } from "../../src/lib/keys/runtime";
import { createLead, leadGet, setLeadStage } from "../../src/modules/crm/leads/leads";
import { batch, inboundText, statusEvent } from "../../src/modules/messaging/inbox/fixtures";
import { inboxList, inboxThread, parseMetaWebhook, receiveMetaWebhook, sendInboxMessage, updateConversation } from "../../src/modules/messaging/inbox/inbox";
import { mockInboxPort, mockMetaAppSecret, signMeta } from "../../src/modules/messaging/inbox/mock";
import { mockWabaGraphPort } from "../../src/modules/messaging/waba/mock";
import { addWaNumber, completeWabaSignup, startWabaSignup } from "../../src/modules/messaging/waba/waba";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { askedToBeRemoved, clearExpired, contactRequest, contactRequests, decideContact, dueContacts, duePhone, requestContactClearing, seenOf } from "../../src/modules/privacy/contacts/contacts";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
let wseq = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "auditor", "purchasing", "marketing", "central_cs"];

async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string, nm: string) =>
    (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Uji') returning id`, [tenantId, c, nm])).rows[0].id as string;
  return { tenantId, b1: await br("LD1", "Kemang"), b2: await br("LD2", "Bintaro") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`clr${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Lead ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
const raw = (sql: string, args: unknown[] = []) => h.admin.query(sql, args).then(() => "ok", (e) => `raw:${e.code}`);
async function mkPatient(t: T, phone: string, by: P) {
  const id = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation,
       education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Sintetis', '1990-01-01', 'female', 'nik', 'v1.1.aa.bb.cc', $2, 'islam', 'Karyawan', 's1',
       'kawin', $3, $4, 'fo_cashier') returning id`, [t.tenantId, createHash("sha256").update(phone).digest("base64url").slice(0, 43), t.b1, by.staffId])).rows[0].id as string;
  await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value, is_primary) values ($1, $2, 'phone', $3, true)`, [t.tenantId, id, phone]);
  return id;
}

let A: T; let B: T;
let OWN: P; let CS: P; let BC: P; let MGR: P; let MGR2: P; let FO: P; let DOC: P; let FIN: P; let ADM: P; let DPO: P; let BOWN: P; let BCS: P;
let META: string; let PN: string;
async function inbound(from: string, text: string, name = "Budi Sintetis") {
  const body = JSON.stringify(inboundText({ wabaId: META, phoneNumberId: PN }, { id: `wamid.CLR${Date.now()}${++wseq}`, from, name, text, at: Math.floor(Date.now() / 1000) }));
  await receiveMetaWebhook(app, body, signMeta(mockMetaAppSecret()!, body));
  return (await h.admin.query(`select id from conversations where tenant_id = $1 and contact_wa_id = $2`, [A.tenantId, from])).rows[0].id as string;
}
const lead = async (phone: string | undefined, conversationId?: string) =>
  (await as(CS, (db) => createLead(db, key(), { source: conversationId ? "whatsapp" : "instagram", contactName: "Budi Sintetis", contactPhone: phone, conversationId } as never))).leadId;
const MARK = /^cleared:[0-9a-f]{64}$/; // one-way: a provider id holds the number
const ASKED = new Date(Date.now() - 60_000);
const ask = (p: P, r: { leadId?: string; conversationId?: string }, kind: "erase" | "question" = "erase", k = key()) =>
  as(p, (db) => requestContactClearing(db, k, { kind, ...r, askedAt: ASKED }));
const CLEAR = { state: "cleared", method: "message_from_number", told: "whatsapp", nothingOpen: true } as const;
const report = async (id: string) => (await h.admin.query(`select * from contact_clearings where id = $1`, [id])).rows[0];

beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 4)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Klinik Hapus Sintetis"); B = await tenant("PT Klinik Lain Hapus Sintetis");
  OWN = await person(A, "owner"); CS = await person(A, "central_cs"); BC = await person(A, "bc", A.b1); MGR = await person(A, "manager", A.b1); MGR2 = await person(A, "manager", A.b2);
  FO = await person(A, "fo_cashier", A.b1); DOC = await person(A, "doctor", A.b1); FIN = await person(A, "finance"); ADM = await person(A, "admin_pusat"); DPO = await person(A, "admin_pusat");
  await h.admin.query(`insert into staff_duties (tenant_id, staff_id, duty, assigned_by) values ($1, $2, 'data_protection', $3)`, [A.tenantId, DPO.staffId, OWN.staffId]);
  BOWN = await person(B, "owner"); BCS = await person(B, "central_cs");
  const g = mockWabaGraphPort();
  const { wabaId } = await as(OWN, (db) => startWabaSignup(db, key(), { onboardingChannel: "cloud_api" }));
  await as(OWN, (db) => completeWabaSignup(db, wabaId, "code-verified", { port: g }));
  PN = `8${String(Date.now()).slice(-9)}`;
  await as(OWN, (db) => addWaNumber(db, key(), wabaId, { branchId: A.b1, phoneNumber: "+6281299990002", phoneNumberId: PN }, { port: g }));
  META = (await h.admin.query(`select meta_waba_id from waba_accounts where id = $1`, [wabaId])).rows[0].meta_waba_id as string;
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("clearing a person who never became a patient (ACCESS-12, ACCESS-13)", () => {
  it("clears the lead and the chat of the number together, keeps source, dates and counts, and writes the report", async () => {
    const wa = "6281300000001";
    const chat = await inbound(wa, "Halo, berapa harga laser?");
    await inbound(wa, "Tolong hapus data saya");
    await sendInboxMessage((fn) => as(FO, fn), key(), chat, { kind: "text", body: "Baik, kami proses" }, { port: mockInboxPort() });
    const fromChat = await lead(undefined, chat);
    const typed = await lead(`+${wa}`);
    const k = key();
    const id = await ask(CS, { conversationId: chat }, "erase", k);
    expect(await ask(CS, { conversationId: chat }, "erase", k)).toBe(id); // double click
    expect(await ask(FO, { conversationId: chat })).toBe(id); // a second person: the same open request
    const d = await as(OWN, (db) => contactRequest(db, id));
    const told = (await h.admin.query(`select type, recipient_role, recipient_staff_id from notifications where subject_id = $1 order by recipient_role nulls last`, [id])).rows;
    expect(told).toEqual([{ type: "contact_request_new", recipient_role: "owner", recipient_staff_id: null }, { type: "contact_request_new", recipient_role: null, recipient_staff_id: DPO.staffId }]);
    expect(d).toMatchObject({ state: "open", source: "chat", phone: `+${wa}`, blocked: null, now_leads: 2, now_conversations: 1 });
    expect(new Date(d.due_at).getTime() - new Date(d.asked_at).getTime()).toBe(72 * 3_600_000);
    const events = (await h.admin.query(`select count(*)::int as n from lead_events where lead_id = any($1)`, [[fromChat, typed]])).rows[0].n;
    const k2 = key();
    expect(await as(DPO, (db) => decideContact(db, k2, id, CLEAR))).toBe("cleared");
    expect(await as(DPO, (db) => decideContact(db, k2, id, CLEAR))).toBe("cleared"); // double click replays
    expect(await why(as(DPO, (db) => decideContact(db, key(), id, CLEAR)))).toBe("ERR_VERSION_CONFLICT:already_decided");

    const leads = (await h.admin.query(`select * from leads where id = any($1)`, [[fromChat, typed]])).rows;
    for (const l of leads) expect(l).toMatchObject({ contact_name_enc: null, contact_name_dek_ref: null, contact_phone: null, lost_note: null, stage: "lost", lost_reason: "minta_dihapus", clearing_id: id });
    expect(leads.map((l) => l.source).sort()).toEqual(["instagram", "whatsapp"]);
    expect((await h.admin.query(`select count(*)::int as n from lead_events where lead_id = any($1)`, [[fromChat, typed]])).rows[0].n).toBe(events + 2);
    expect((await h.admin.query(`select contact_wa_id, contact_name_enc, state from conversations where id = $1`, [chat])).rows[0]).toEqual({ contact_wa_id: null, contact_name_enc: null, state: "closed" });
    const ms = (await h.admin.query(`select body_enc, media_meta_id, provider_message_id, id, created_at from messages where conversation_id = $1`, [chat])).rows;
    expect(ms.length).toBe(3);
    for (const m of ms) expect([m.body_enc, m.media_meta_id, m.provider_message_id === null || MARK.test(m.provider_message_id)]).toEqual([null, null, true]);
    const rs = (await h.admin.query(`select raw_payload_enc, provider_event_id, id from meta_webhook_receipts where clearing_id = $1`, [id])).rows;
    expect(rs.length).toBeGreaterThanOrEqual(2);
    for (const r of rs) expect([r.raw_payload_enc, MARK.test(r.provider_event_id)]).toEqual([null, true]);
    const rep = await report(id);
    expect(rep).toMatchObject({ state: "cleared", lead_count: 2, conversation_count: 1, message_count: ms.length, receipt_count: rs.length, checked_method: "message_from_number", told_channel: "whatsapp", decided_by: DPO.staffId });
    expect(JSON.stringify(rep)).not.toContain(wa);
    expect((await h.admin.query(`select reason_code from audit_events where object_id = $1 order by seq`, [id])).rows.map((r) => r.reason_code)).toEqual(["contact_clearing_requested", "contact_cleared"]);

    // The screens still open it, without the person.
    expect((await as(CS, (db) => leadGet(db, typed))).lead).toMatchObject({ contact_phone: null, contact_name: null, stage: "lost", lost_reason: "minta_dihapus" });
    expect((await as(CS, (db) => inboxThread(db, chat))).conversation).toMatchObject({ contact_wa_id: null, contact_name: null, state: "closed" });
    expect((await as(CS, (db) => inboxList(db, "closed"))).conversations.find((c) => c.id === chat)).toMatchObject({ contact_wa_id: null });
    expect(await why(sendInboxMessage((fn) => as(FO, fn), key(), chat, { kind: "text", body: "Halo" }, { port: mockInboxPort() }))).toBe("ERR_VERSION_CONFLICT:contact_cleared");
    // Nothing is written to it again; the same number that writes later is a new chat.
    expect(await why(as(CS, (db) => updateConversation(db, chat, { action: "reopen" })))).toBe("ERR_VERSION_CONFLICT:contact_cleared");
    expect(await why(as(CS, (db) => setLeadStage(db, key(), typed, { to: "new" })))).toBe("ERR_VERSION_CONFLICT:contact_cleared");
    expect(await why(ask(CS, { conversationId: chat }))).toBe("ERR_VERSION_CONFLICT:contact_cleared");
    // The mark: asked before a lead with that number is typed in.
    expect([await as(CS, (db) => askedToBeRemoved(db, `+${wa}`)), await as(CS, (db) => askedToBeRemoved(db, "+6281300000099"))]).toEqual([true, false]);
    expect(await as(BCS, (db) => askedToBeRemoved(db, `+${wa}`))).toBe(false);
    expect(await inbound(wa, "Halo lagi")).not.toBe(chat);
  });

  it("a patient is never cleared here: linked chat, linked lead or the number of a registered patient", async () => {
    const wa = "6281300000002";
    const chat = await inbound(wa, "Halo");
    const before = await ask(CS, { conversationId: chat });
    const pt = await mkPatient(A, `+${wa}`, FO);
    expect(await why(ask(CS, { leadId: await lead(`+${wa}`) }))).toBe("ERR_VERSION_CONFLICT:contact_is_patient");
    expect((await as(OWN, (db) => contactRequest(db, before))).blocked).toBe("patient");
    expect(await why(as(OWN, (db) => decideContact(db, key(), before, CLEAR)))).toBe("ERR_VERSION_CONFLICT:contact_is_patient");
    await as(CS, (db) => updateConversation(db, chat, { action: "match", patientId: pt, reason: "nomor_baru" }));
    expect(await why(as(OWN, (db) => decideContact(db, key(), before, CLEAR)))).toBe("ERR_VERSION_CONFLICT:contact_is_patient");
    expect((await h.admin.query(`select count(*)::int as n from messages where conversation_id = $1 and body_enc is not null`, [chat])).rows[0].n).toBe(1);
  });

  it("an open complaint, an unstated payment proof and a missing check hold it; held and declined are told with a reason", async () => {
    const wa = "6281300000003";
    const chat = await inbound(wa, "Saya sudah transfer DP");
    const id = await ask(BC, { conversationId: chat });
    const m = (await h.admin.query(`select id, branch_id from messages join (select id as c, branch_id from conversations) c on c.c = conversation_id where conversation_id = $1`, [chat])).rows[0];
    const pt = await mkPatient(A, "+6281300000333", FO);
    const task = (await h.admin.query(`insert into complaint_tasks (tenant_id, branch_id, patient_id, kind, source, category, summary, due_at, flagged_by, flagged_as, message_id)
      values ($1, $2, $3, 'layanan', 'message', 'tagihan', 'Keluhan sintetis', now() + interval '1 day', $4, 'central_cs', $5) returning id`, [A.tenantId, A.b1, pt, CS.staffId, m.id])).rows[0].id;
    expect(await why(as(OWN, (db) => decideContact(db, key(), id, CLEAR)))).toBe("ERR_VERSION_CONFLICT:contact_complaint");
    expect(await as(OWN, (db) => decideContact(db, key(), id, { state: "held", reason: "complaint", told: "phone" }))).toBe("held");
    await h.admin.query(`alter table complaint_tasks disable trigger complaint_tasks_guard`);
    await h.admin.query(`update complaint_tasks set state = 'resolved', assigned_to = $2, assigned_as = 'manager', resolved_at = now(), resolved_by = $2, resolved_as = 'manager', resolution_outcome = 'penjelasan', resolution_note = 'Selesai' where id = $1`, [task, MGR.staffId]);
    await h.admin.query(`alter table complaint_tasks enable always trigger complaint_tasks_guard`);
    expect(await why(as(OWN, (db) => decideContact(db, key(), id, { ...CLEAR, nothingOpen: false })))).toBe("ERR_INVALID_INPUT:nothing_open");
    expect(await why(as(OWN, (db) => decideContact(db, key(), id, { ...CLEAR, method: "" })))).toBe("ERR_INVALID_INPUT:method");
    expect(await why(as(OWN, (db) => decideContact(db, key(), id, { ...CLEAR, told: "" })))).toBe("ERR_INVALID_INPUT:told");
    expect(await why(as(OWN, (db) => decideContact(db, key(), id, { state: "declined", reason: "payment", told: "phone" })))).toBe("ERR_INVALID_INPUT:reason");
    expect(await as(OWN, (db) => decideContact(db, key(), id, CLEAR))).toBe("cleared"); // held can be cleared once settled
    const other = await ask(CS, { leadId: await lead("+6281300000004") });
    expect(await as(OWN, (db) => decideContact(db, key(), other, { state: "declined", reason: "not_owner", told: "phone" }))).toBe("declined");
    expect((await h.admin.query(`select contact_phone from leads l join contact_clearings k on k.lead_id = l.id where k.id = $1`, [other])).rows[0].contact_phone).toBe("+6281300000004");
  });

  it("a reply that is just going out holds it, and the number of a patient typed on the chat's lead refuses it", async () => {
    const wa = "6281300000021";
    const chat = await inbound(wa, "Tolong hapus data saya");
    const id = await ask(CS, { conversationId: chat });
    const m = (await h.admin.query(`insert into messages (tenant_id, conversation_id, direction, kind, body_enc, body_dek_ref, status, author_staff_id, author_as)
      values ($1, $2, 'out', 'text', 'v1.1.aa.bb.cc', 'dek:v1', 'queued', $3, 'central_cs') returning id`, [A.tenantId, chat, CS.staffId])).rows[0].id;
    expect((await as(OWN, (db) => contactRequest(db, id))).blocked).toBe("processing");
    expect(await why(as(OWN, (db) => decideContact(db, key(), id, CLEAR)))).toBe("ERR_VERSION_CONFLICT:contact_processing");
    await h.admin.query(`update messages set status = 'failed', failed_at = now() where id = $1`, [m]);
    await mkPatient(A, "+6281300000022", FO);
    await lead("+6281300000022", chat); // the chat's own number is nobody's, the typed one is a patient's
    expect(await why(as(OWN, (db) => decideContact(db, key(), id, CLEAR)))).toBe("ERR_VERSION_CONFLICT:contact_is_patient");
  });

  it("a known number is never cleared without its mark", async () => {
    const id = await ask(CS, { leadId: await lead("+6281300000023") });
    const p = { state: "cleared", method: "call_back", told: "phone", nothing_open: true };
    for (const phone_mark of [null, "", "x"]) {
      expect((await as(OWN, (db) => db.query(`select contact_clearing_decide($1, $2::jsonb)`, [id, JSON.stringify({ ...p, phone_mark })])).then(() => "ok", (e) => e.message)), String(phone_mark)).toBe("ERR_INVALID_INPUT: phone_mark");
    }
  });

 it("a repeated delivery and a late status of a cleared chat bring nothing of the person back", async () => {
    const wa = "6281300000026";
    const send = async (e: object) => { const b = JSON.stringify(e); await receiveMetaWebhook(app, b, signMeta(mockMetaAppSecret()!, b)); };
    const m = { id: `wamid.RED${Date.now()}`, from: wa, name: "Budi Sintetis", text: "Hapus data saya", at: Math.floor(Date.now() / 1000) };
    const meta = { wabaId: META, phoneNumberId: PN };
    await send(inboundText(meta, m));
    const chat = (await h.admin.query(`select id from conversations where contact_wa_id = $1`, [wa])).rows[0].id as string;
    const out = await sendInboxMessage((fn) => as(FO, fn), key(), chat, { kind: "text", body: "Baik" }, { port: mockInboxPort() });
    const wamid = (await h.admin.query(`select provider_message_id from messages where id = $1`, [out.messageId])).rows[0].provider_message_id as string;
    const id = await ask(CS, { conversationId: chat });
    await as(OWN, (db) => decideContact(db, key(), id, CLEAR));
    await send(inboundText(meta, m));
    await send(statusEvent(meta, { id: wamid, status: "read", to: wa, at: Math.floor(Date.now() / 1000) }));
    expect((await h.admin.query(`select 1 from conversations where contact_wa_id = $1`, [wa])).rowCount).toBe(0);
    const late = (await h.admin.query(`select kind, state, raw_payload_enc, target_message_id, provider_event_id from meta_webhook_receipts where tenant_id = $1 and clearing_id is null order by received_at desc, id desc limit 2`, [A.tenantId])).rows;
    expect(late.map((r) => [r.kind, r.state, r.raw_payload_enc, r.target_message_id, MARK.test(r.provider_event_id)]).sort()).toEqual([["message", "duplicate", null, null, true], ["status", "duplicate", null, null, true]]);
  });

  it("a second request for the same person ends too, after the first one cleared everything", async () => {
    const wa = "6281300000024";
    const chat = await inbound(wa, "Halo");
    const a = await ask(CS, { conversationId: chat });
    const byLead = await lead(`+${wa}`);
    expect(await ask(CS, { leadId: byLead })).toBe(a); // one person, one open request, whichever way it was asked (r-access)
    // two requests from before that rule
    const b = (await h.admin.query(`insert into contact_clearings (tenant_id, branch_id, kind, lead_id, asked_at, due_at, created_by, created_as)
      values ($1, null, 'erase', $2, now(), now() + interval '72 hours', $3, 'central_cs') returning id`, [A.tenantId, byLead, CS.staffId])).rows[0].id as string;
    expect(await as(OWN, (db) => decideContact(db, key(), a, CLEAR))).toBe("cleared");
    expect(await as(OWN, (db) => contactRequest(db, b))).toMatchObject({ phone: null, blocked: null, now_leads: 0 });
    expect(await as(OWN, (db) => decideContact(db, key(), b, CLEAR))).toBe("cleared");
    expect(await report(b)).toMatchObject({ lead_count: 0, message_count: 0, phone_mark: null });
  });

  it("two officers at once clear once", async () => {
    const id = await ask(CS, { leadId: await lead("+6281300000025") });
    const r = await Promise.all([OWN, DPO].map((p) => why(as(p, (db) => decideContact(db, key(), id, CLEAR)))));
    expect(r.sort()).toEqual(["ERR_VERSION_CONFLICT:already_decided", "ok"]);
  });

  it("a question about data goes to the officer and is closed as answered, never as cleared (ACCESS-30)", async () => {
    const chat = await inbound("6281300000005", "Siapa yang melihat data saya?");
    const id = await ask(FO, { conversationId: chat }, "question");
    expect(await why(as(OWN, (db) => decideContact(db, key(), id, CLEAR)))).toBe("ERR_INVALID_INPUT:decision");
    expect(await as(OWN, (db) => decideContact(db, key(), id, { state: "answered", told: "whatsapp" }))).toBe("answered");
    expect((await as(OWN, contactRequests)).find((r) => r.id === id)).toMatchObject({ kind: "question", state: "answered" });
  });

  it("refuses the wrong role, branch and clinic, and direct writes", async () => {
    const chat = await inbound("6281300000006", "Halo");
    const l = await lead("+6281300000006");
    for (const p of [DOC, FIN, ADM]) expect(await why(ask(p, { conversationId: chat })), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(ask(FO, { leadId: l }))).toMatch(/^ERR_NOT_FOUND/); // front office has no leads
    expect(await why(ask(MGR2, { conversationId: chat }))).toMatch(/^ERR_NOT_FOUND/); // another branch
    expect(await why(ask(BCS, { conversationId: chat }))).toMatch(/^ERR_NOT_FOUND/); // another clinic
    const id = await ask(MGR, { conversationId: chat });
    for (const p of [CS, MGR, FO, BC, FIN, ADM]) {
      expect(await why(as(p, contactRequests)), p.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(p, (db) => decideContact(db, key(), id, { state: "declined", reason: "withdrawn", told: "phone" }))), p.role).toMatch(/^ERR_FORBIDDEN/);
    }
    expect(await why(as(BOWN, (db) => contactRequest(db, id)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BOWN, (db) => decideContact(db, key(), id, { state: "declined", reason: "withdrawn", told: "phone" })))).toMatch(/^ERR_NOT_FOUND/);
    expect(await as(BOWN, contactRequests)).toEqual([]);
    expect(await why(as(OWN, (db) => db.query(`select * from contact_clearings`)))).toBe("raw:42501");
    // Even the table owner cannot empty a row without its report, or change a report.
    expect(await raw(`update messages set body_enc = null, body_dek_ref = null, clearing_id = $2 where conversation_id = $1`, [chat, id])).toBe("raw:42501");
    expect(await raw(`update leads set contact_phone = null, clearing_id = $2 where id = $1`, [l, id])).toBe("raw:42501");
    expect(await raw(`update contact_clearings set due_at = now() where id = $1`, [id])).toBe("raw:42501");
    expect(await raw(`delete from contact_clearings where id = $1`, [id])).toBe("raw:42501");
  });
});

// 0264: a draft that is switched off. The rule rows of this file live in its own throwaway database.
describe("clearing by time (ACCESS-12, -13, 0264)", () => {
  const due = (p: P) => as(p, (db) => dueContacts(db));
  const DONE = { told: "phone", nothingOpen: true };
  const expire = (p: P, c: { leadId?: string; conversationId?: string }, x: Partial<typeof DONE> = {}, k = key()) => as(p, (db) => clearExpired(db, k, { ...c, ...DONE, ...x }));
  const rule = (kind: string, months: number | null, startsOn: string) =>
    h.admin.query(`insert into data_clearing_rules (kind, months, starts_on, note) values ($1, $2, $3, 'Uji sintetis, bukan jawaban penasihat hukum')`, [kind, months, startsOn]);
  const wib = (days: number) => new Date(Date.now() + 7 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
  // Everything about these rows happened `months` earlier.
  async function age(months: number, r: { lead?: string; chat?: string }) {
    const t: [string, string, string, string | undefined][] = [
      ["conversations", "id", "created_at = created_at - i, last_inbound_at = last_inbound_at - i, last_outbound_at = last_outbound_at - i, window_expires_at = window_expires_at - i, updated_at = updated_at - i", r.chat],
      ["leads", "id", "created_at = created_at - i, updated_at = updated_at - i", r.lead], ["lead_events", "lead_id", "created_at = created_at - i", r.lead]];
    for (const [table, col, set, id] of t) {
      if (!id) continue;
      await h.admin.query(`alter table ${table} disable trigger user`);
      await h.admin.query(`update ${table} set ${set.replaceAll("- i", `- interval '${months} months'`)} where ${col} = $1`, [id]);
      await h.admin.query(`alter table ${table} enable trigger user`);
      for (const g of (await h.admin.query(`select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal`, [table])).rows) await h.admin.query(`alter table ${table} enable always trigger ${g.tgname}`);
    }
  }
  let old: string; let oldLead: string; let recent: string;

  it("switched off: the officers see who is past 24 months, and nobody can be cleared", async () => {
    expect((await h.admin.query(`select count(*)::int as n from data_clearing_rules`)).rows[0].n).toBe(0); // how it ships
    old = await inbound("6281300000071", "Berapa harga facial?");
    const onChat = await lead("+6281300000071");
    oldLead = await lead("+6281300000072");
    recent = await inbound("6281300000073", "Halo");
    await age(25, { chat: old, lead: onChat }); await age(30, { lead: oldLead }); await age(23, { chat: recent });
    const d = await due(OWN);
    expect([d.active, d.months]).toEqual([false, 24]);
    expect(d.rows.map((r) => [r.conversation_id, r.lead_id, r.leads, r.conversations, r.messages, r.blocked])).toEqual([[null, oldLead, 1, 0, 0, null], [old, null, 1, 1, 1, null]]); // the oldest first
    expect(JSON.stringify(d)).not.toMatch(/62813|Budi/);
    expect((await due(DPO)).rows).toHaveLength(2);
    expect(await why(expire(OWN, { conversationId: old }))).toBe("ERR_GATE_CLOSED:clearing_off");
    await rule("contact", 24, wib(3)); // starts in three days
    expect(await why(expire(OWN, { conversationId: old }))).toBe("ERR_GATE_CLOSED:clearing_off");
    expect((await h.admin.query(`select count(*)::int as n from contact_clearings where kind = 'expired'`)).rows[0].n).toBe(0);
  });

  it("with a rule in force one officer clears one person after the check; the report says when the last contact was and leaves no do-not-contact mark", async () => {
    await rule("contact", 24, wib(-1));
    expect((await due(OWN)).active).toBe(true);
    expect(await why(expire(OWN, { conversationId: old }, { nothingOpen: false }))).toBe("ERR_INVALID_INPUT:nothing_open");
    expect(await why(expire(OWN, { conversationId: old }, { told: "" }))).toBe("ERR_INVALID_INPUT:told");
    expect(await why(expire(OWN, { conversationId: recent }))).toBe("ERR_VERSION_CONFLICT:contact_recent");
    const k = key();
    const id = await expire(DPO, { conversationId: old }, {}, k);
    expect(await expire(DPO, { conversationId: old }, {}, k)).toBe(id); // double click
    expect(await why(expire(OWN, { conversationId: old }))).toBe("ERR_VERSION_CONFLICT:contact_cleared");
    const rep = await report(id);
    expect(rep).toMatchObject({ kind: "expired", state: "cleared", lead_count: 1, conversation_count: 1, message_count: 1, told_channel: "phone", checked_method: null, phone_mark: null, decided_by: DPO.staffId });
    expect(rep.last_contact_at.getTime()).toBeLessThan(Date.now() - 24 * 30 * 86_400_000);
    expect((await h.admin.query(`select contact_wa_id, contact_name_enc, state from conversations where id = $1`, [old])).rows[0]).toEqual({ contact_wa_id: null, contact_name_enc: null, state: "closed" });
    expect((await h.admin.query(`select body_enc from messages where conversation_id = $1`, [old])).rows).toEqual([{ body_enc: null }]);
    expect((await h.admin.query(`select contact_phone, stage, lost_reason from leads where clearing_id = $1`, [id])).rows).toEqual([{ contact_phone: null, stage: "lost", lost_reason: "tidak_merespons" }]);
    expect((await h.admin.query(`select reason_code from audit_events where object_id = $1`, [id])).rows).toEqual([{ reason_code: "contact_expired" }]);
    expect(await as(CS, (db) => askedToBeRemoved(db, "+6281300000071"))).toBe(false);
    expect((await as(OWN, contactRequests)).find((r) => r.id === id)).toMatchObject({ kind: "expired", state: "cleared" });
    expect((await due(OWN)).rows.map((r) => r.lead_id)).toEqual([oldLead]);
  });

  it("a request that is not answered, an open complaint or a patient holds it; a new message ends it", async () => {
    const asked = await ask(CS, { leadId: oldLead });
    expect((await due(OWN)).rows).toMatchObject([{ lead_id: oldLead, blocked: "asked" }]);
    expect(await why(expire(OWN, { leadId: oldLead }))).toBe("ERR_VERSION_CONFLICT:contact_asked");
    await as(OWN, (db) => decideContact(db, key(), asked, { state: "declined", reason: "withdrawn", told: "phone" }));
    expect(await why(Promise.all([expire(OWN, { leadId: oldLead }), expire(DPO, { leadId: oldLead })]))).toBe("ERR_VERSION_CONFLICT:contact_cleared"); // two officers at once
    expect((await h.admin.query(`select count(*)::int as n from contact_clearings where lead_id = $1 and kind = 'expired'`, [oldLead])).rows[0].n).toBe(1);

    const chat = await inbound("6281300000074", "Saya mau komplain");
    await age(26, { chat });
    const m = (await h.admin.query(`select id from messages where conversation_id = $1`, [chat])).rows[0].id;
    await h.admin.query(`insert into complaint_tasks (tenant_id, branch_id, patient_id, kind, source, category, summary, due_at, flagged_by, flagged_as, message_id)
      values ($1, $2, $3, 'layanan', 'message', 'tagihan', 'Keluhan sintetis', now() + interval '1 day', $4, 'central_cs', $5)`, [A.tenantId, A.b1, await mkPatient(A, "+6281300000744", FO), CS.staffId, m]);
    expect((await due(OWN)).rows).toMatchObject([{ conversation_id: chat, blocked: "complaint" }]);
    expect(await why(expire(OWN, { conversationId: chat }))).toBe("ERR_VERSION_CONFLICT:contact_complaint");

    const back = await inbound("6281300000075", "Halo");
    const reg = await inbound("6281300000076", "Halo");
    await age(26, { chat: back }); await age(26, { chat: reg });
    await mkPatient(A, "+6281300000076", FO);
    await inbound("6281300000075", "Halo lagi");
    expect((await due(OWN)).rows.map((r) => r.conversation_id)).toEqual([chat]);
    expect(await why(expire(OWN, { conversationId: back }))).toBe("ERR_VERSION_CONFLICT:contact_recent");
    expect(await why(expire(OWN, { conversationId: reg }))).toBe("ERR_VERSION_CONFLICT:contact_is_patient");
  });

  it("the officer who must tell the person first gets the number of that one person, nobody else does, and never of who is not due", async () => {
    const chat = await inbound("6281300000081", "Halo");
    const fresh = await inbound("6281300000082", "Halo");
    await age(26, { chat });
    const phone = (p: P, c: { lead_id?: string; conversation_id?: string }) => as(p, (db) => duePhone(db, { lead_id: null, conversation_id: null, ...c }));
    expect([await phone(OWN, { conversation_id: chat }), await phone(DPO, { conversation_id: chat })]).toEqual(["+6281300000081", "+6281300000081"]);
    expect(await phone(OWN, { conversation_id: fresh })).toBeNull();
    expect(await phone(BOWN, { conversation_id: chat })).toBeNull();
    for (const p of [CS, MGR, FO, BC, FIN, ADM, DOC]) expect(await why(phone(p, { conversation_id: chat })), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(phone(OWN, {}))).toBe("ERR_INVALID_INPUT:clearing");
    await mkPatient(A, "+6281300000081", FO); // registered since then
    expect(await phone(OWN, { conversation_id: chat })).toBeNull();
  });

  it("a lead whose chat goes on is not cleared by another number that was typed on it", async () => {
    const chat = await inbound("6281300000083", "Halo");
    const onChat = await lead("+6281300000084", chat); // the chat's lead, with the number of the office written on it
    await as(CS, (db) => setLeadStage(db, key(), onChat, { to: "lost", reason: "tidak_merespons" } as never));
    const other = await lead("+6281300000084");
    await age(26, { lead: onChat }); await age(26, { lead: other });
    expect((await due(OWN)).rows.map((r) => r.lead_id)).not.toContain(other);
    expect(await why(expire(OWN, { leadId: other }))).toBe("ERR_VERSION_CONFLICT:contact_recent");
    expect((await h.admin.query(`select contact_phone from leads where id = $1`, [onChat])).rows[0].contact_phone).toBe("+6281300000084");
  });

  it("refuses the wrong role and another clinic; nobody of the app reads or writes the rules, and a rule row is never changed", async () => {
    const chat = await inbound("6281300000077", "Halo");
    await age(26, { chat });
    for (const p of [CS, MGR, FO, BC, FIN, ADM, DOC]) {
      expect(await why(due(p)), p.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(expire(p, { conversationId: chat })), p.role).toMatch(/^ERR_FORBIDDEN/);
    }
    expect((await due(BOWN)).rows).toEqual([]);
    expect(await why(expire(BOWN, { conversationId: chat }))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(expire(OWN, {}))).toBe("ERR_INVALID_INPUT:clearing");
    expect(await why(as(OWN, (db) => db.query(`select * from data_clearing_rules`)))).toBe("raw:42501");
    expect(await why(as(OWN, (db) => db.query(`insert into data_clearing_rules (kind, months, starts_on, note) values ('contact', 1, current_date, 'Coba menulis sendiri')`)))).toBe("raw:42501");
    expect(await raw(`update data_clearing_rules set months = 1`)).toBe("raw:42501");
    expect(await raw(`delete from data_clearing_rules`)).toBe("raw:42501");
    await rule("contact", null, wib(0)); // off again from today
    expect(await why(expire(OWN, { conversationId: chat }))).toBe("ERR_GATE_CLOSED:clearing_off");
    expect(await as(OWN, (db) => duePhone(db, { lead_id: null, conversation_id: chat }))).toBeNull(); // off: nobody needs the number
  });
});

describe("repairs after the outside review (r-access)", () => {
  it("a hold counts for the person: not passed by a request from the lead, nor by one that was open before", async () => {
    const wa = "6281300000091";
    const chat = await inbound(wa, "Tolong hapus data saya");
    const byLead = await lead(`+${wa}`);
    const a = await ask(CS, { conversationId: chat });
    const b = (await h.admin.query(`insert into contact_clearings (tenant_id, branch_id, kind, lead_id, asked_at, due_at, created_by, created_as)
      values ($1, null, 'erase', $2, now() - interval '1 hour', now() + interval '71 hours', $3, 'central_cs') returning id`, [A.tenantId, byLead, CS.staffId])).rows[0].id as string;
    expect(await as(OWN, (db) => decideContact(db, key(), a, { state: "held", reason: "payment", told: "phone" }))).toBe("held");
    expect(await ask(CS, { leadId: byLead })).toBe(a);
    expect(await why(as(DPO, (db) => decideContact(db, key(), b, CLEAR)))).toBe("ERR_VERSION_CONFLICT:contact_held");
    expect((await h.admin.query(`select contact_wa_id from conversations where id = $1`, [chat])).rows[0].contact_wa_id).toBe(wa);
    expect(await as(OWN, (db) => decideContact(db, key(), a, CLEAR))).toBe("cleared");
  });

  it("an answer that was typed before a colleague's hold does not overwrite it", async () => {
    const id = await ask(CS, { leadId: await lead("+6281300000092") });
    const seen = seenOf(await as(DPO, (db) => contactRequest(db, id)));
    await as(OWN, (db) => decideContact(db, key(), id, { state: "held", reason: "dispute", told: "phone" }, seen));
    for (const d of [CLEAR, { state: "declined", reason: "withdrawn", told: "phone" }] as const) expect(await why(as(DPO, (db) => decideContact(db, key(), id, d, seen)))).toBe("ERR_VERSION_CONFLICT:answered_meanwhile");
    expect(await report(id)).toMatchObject({ state: "held", reason_code: "dispute" });
    const now = seenOf(await as(DPO, (db) => contactRequest(db, id)));
    expect(await as(DPO, (db) => decideContact(db, key(), id, CLEAR, now))).toBe("cleared");
  });

  it("a delivery with two people keeps in each receipt only its own person", async () => {
    const [one, two] = ["6281300000093", "6281300000094"];
    const at = Math.floor(Date.now() / 1000);
    const ids = [`wamid.BATCH${Date.now()}A`, `wamid.BATCH${Date.now()}B`];
    const body = JSON.stringify(batch(...[one, two].map((from, i) => inboundText({ wabaId: META, phoneNumberId: PN }, { id: ids[i], from, name: `Orang ${i}`, text: `Rahasia ${i}`, at }))));
    expect((await receiveMetaWebhook(app, body, signMeta(mockMetaAppSecret()!, body))).outcomes).toEqual(["processed", "processed"]);
    const ring = kekRing()!;
    const kept = await as(OWN, async (db) => {
      const keys = (await tenantKeys(db, A.tenantId))!;
      return Promise.all(ids.map(async (id) => decryptField(ring, keys, "message.webhook_raw", (await h.admin.query(`select raw_payload_enc r from meta_webhook_receipts where provider_event_id = $1`, [id])).rows[0].r as string)));
    });
    for (const [i, own, other] of [[0, one, two], [1, two, one]] as const) {
      expect(kept[i]).toContain(own); expect(kept[i]).toContain(`Rahasia ${i}`); expect(kept[i]).toContain(ids[i]);
      expect(kept[i]).not.toContain(other); expect(kept[i]).not.toContain(`Rahasia ${1 - i}`); expect(kept[i]).not.toContain(`Orang ${1 - i}`);
      expect(parseMetaWebhook(kept[i], Buffer.alloc(32, 1))).toMatchObject([{ kind: "message", providerEventId: ids[i], contactWaId: own }]);
    }
  });
});
