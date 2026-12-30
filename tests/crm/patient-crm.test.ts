// Wave 70 lane patient-crm (PLAN 4, 21, 22, 23; HYG-AUDIT-106; migration 0202), through the page actions and loaders on a real database: the
// unanswered chats first with a count that equals the rows; a lead from a chat keeps branch and source; a complaint from a message, a low survey
// score or a patient without a visit, never with a filled-in triage and never with the chat text; a lead to a booking in one transaction; patient
// search by name, phone, No. RM and tagihan with the text in no log; the Paket & Saldo search as a POST. Each with its other-tenant and
// other-branch negative. Synthetic data (MIG-2); no network (DEC-082). The recall rule of PLAN 23 is in tests/treatment/recall.test.ts.
import { createHash } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { meet } from "../support/held";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({ CONTEXT_COOKIE: "clinic_context", requestContext: async () => io.rc, appPool: async () => io.pool }));

const { APP_GROUP_ROLE, withTenantContext } = await import("../../src/db/rls/context");
const { openAppPool } = await import("../../src/db/rls/pool");
const { CommandError } = await import("../../src/lib/command");
const { setKekRingForTests } = await import("../../src/lib/keys/runtime");
const { issueKasirInvoice, openKasirInvoice } = await import("../../src/modules/cashier/kasir/kasir");
const { publish } = await import("../../src/modules/catalog/catalog");
const { bookLead } = await import("../../src/modules/crm/leads/book");
const { createLead, updateLead, leadGet } = await import("../../src/modules/crm/leads/leads");
const { recordSurvey } = await import("../../src/modules/crm/surveys/surveys");
const { flagComplaint } = await import("../../src/modules/clinical/complaints/complaints");
const { saveItem } = await import("../../src/modules/inventory/stock");
const { flagMessage } = await import("../../src/modules/messaging/inbox/flag");
const { echoText, inboundText, statusEvent } = await import("../../src/modules/messaging/inbox/fixtures");
const { inboxList, receiveMetaWebhook, sendInboxMessage, syncTemplates, updateConversation } = await import("../../src/modules/messaging/inbox/inbox");
const { mockInboxPort, mockMetaAppSecret, signMeta } = await import("../../src/modules/messaging/inbox/mock");
const { enqueueOutbound, runOutboundDispatch } = await import("../../src/modules/messaging/outbound/outbound");
const { mockWabaGraphPort } = await import("../../src/modules/messaging/waba/mock");
const { addWaNumber, completeWabaSignup, startWabaSignup } = await import("../../src/modules/messaging/waba/waba");
const { setHours, setServices, upsertRoom } = await import("../../src/modules/org/branches/branches");
const { renderedContext, STALE_CONTEXT } = await import("../../src/modules/org/context/context");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { findPatients } = await import("../../src/modules/patients/search/search");
const { slots } = await import("../../src/modules/scheduling/booking/booking");
const { setWeek } = await import("../../src/modules/scheduling/rosters/rosters");
const { createHarness, testPool } = await import("../rls/harness");
const { patientSearchAction } = await import("../../src/components/patients/search-action");
const { chatLeadAction } = await import("../../src/app/(app)/pesan/lead-action");
const { laporAction } = await import("../../src/app/(app)/keluhan/lapor/actions");
const { loadThread } = await import("../../src/app/(app)/pesan/data");
const { loadFollowups } = await import("../../src/app/(app)/lead/data");
const { loadLapor } = await import("../../src/app/(app)/keluhan/lapor/data");
const { leadBookAction } = await import("../../src/app/(app)/lead/[id]/janji/actions");
const { loadJanji } = await import("../../src/app/(app)/lead/[id]/janji/data");
const { balanceSearchAction } = await import("../../src/app/(app)/kasir/paket-saldo/search-action");

process.env.DEPLOY_ENV = "local";

type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "auditor", "purchasing", "marketing", "central_cs"];
let h: Awaited<ReturnType<typeof createHarness>>;
let app: pg.Pool; let owner: pg.Pool;
let n = 0; let wseq = 0;
let A: T; let B: T;
let OWN: P; let CS: P; let BC: P; let MGR: P; let FO: P; let FO2: P; let DOC: P; let FH: P; let MKT: P; let AU: P; let PH: P; let BCS: P; let BFO: P; let THER: P;
let WA: { meta: string; pn: string; brand: string }; let WB: { meta: string; pn: string; brand: string };
let facial: { itemId: string; versionId: string }; let serum: string;
const logs: string[] = [];

const key = () => crypto.randomUUID();
const ctxOf = (p: P, branch = p.branch) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>, branch = p.branch) => withTenantContext(app, await ctxOf(p, branch), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const go = (x: Promise<unknown>) => x.then((r) => r, (e: Error) => e.message); // a redirect answers as its text
// Signs the page layer in as a person, and gives the fields a form rendered there posts.
async function signIn(p: P) {
  const c = await ctxOf(p);
  io.rc = { kind: "ok", active: { context: c, branches: [] } };
  return renderedContext(c);
}
async function form(p: P, fields: Record<string, string>) {
  const r = await signIn(p);
  const f = new FormData();
  f.set("ctx_t", r.t); f.set("ctx_r", r.r); f.set("ctx_b", r.b);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}
async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string, nm: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Uji') returning id`, [tenantId, c, nm])).rows[0].id as string;
  return { tenantId, b1: await br("PC1", "Kemang"), b2: await br("PC2", "Bintaro") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`pcrm${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf CRM ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branch };
}
async function patient(t: T, name: string, by: P, phone?: string, branch = t.b1) {
  const r = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation,
       education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'nik', 'v1.1.aa.bb.cc', $3, 'islam', 'Karyawan', 's1',
       'kawin', $4, $5, 'fo_cashier') returning id, mrn`, [t.tenantId, name, createHash("sha256").update(name + Math.random()).digest("base64url").slice(0, 43), branch, by.staffId])).rows[0];
  if (phone) await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t.tenantId, r.id, phone]);
  return r as { id: string; mrn: string };
}
async function waba(t: T, own: P) {
  const g = mockWabaGraphPort();
  const { wabaId } = await as(own, (db) => startWabaSignup(db, key(), { onboardingChannel: "cloud_api" }));
  await as(own, (db) => completeWabaSignup(db, wabaId, `code-verified${t === B ? "-2" : ""}`, { port: g }));
  const pn = `8${String(Date.now()).slice(-9)}${++wseq}`, brand = `7${String(Date.now()).slice(-9)}${++wseq}`;
  await as(own, (db) => addWaNumber(db, key(), wabaId, { branchId: t.b1, phoneNumber: `+62812${String(Date.now()).slice(-7)}${wseq}`, phoneNumberId: pn }, { port: g }));
  await as(own, (db) => addWaNumber(db, key(), wabaId, { branchId: null as never, phoneNumber: `+62813${String(Date.now()).slice(-7)}${wseq}`, phoneNumberId: brand }, { port: g }));
  return { meta: (await h.admin.query(`select meta_waba_id from waba_accounts where id = $1`, [wabaId])).rows[0].meta_waba_id as string, pn, brand };
}
// a signed recorded inbound message `agoMin` minutes old; answers its conversation and message
async function inbound(w: { meta: string; pn: string; brand: string }, from: string, text: string, agoMin = 0, brand = false) {
  const id = `wamid.PCRM${Date.now()}${++wseq}`;
  const raw = JSON.stringify(inboundText({ wabaId: w.meta, phoneNumberId: brand ? w.brand : w.pn }, { id, from, name: "Kontak Sintetis", text, at: Math.floor(Date.now() / 1000) - agoMin * 60 }));
  expect((await receiveMetaWebhook(app, raw, signMeta(mockMetaAppSecret()!, raw))).status).toBe(200);
  const m = (await h.admin.query(`select id, conversation_id from messages where provider_message_id = $1`, [id])).rows[0];
  return { message: m.id as string, conversation: m.conversation_id as string };
}
async function hook(event: unknown) {
  const raw = JSON.stringify(event);
  expect((await receiveMetaWebhook(app, raw, signMeta(mockMetaAppSecret()!, raw))).status).toBe(200);
}
// the row of one chat in Semua
const chat = async (id: string) => (await as(FO, (db) => inboxList(db, "all"))).conversations.find((c) => c.id === id)!;
const minutesAgo = (iso: string | null) => (iso ? Math.round((Date.now() - Date.parse(iso)) / 60_000) : null);
async function closedVisit(t: T, pt: string, by: P) {
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t.tenantId, t.b1, pt, by.staffId])).rows[0].id as string;
  await h.admin.query(`alter table visits disable trigger visits_guard`);
  try {
    await h.admin.query(`update visits set closed_at = clock_timestamp(), closed_by = $2 where id = $1`, [v, by.staffId]);
  } finally {
    await h.admin.query(`alter table visits enable always trigger visits_guard`);
  }
  return v;
}
const localDay = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + days * 86_400_000));
const task = async (id: string) => (await h.admin.query(`select * from complaint_tasks where id = $1`, [id])).rows[0];

beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 4)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  io.pool = app;
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Klinik CRM Sintetis");
  B = await tenant("PT Klinik Lain CRM Sintetis");
  OWN = await person(A, "owner"); CS = await person(A, "central_cs"); BC = await person(A, "bc"); MGR = await person(A, "manager"); FO = await person(A, "fo_cashier");
  FO2 = await person(A, "fo_cashier", A.b2); DOC = await person(A, "doctor"); FH = await person(A, "facility_head"); MKT = await person(A, "marketing"); AU = await person(A, "auditor");
  PH = await person(A, "pharmacist"); THER = await person(A, "therapist"); BCS = await person(B, "central_cs"); BFO = await person(B, "fo_cashier");
  const BOWN = await person(B, "owner");
  WA = await waba(A, OWN);
  WB = await waba(B, BOWN);
  const f = await as(OWN, (db) => publish(db, { kind: "service", code: "PC-FAC" }, {
    name: "Facial CRM", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "Indikasi", consent_template: "Templat persetujuan Facial CRM.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    resources: [{ kind: "room", code: "treatment" }],
  } as never, "Layanan baru"));
  if (f.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [f.approvalId]));
  facial = f;
  serum = (await as(OWN, (db) => publish(db, { kind: "product", code: "PC-SRM" }, { name: "Serum CRM", tax_category: "non_object", tax_basis: "Barang", normal_price: 250_000 } as never, "Produk"))).itemId;
  await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: serum, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  await as(OWN, (db) => setHours(db, A.b1, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "09:00", closes: "20:00" }))));
  await as(OWN, (db) => upsertRoom(db, A.b1, { name: "Tindakan CRM", kind: "treatment" }));
  await as(OWN, (db) => setServices(db, A.b1, [facial.itemId]));
  const d = new Date(`${localDay(8)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  const days = [0, 1, 2, 3, 4, 5, 6].map((i) => { const x = new Date(d); x.setUTCDate(x.getUTCDate() + i); return x.toISOString().slice(0, 10); });
  await as(OWN, (db) => setWeek(db, A.b1, days[0], [DOC.staffId], days.map((date) => ({ staffId: DOC.staffId, date, starts: "09:00", ends: "20:00", kind: "work" as const }))));
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await app?.end();
  await owner?.end();
  await h?.close();
});
beforeEach(() => {
  logs.length = 0;
  for (const m of ["log", "info", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logs.push(a.map((x) => (x instanceof Error ? x.stack : JSON.stringify(x))).join(" ")); });
});
afterEach(() => vi.restoreAllMocks());

describe("PLAN 4: unanswered chats first, with a count", () => {
  it("the longest wait is on top, the count equals the rows of the filter, an answered or closed chat leaves it", async () => {
    const late = await inbound(WA, "6281900000001", "halo", 5);
    const old = await inbound(WA, "6281900000002", "halo", 240);
    await inbound(WA, "6281900000002", "masih menunggu", 1); // a second message does not restart the wait
    const mid = await inbound(WA, "6281900000003", "halo", 60);
    const answered = await inbound(WA, "6281900000004", "halo", 300);
    await sendInboxMessage((fn) => as(FO, fn), key(), answered.conversation, { kind: "text", body: "Baik" }, { port: mockInboxPort() });
    const closed = await inbound(WA, "6281900000005", "halo", 600);
    await as(FO, (db) => updateConversation(db, closed.conversation, { action: "close" }));
    const r = await as(FO, (db) => inboxList(db, "unanswered"));
    expect(r.conversations.map((c) => c.id)).toEqual([old.conversation, mid.conversation, late.conversation]);
    expect(r.unanswered).toBe(3);
    expect(Math.round((Date.parse(r.now) - Date.parse(r.conversations[0].waiting_since!)) / 60_000)).toBe(240);
    // the whole list: the unanswered on top in the same order, the same count on every filter, the answered one below without a wait
    const all = await as(FO, (db) => inboxList(db, "all"));
    expect(all.unanswered).toBe(3);
    expect(all.conversations.slice(0, 3).map((c) => c.id)).toEqual([old.conversation, mid.conversation, late.conversation]);
    expect(all.conversations.find((c) => c.id === answered.conversation)).toMatchObject({ awaiting_reply: false, waiting_since: null });
    expect((await as(FO, (db) => inboxList(db, "closed"))).unanswered).toBe(3);
  });
  it("only a person answers: a template of the worker and a reply that failed leave the chat waiting; a staff reply and an echo of the Business app end the wait", async () => {
    await as(OWN, (db) => syncTemplates(db, { port: mockInboxPort() }));
    const phone = "6281900000006";
    const pt = await patient(A, "Pasien Minta Ubah Jadwal", FO, `+${phone}`);
    const c = await inbound(WA, phone, "tolong ubah jadwal", 60);
    const before = (await as(FO, (db) => inboxList(db, "unanswered"))).unanswered;
    const template = (await h.admin.query(`select id from wa_templates where tenant_id = $1 and name = 'pengingat_janji'`, [A.tenantId])).rows[0].id as string;
    await as(FO, (db) => enqueueOutbound(db, key(), { purpose: "care_reminder", patientId: pt.id, templateId: template, sourceKind: "appointment", sourceId: crypto.randomUUID() }));
    expect(await runOutboundDispatch(app, { port: mockInboxPort() })).toEqual({ sent: 1, failed: 0 });
    expect((await h.admin.query(`select count(*)::int n from messages where conversation_id = $1 and direction = 'out' and status = 'sent'`, [c.conversation])).rows[0].n).toBe(1);
    let r = await chat(c.conversation);
    expect([r.awaiting_reply, minutesAgo(r.waiting_since)]).toEqual([true, 60]);
    expect((await as(FO, (db) => inboxList(db, "unanswered"))).unanswered).toBe(before);
    // a staff reply ends the wait; when the provider reports it failed, the contact still waits
    await sendInboxMessage((fn) => as(FO, fn), key(), c.conversation, { kind: "text", body: "Baik, kami ubah" }, { port: mockInboxPort() });
    expect((await chat(c.conversation)).waiting_since).toBeNull();
    const sent = (await h.admin.query(`select provider_message_id p from messages where conversation_id = $1 and author_staff_id is not null`, [c.conversation])).rows[0].p as string;
    await hook(statusEvent({ wabaId: WA.meta, phoneNumberId: WA.pn }, { id: sent, status: "failed", to: phone, at: Math.floor(Date.now() / 1000) }));
    r = await chat(c.conversation);
    expect([r.awaiting_reply, minutesAgo(r.waiting_since)]).toEqual([true, 60]);
    await hook(echoText({ wabaId: WA.meta, phoneNumberId: WA.pn }, { id: `wamid.PCRMECHO${Date.now()}`, to: phone, text: "Sudah kami ubah", at: Math.floor(Date.now() / 1000) }));
    expect(await chat(c.conversation)).toMatchObject({ awaiting_reply: false, waiting_since: null });
  });
  it("the wait starts at the first message after the last answer, or after Tandai Selesai; a closed chat waits for nobody", async () => {
    const phone = "6281900000007";
    const c = await inbound(WA, phone, "halo", 300);
    await hook(echoText({ wabaId: WA.meta, phoneNumberId: WA.pn }, { id: `wamid.PCRMECHO2${Date.now()}`, to: phone, text: "Halo", at: Math.floor(Date.now() / 1000) - 200 * 60 }));
    await inbound(WA, phone, "satu lagi", 30);
    await inbound(WA, phone, "dan ini", 5);
    expect(minutesAgo((await chat(c.conversation)).waiting_since)).toBe(30);
    await as(FO, (db) => updateConversation(db, c.conversation, { action: "close" }));
    const closed = (await as(FO, (db) => inboxList(db, "closed"))).conversations.find((x) => x.id === c.conversation);
    expect(closed).toMatchObject({ awaiting_reply: false, waiting_since: null });
    // reopened by hand: it waits as before; written again later: a new wait
    await as(FO, (db) => updateConversation(db, c.conversation, { action: "reopen" }));
    expect(minutesAgo((await chat(c.conversation)).waiting_since)).toBe(30);
    await as(FO, (db) => updateConversation(db, c.conversation, { action: "close" }));
    await h.admin.query(`update conversations set closed_at = clock_timestamp() - interval '4 minutes' where id = $1`, [c.conversation]);
    await inbound(WA, phone, "saya kembali", 1);
    expect(minutesAgo((await chat(c.conversation)).waiting_since)).toBe(1);
    await as(FO, (db) => updateConversation(db, c.conversation, { action: "close" }));
  });
  it("the count follows what the reader may see: another branch and another tenant count nothing of it", async () => {
    await inbound(WB, "6281900000011", "halo klinik lain", 30);
    const mine = await as(CS, (db) => inboxList(db, "unanswered"));
    expect(mine.unanswered).toBe(mine.conversations.length);
    const other = await as(FO2, (db) => inboxList(db, "unanswered"));
    expect([other.unanswered, other.conversations.length]).toEqual([0, 0]);
    const b = await as(BCS, (db) => inboxList(db, "unanswered"));
    expect([b.unanswered, b.conversations.length]).toEqual([1, 1]);
    expect(await why(as(MKT, (db) => inboxList(db, "unanswered")))).toMatch(/^ERR_FORBIDDEN/);
  });
  it("Jadikan Lead: one press keeps the branch and the source WhatsApp; a second press finds the open lead; not from another branch or tenant", async () => {
    const c = await inbound(WA, "6281900000021", "mau tanya harga", 3);
    const answer = await go(chatLeadAction({}, await form(CS, { key: key(), conversation: c.conversation })));
    expect(answer).toMatch(/^redirect \/lead\/[0-9a-f-]{36}\?ok=created$/);
    const row = (await h.admin.query(`select branch_id, source, conversation_id, stage from leads where conversation_id = $1`, [c.conversation])).rows;
    expect(row).toEqual([{ branch_id: A.b1, source: "whatsapp", conversation_id: c.conversation, stage: "new" }]);
    expect(await go(chatLeadAction({ n: 4 }, await form(BC, { key: key(), conversation: c.conversation })))).toEqual({ error: expect.stringContaining("Sudah ada lead terbuka"), n: 5 });
    const d = await inbound(WA, "6281900000022", "halo", 3);
    for (const p of [BCS, await person(A, "manager", A.b2)]) expect(await go(chatLeadAction({ n: 0 }, await form(p, { key: key(), conversation: d.conversation })))).toEqual({ error: "Percakapan tidak ditemukan. Muat ulang halaman.", n: 1 });
    expect(await go(chatLeadAction({ n: 0 }, await form(FO, { key: key(), conversation: d.conversation })))).toEqual({ error: "Peran Anda tidak dapat membuat lead.", n: 1 });
    expect((await h.admin.query(`select 1 from leads where conversation_id = $1`, [d.conversation])).rowCount).toBe(0);
    // the same key replays; a brand-wide chat makes a lead without a branch
    const e = await inbound(WA, "6281900000023", "halo", 3, true);
    const again = await form(CS, { key: key(), conversation: e.conversation });
    const made = await go(chatLeadAction({}, again));
    expect(made).toMatch(/^redirect/);
    expect(await go(chatLeadAction({}, again))).toBe(made);
    expect((await h.admin.query(`select branch_id, source from leads where conversation_id = $1`, [e.conversation])).rows).toEqual([{ branch_id: null, source: "whatsapp" }]);
    // refusals before the database keep the form's key (HYG-AUDIT-95/96)
    const f = await form(CS, { key: key(), conversation: d.conversation });
    f.set("ctx_r", "bc");
    expect(await go(chatLeadAction({ n: 2 }, f))).toEqual({ error: STALE_CONTEXT, n: 2 });
  });
});

describe("PLAN 4: the chat shows the open lead of its patient", () => {
  it("a lead entered by hand is found from the chat of the same patient, and Jadikan Lead refuses a second one", async () => {
    const pt = await patient(A, "Pasien Sudah Lead", FO, "+6281900000024");
    const { leadId } = await as(CS, (db) => createLead(db, key(), { source: "phone", contactName: "Pasien Sudah Lead", patientId: pt.id, branchId: A.b1 }));
    const c = await inbound(WA, "6281900000024", "halo", 2);
    await signIn(CS);
    expect(await loadThread(c.conversation)).toMatchObject({ kind: "ok", lead: { id: leadId, stage: "new" } });
    expect(await go(chatLeadAction({ n: 0 }, await form(CS, { key: key(), conversation: c.conversation })))).toEqual({ error: expect.stringContaining("Sudah ada lead terbuka"), n: 1 });
  });
});

describe("PLAN 22: a complaint outside today's visits", () => {
  const SECRET = "pipi saya bengkak sekali setelah laser";
  it("no triage is filled in: every path refuses a clinical complaint without one, on the page and in the database", async () => {
    const pt = await patient(A, "Pasien Tanpa Triase", FO);
    const m = await inbound(WA, "6281900000031", SECRET);
    await as(FO, (db) => updateConversation(db, m.conversation, { action: "match", patientId: pt.id, reason: "nomor_baru" }));
    const need = "ERR_INVALID_INPUT:triage_required";
    for (const source of ["staff_flag", "visit_note"] as const) expect(await why(as(DOC, async (db) => flagComplaint(db, key(), { patientId: pt.id, kind: "klinis", source, summary: "Kemerahan",
      ...(source === "visit_note" ? { visitId: await closedVisit(A, pt.id, FO) } : {}) })))).toBe(need);
    expect(await why(as(PH, (db) => flagComplaint(db, key(), { patientId: pt.id, kind: "klinis", source: "pharmacist", summary: "Kemerahan" })))).toBe(need);
    expect(await why(as(CS, (db) => flagMessage(db, key(), m.message, { kind: "klinis", summary: "Kemerahan" } as never)))).toBe(need);
    expect(await laporAction({ n: 1 }, await form(CS, { key: key(), from: "pesan", source: m.message, kind: "klinis", summary: "Bengkak" })))
      .toEqual({ error: "Pilih triase.", n: 1, values: { kind: "klinis", triage: "", category: "", summary: "Bengkak", branch: "", visit: "" } });
    expect((await h.admin.query(`select 1 from complaint_tasks where patient_id = $1`, [pt.id])).rowCount).toBe(0);
  });
  it("from a message: patient and branch come with it, the chat text is in no complaint, event, audit row or log", async () => {
    const pt = await patient(A, "Pasien Pesan Keluhan", FO);
    const m = await inbound(WA, "6281900000032", SECRET);
    // before the match the page says what to do first
    await signIn(CS);
    expect(await loadLapor({ pesan: m.message })).toMatchObject({ kind: "ok", patient: null, stop: { href: `/pesan/${m.conversation}` } });
    await as(FO, (db) => updateConversation(db, m.conversation, { action: "match", patientId: pt.id, reason: "nomor_baru" }));
    const d = await loadLapor({ pesan: m.message });
    expect(d).toMatchObject({ kind: "ok", from: "pesan", stop: null, patient: { id: pt.id, name: "Pasien Pesan Keluhan", mrn: pt.mrn }, branch: { id: A.b1, name: "Kemang" } });
    expect(JSON.stringify(d)).not.toContain("bengkak");
    const s = await laporAction({}, await form(CS, { key: key(), from: "pesan", source: m.message, kind: "klinis", triage: "merah", summary: "Reaksi setelah laser" }));
    expect(s.taskId).toBeTruthy();
    expect(await task(s.taskId!)).toMatchObject({ patient_id: pt.id, branch_id: A.b1, message_id: m.message, source: "message", kind: "klinis", triage: "merah", summary: "Reaksi setelah laser" });
    const rows = JSON.stringify((await h.admin.query(`select to_jsonb(e) from domain_events e union all select to_jsonb(a) from audit_events a union all select to_jsonb(t) from complaint_tasks t
      union all select to_jsonb(x) from complaint_events x union all select to_jsonb(i) from idempotency_records i`)).rows);
    expect(rows).not.toContain("bengkak sekali");
    expect(logs.join("\n")).not.toMatch(/bengkak|Reaksi setelah laser/);
    // the same message again: already reported
    // central CS working at Bintaro is told to change the branch; the form is not offered and the database refuses (0106)
    const at2 = { ...CS, branch: A.b2 };
    const other = await inbound(WA, "6281900000032", "lagi");
    await signIn(at2);
    expect(await loadLapor({ pesan: other.message })).toMatchObject({ kind: "ok", stop: { reason: "Percakapan ini milik cabang lain (Kemang)", href: "/saya/cabang" } });
    expect((await laporAction({}, await form(at2, { key: key(), from: "pesan", source: other.message, kind: "layanan", category: "lainnya", summary: "Lagi" }))).error).toContain("tidak ditemukan");
    // a cashier of Bintaro finds nothing of it
    await signIn(FO2);
    expect(await loadLapor({ pesan: m.message })).toEqual({ kind: "not-found" });
    expect((await laporAction({}, await form(FO2, { key: key(), from: "pesan", source: m.message, kind: "layanan", category: "lainnya", summary: "Lagi" }))).error).toContain("tidak ditemukan");
    expect(await laporAction({ n: 0 }, await form(CS, { key: key(), from: "pesan", source: m.message, kind: "layanan", category: "lainnya", summary: "Lagi" }))).toMatchObject({ error: expect.stringContaining("sudah dilaporkan"), n: 1 });
  });
  it("from a low survey score: the visit, its patient and its branch; a good score, another branch and another tenant find nothing", async () => {
    const pt = await patient(A, "Pasien Survei Rendah", FO);
    const v = await closedVisit(A, pt.id, FO);
    const { surveyId } = await as(MGR, (db) => recordSurvey(db, key(), { visitId: v, score: 2 }));
    const good = (await as(MGR, async (db) => recordSurvey(db, key(), { visitId: await closedVisit(A, (await patient(A, "Pasien Survei Baik", FO)).id, FO), score: 5 }))).surveyId;
    await signIn(MGR);
    expect(await loadLapor({ survei: surveyId })).toMatchObject({ kind: "ok", patient: { id: pt.id }, branch: { id: A.b1 } });
    expect(await loadLapor({ survei: good })).toEqual({ kind: "not-found" });
    const post = async (p: P, source: string) => laporAction({ n: 0 }, await form(p, { key: key(), from: "survei", source, kind: "layanan", category: "waktu_tunggu", summary: "Menunggu lama" }));
    for (const p of [BCS, await person(A, "manager", A.b2)]) {
      await signIn(p);
      expect(await loadLapor({ survei: surveyId }), p.role).toEqual({ kind: "not-found" });
      expect((await post(p, surveyId)).error).toContain("tidak ditemukan");
    }
    expect((await post(MGR, good)).error).toContain("tidak ditemukan");
    const at2 = { ...CS, branch: A.b2 };
    await signIn(at2);
    // 0257: central CS at another branch takes the report; it belongs to the branch of the visit, and the receiving branch is kept
    const v2 = await closedVisit(A, (await patient(A, "Pasien Survei Lain", FO)).id, FO);
    const { surveyId: far } = await as(MGR, (db) => recordSurvey(db, key(), { visitId: v2, score: 1 }));
    expect(await loadLapor({ survei: far })).toMatchObject({ kind: "ok", stop: null, branch: { id: A.b1 } });
    const taken = (await post(at2, far)).taskId!;
    expect((await h.admin.query(`select branch_id, received_branch_id, visit_id from complaint_tasks where id = $1`, [taken])).rows).toEqual([{ branch_id: A.b1, received_branch_id: A.b2, visit_id: v2 }]);
    // central CS without an active branch: the visit names the branch
    const k = key();
    const send = async () => laporAction({ n: 0 }, await form(CS, { key: k, from: "survei", source: surveyId, kind: "layanan", category: "waktu_tunggu", summary: "Menunggu lama" }));
    const s = await send();
    expect((await send()).taskId).toBe(s.taskId);
    // the manager opens the same survey later: one unresolved report per visit
    expect(await post(MGR, surveyId)).toMatchObject({ error: expect.stringContaining("sudah dilaporkan"), n: 1 });
    // and the page says so before the form, with the way to the complaint; the follow-up of that score opens it too
    await form(MGR, {});
    const again = await loadLapor({ survei: surveyId });
    expect(again).toMatchObject({ kind: "ok", stop: { reason: "Keluhan dari survei ini sudah dilaporkan", href: expect.stringMatching(/^\/keluhan\/[0-9a-f-]{36}$/) } });
    const list = await loadFollowups("open", "all");
    expect(list.kind === "ok" && again.kind === "ok" && `/keluhan/${list.reported.get(surveyId)}` === again.stop?.href).toBe(true);
    expect(await task(s.taskId!)).toMatchObject({ patient_id: pt.id, branch_id: A.b1, visit_id: v, kind: "layanan", category: "waktu_tunggu", source: "staff_flag" });
  });
  it("for a patient without a visit: FO at the active branch, central CS at the branch it picks; the therapist, a stale form and another tenant are refused", async () => {
    const pt = await patient(A, "Pasien Menelepon", FO);
    const base = { from: "pasien", patient: pt.id, kind: "klinis", triage: "hijau", summary: "Kulit kering", visit: "tidak-tahu" };
    expect(await laporAction({ n: 0 }, await form(FO, { ...base, visit: "", key: key() }))).toMatchObject({ error: "Pilih kunjungan, atau pilih tidak tahu.", n: 0 });
    const k = key();
    const one = await laporAction({}, await form(FO, { ...base, key: k }));
    expect(await task(one.taskId!)).toMatchObject({ patient_id: pt.id, branch_id: A.b1, visit_id: null, source: "staff_flag", triage: "hijau" });
    expect((await laporAction({}, await form(FO, { ...base, key: k }))).taskId).toBe(one.taskId); // the same key replays
    expect(await laporAction({ n: 0 }, await form(CS, { ...base, key: key() }))).toMatchObject({ error: "Pilih cabang.", n: 0 });
    expect(await laporAction({ n: 0 }, await form(CS, { ...base, key: key(), from: "lain", source: key() }))).toMatchObject({ error: "Periksa kembali isian.", n: 0 });
    const stale = await form(FO, { ...base, key: key() });
    stale.set("ctx_b", A.b2);
    expect(await laporAction({ n: 0 }, stale)).toMatchObject({ error: STALE_CONTEXT, n: 0 });
    expect(await task((await laporAction({}, await form(CS, { ...base, key: key(), branch: A.b2 }))).taskId!)).toMatchObject({ branch_id: A.b2 });
    expect((await laporAction({}, await form(CS, { ...base, key: key(), branch: B.b1 }))).error).toContain("tidak ditemukan");
    expect((await laporAction({}, await form(BFO, { ...base, key: key() }))).error).toContain("tidak ditemukan");
    expect((await laporAction({}, await form(THER, { ...base, key: key() }))).error).toBe("Peran Anda tidak dapat melaporkan keluhan ini.");
    expect((await laporAction({}, await form(MGR, { ...base, key: key() }))).error).toBe("Peran Anda tidak dapat melaporkan keluhan jenis ini.");
    await signIn(THER);
    expect(await loadLapor({ pasien: pt.id })).toEqual({ kind: "forbidden", role: "therapist" });
    await signIn(BFO);
    expect(await loadLapor({ pasien: pt.id })).toMatchObject({ kind: "ok", patient: null });
  });
});

describe("PLAN 23: from a lead to a booking in one path", () => {
  const free = async () => (await as(CS, (db) => slots(db, { branchId: A.b1, versionId: facial.versionId, date: localDay(8) })));
  it("an unmatched new lead: match, appointment and the stage Booking in one press; the key replays; the stage badge follows", async () => {
    const pt = await patient(A, "Rina Lead Janji", FO, "+6281355550001");
    const { leadId } = await as(CS, (db) => createLead(db, key(), { source: "phone", contactName: "Rina", contactPhone: "+6281355550001", branchId: A.b1 }));
    await signIn(CS);
    expect(await loadJanji(leadId, {})).toMatchObject({ kind: "ok", patient: null, branch: { id: A.b1 }, branches: [{ id: A.b1 }], services: [{ versionId: facial.versionId }] });
    const s = (await free())[0];
    const post = { key: key(), lead: leadId, patient: pt.id, branch: A.b1, version: facial.versionId, start: `${s.startsAt.toISOString()}|${s.staffId}`, channel: "phone", note: "" };
    expect(await go(leadBookAction({}, await form(CS, post)))).toBe(`redirect /lead/${leadId}?ok=janji`);
    expect(await go(leadBookAction({}, await form(CS, post)))).toBe(`redirect /lead/${leadId}?ok=janji`); // replay
    const ap = (await h.admin.query(`select id, state, branch_id, channel from appointments where patient_id = $1`, [pt.id])).rows;
    expect(ap).toEqual([{ id: expect.any(String), state: "booked", branch_id: A.b1, channel: "phone" }]);
    expect((await h.admin.query(`select stage, patient_id, appointment_id from leads where id = $1`, [leadId])).rows[0]).toEqual({ stage: "booked", patient_id: pt.id, appointment_id: ap[0].id });
    expect((await as(CS, (db) => leadGet(db, leadId))).lead.events.map((e) => e.to_stage)).toEqual(["new", "new", "contacted", "booked"]); // the second is the match
    expect(await go(leadBookAction({ n: 0 }, await form(CS, { ...post, key: key() })))).toMatchObject({ error: expect.stringContaining("sudah booking"), n: 1 });
  });
  it("a matched patient that was merged since: the page names the one that stays, and the lead still books", async () => {
    const [stays, twin] = [await patient(A, "Sari Tetap", FO), await patient(A, "Sari Kembar", FO)];
    const { leadId } = await as(CS, (db) => createLead(db, key(), { source: "phone", contactName: "Sari", branchId: A.b1 }));
    await as(CS, (db) => updateLead(db, leadId, { action: "match", patientId: twin.id }));
    await h.admin.query(`insert into patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as) values ($1, $2, $3, 'Orang yang sama', $4, 'records_officer')`, [A.tenantId, stays.id, twin.id, FO.staffId]);
    await signIn(CS);
    const d = await loadJanji(leadId, {});
    expect(d).toMatchObject({ kind: "ok", patient: { name: "Sari Tetap", mrn: stays.mrn } });
    const s = (await free())[0], patientId = d.kind === "ok" ? d.patient!.id : "";
    expect(await why(as(CS, (db) => bookLead(db, key(), { leadId, patientId, branchId: A.b1, versionId: facial.versionId, startsAt: s.startsAt, staffId: s.staffId, channel: "phone", note: null })))).toBe("ok");
  });
  it("a taken slot changes nothing: the lead stays new and unmatched", async () => {
    const s = (await free())[0];
    const first = await patient(A, "Pasien Slot Satu", FO);
    const second = await patient(A, "Pasien Slot Dua", FO);
    const mk = () => as(CS, (db) => createLead(db, key(), { source: "instagram", contactName: "Lead Slot", branchId: A.b1 }));
    const [l1, l2] = [(await mk()).leadId, (await mk()).leadId];
    const i = { branchId: A.b1, versionId: facial.versionId, startsAt: s.startsAt, staffId: s.staffId, channel: "whatsapp" as const, note: null };
    await as(MGR, (db) => bookLead(db, key(), { ...i, leadId: l1, patientId: first.id }));
    expect(await why(as(CS, (db) => bookLead(db, key(), { ...i, leadId: l2, patientId: second.id })))).toMatch(/slot_taken$/);
    expect((await h.admin.query(`select stage, patient_id from leads where id = $1`, [l2])).rows[0]).toEqual({ stage: "new", patient_id: null });
    expect((await h.admin.query(`select 1 from appointments where patient_id = $1`, [second.id])).rowCount).toBe(0);
  });
  it("two bookings of one lead at the same time make one appointment", async () => {
    const pt = await patient(A, "Pasien Dua Tekan", FO);
    const { leadId } = await as(CS, (db) => createLead(db, key(), { source: "phone", contactName: "Lead Dua Tekan" }));
    const s = await free();
    const i = { leadId, patientId: pt.id, branchId: A.b1, versionId: facial.versionId, channel: "phone" as const, note: null };
    const r = await meet(h.admin, A.tenantId, () => [[CS, s[0]], [MGR, s[s.length - 1]]].map(([p, x]) => {
      const slot = x as (typeof s)[number];
      return why(as(p as P, (db) => bookLead(db, key(), { ...i, startsAt: slot.startsAt, staffId: slot.staffId })));
    }));
    expect(r.sort()).toEqual(["ERR_INVALID_INPUT:lead_booked", "ok"]);
    expect((await h.admin.query(`select 1 from appointments where patient_id = $1`, [pt.id])).rowCount).toBe(1);
    expect((await h.admin.query(`select stage, branch_id from leads where id = $1`, [leadId])).rows[0]).toEqual({ stage: "booked", branch_id: A.b1 }); // a brand-wide lead takes the branch
  });
  it("only central CS and the branch manager; another branch and another tenant find no lead", async () => {
    const pt = await patient(A, "Pasien Peran Lead", FO);
    const { leadId } = await as(BC, (db) => createLead(db, key(), { source: "walk_in", contactName: "Lead Peran", branchId: A.b1 }));
    const s = (await free())[0];
    const post = { lead: leadId, patient: pt.id, branch: A.b1, version: facial.versionId, start: `${s.startsAt.toISOString()}|${s.staffId}`, channel: "phone", note: "" };
    for (const p of [BC, FO, OWN, MKT, AU]) {
      await signIn(p);
      expect(await loadJanji(leadId, {}), p.role).toEqual({ kind: "forbidden", role: p.role });
      expect(await go(leadBookAction({}, await form(p, { ...post, key: key() }))), p.role).toMatchObject({ error: expect.any(String) });
    }
    for (const p of [BCS, await person(A, "manager", A.b2)]) {
      await signIn(p);
      expect(await loadJanji(leadId, {}), p.role).toEqual({ kind: "not-found" });
      expect(await go(leadBookAction({}, await form(p, { ...post, key: key() }))), p.role).toMatchObject({ error: expect.stringContaining("tidak ditemukan") });
    }
    expect((await h.admin.query(`select stage from leads where id = $1`, [leadId])).rows[0].stage).toBe("new");
    expect((await h.admin.query(`select 1 from appointments where patient_id = $1`, [pt.id])).rowCount).toBe(0);
  });
});

describe("PLAN 21 and HYG-AUDIT-106: patient search", () => {
  const ask = async (p: P, q: string) => patientSearchAction({}, await form(p, { q }));
  it("name, phone, No. RM and tagihan number find the patient; the total only for the tagihan readers; the text is stored nowhere", async () => {
    const pt = await patient(A, "Zulaikha Pencarian", FO, "+6281366660001");
    const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [A.tenantId, A.b1, pt.id, FO.staffId])).rows[0].id;
    const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pt.id, visitId: v }));
    await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum, quantity: 1 }]));
    const number = (await h.admin.query(`select number from invoices where id = $1`, [invoiceId])).rows[0].number as string;
    expect(number).toMatch(/^INV-PC1-\d{6}-\d{4}$/);
    for (const q of ["zulaikha pen", "081366660001", pt.mrn]) expect((await ask(FO, q)).rows, q).toEqual([expect.objectContaining({ id: pt.id, mrn: pt.mrn, fullName: "Zulaikha Pencarian", invoice: null })]);
    for (const q of [number, number.toLowerCase(), number.slice(4)]) {
      expect((await ask(FO, q)).rows, q).toEqual([{ id: pt.id, mrn: pt.mrn, fullName: "Zulaikha Pencarian", birthYear: 1990, maskedPhone: expect.stringContaining("•"), branch: "Kemang", invoice: { number, total: 250_000 } }]);
    }
    expect((await ask(DOC, number)).rows![0].invoice).toEqual({ number, total: null }); // a clinician finds the patient, never the amount
    expect((await ask(CS, number)).rows![0].invoice).toEqual({ number, total: null });
    expect((await ask(MGR, number)).rows![0].invoice).toEqual({ number, total: 250_000 });
    expect((await ask(CS, "zulaikha pen")).rows).toHaveLength(1);
    // another branch's cashier, another tenant: nothing; roles without the right: refused before the database
    expect((await ask(FO2, number)).rows).toEqual([]);
    for (const q of [number, "zulaikha", "081366660001", pt.mrn]) expect((await ask(BFO, q)).rows, q).toEqual([]);
    for (const p of [MKT, AU]) expect(await ask(p, "zulaikha")).toEqual({ error: "Anda tidak memiliki akses untuk mencari pasien." });
    expect(await why(as(MKT, (db) => findPatients(db, number)))).toMatch(/^ERR_FORBIDDEN/);
    // counted without the text; nothing printed
    const log = (await h.admin.query(`select * from patient_search_log where staff_id = $1`, [FO.staffId])).rows;
    expect(log.length).toBeGreaterThanOrEqual(6);
    expect(JSON.stringify(log)).not.toMatch(/zulaikha|0813666|INV-/i);
    expect(logs.join("\n")).toBe("");
  });
  it("a tagihan of a branch code with dashes, up to 16 characters, is found; a phone number written with dashes stays a phone search", async () => {
    const pt = await patient(A, "Nomor Cabang Panjang", FO, "+6281234567890");
    for (const c of ["JKT-01", "BANDUNG-DAGO-016"]) {
      const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $2, 'Asia/Jakarta', 'Jl. Uji') returning id`, [A.tenantId, c])).rows[0].id as string;
      const fo = await person(A, "fo_cashier", b);
      const { invoiceId } = await as(fo, (db) => openKasirInvoice(db, key(), { patientId: pt.id }));
      await as(fo, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: facial.itemId, quantity: 1 }]));
      const number = (await h.admin.query(`select number from invoices where id = $1`, [invoiceId])).rows[0].number as string;
      expect(number.startsWith(`INV-${c}-20`)).toBe(true);
      for (const q of [number, number.slice(4).toLowerCase()]) expect((await ask(fo, q)).rows, q).toEqual([expect.objectContaining({ id: pt.id, invoice: { number, total: 500_000 } })]);
    }
    expect((await ask(FO, "0812-3456-7890")).rows).toEqual([expect.objectContaining({ id: pt.id, invoice: null })]);
  });
  it("the tagihan search shares the limit of the patient search: over 30 a minute it is refused as a value and the count stays", async () => {
    const p = await person(A, "fo_cashier");
    for (let i = 0; i < 30; i++) await ask(p, "INV-PC1-202601-0001");
    expect(await ask(p, "INV-PC1-202601-0001")).toMatchObject({ error: "Terlalu banyak pencarian. Coba lagi sebentar." });
    expect(await ask(p, "zulaikha")).toMatchObject({ error: "Terlalu banyak pencarian. Coba lagi sebentar." });
    expect((await h.admin.query(`select count(*)::int c from patient_search_log where staff_id = $1`, [p.staffId])).rows[0].c).toBe(32);
  });
  it("Paket & Saldo: found by name and No. RM, short text and no match answered, roles and tenants as before, nothing printed", async () => {
    const pt = await patient(A, "Maharani Saldo", FO);
    const find = async (p: P, q: string) => balanceSearchAction({}, await form(p, { q }));
    for (const q of ["maharani", pt.mrn]) expect((await find(FO, q)).hits, q).toEqual([expect.objectContaining({ id: pt.id, mrn: pt.mrn, balance: 0 })]);
    expect(await find(FO, "m")).toEqual({ error: "Tulis minimal 2 huruf nama atau No. RM.", q: "m" });
    expect(await find(FO, "tidak ada orang ini")).toEqual({ hits: [], more: false, q: "tidak ada orang ini" });
    expect((await find(BFO, "maharani")).hits).toEqual([]);
    expect((await find(DOC, "maharani")).error).toBe("Anda tidak memiliki akses untuk mencari pasien di Kasir.");
    const f = await form(FO, { q: "maharani" });
    f.set("ctx_b", A.b2);
    expect((await balanceSearchAction({}, f)).error).toBe(STALE_CONTEXT);
    expect(logs.join("\n")).toBe("");
  });
});
