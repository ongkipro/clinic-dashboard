// P27 (rulebook 147, 186 to 189, 191; migration 0243): every promo path is refused while the legal gate is closed; BERHENTI / STOP withdraws the consent
// at once; a promo only to the patient's own number, at 18 or older, 07.00-21.00; care and promo have their own templates; the review link never
// depends on a score; refill reminders for cosmetics with days of supply only. The mock port only (DEC-082). Synthetic data (MIG-2).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ownConsent } from "../../src/app/(app)/pasien/[id]/own-consent";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import type { KekRing } from "../../src/lib/keys/envelope";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { decideEvidence, uploadEvidence } from "../../src/modules/compliance/compliance";
import { publish } from "../../src/modules/catalog/catalog";
import { saveItem } from "../../src/modules/inventory/stock";
import { refillDays, setRefillDays } from "../../src/modules/inventory/refill";
import { automationLog, runAutomationScan } from "../../src/modules/crm/automation/automation";
import { createLead, leadGet, leadList } from "../../src/modules/crm/leads/leads";
import { recordSurvey, surveyList } from "../../src/modules/crm/surveys/surveys";
import { batch, echoText, inboundButton, inboundText, preferenceEvent, RECORDED_TEMPLATES } from "../../src/modules/messaging/inbox/fixtures";
import { inboxThread, isStop, receiveMetaWebhook, sendInboxMessage, syncTemplates, updateConversation } from "../../src/modules/messaging/inbox/inbox";
import { mockInboxPort, mockMetaAppSecret, signMeta } from "../../src/modules/messaging/inbox/mock";
import type { RemoteTemplate } from "../../src/modules/messaging/inbox/port";
import { promoGateOpen, runOutboundDispatch } from "../../src/modules/messaging/outbound/outbound";
import { mockWabaGraphPort } from "../../src/modules/messaging/waba/mock";
import { addWaNumber, completeWabaSignup, startWabaSignup } from "../../src/modules/messaging/waba/waba";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { grantConsent, patientConsents, publishConsentText } from "../../src/modules/patients/consents/consents";
import { getPatient, registerPatient } from "../../src/modules/patients/patients";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
const RING: KekRing = { current: 1, keys: new Map([[1, Buffer.alloc(32, 3)]]) };
const tpl = (name: string, category: "utility" | "marketing", body: string): RemoteTemplate => ({ name, language: "id", category, status: "approved", body, paramCount: (body.match(/\{\{\d\}\}/g) ?? []).length });
const TEMPLATES: RemoteTemplate[] = [...RECORDED_TEMPLATES,
  tpl("tindak_lanjut_perawatan", "utility", "Halo {{1}}, kami ingin tahu kabar Anda setelah kunjungan di {{2}}."),
  tpl("survei_kunjungan", "utility", "Halo {{1}}, bagaimana kunjungan Anda di {{2}} pada {{3}}?"),
  tpl("kontrol_dokter", "utility", "Halo {{1}}, dokter meminta Anda kontrol di {{2}}."),
  tpl("rencana_perawatan", "marketing", "Halo {{1}}, rencana Anda di {{2}} masih tersimpan."),
  tpl("isi_ulang_produk", "marketing", "Halo {{1}}, saatnya isi ulang produk Anda di {{2}}."),
  tpl("sapaan_ulang_tahun", "marketing", "Selamat ulang tahun, {{1}}! Salam dari {{2}}."),
  tpl("ajakan_ulasan", "marketing", "Halo {{1}}, ceritakan pengalaman Anda di {{2}}.")];

let h: Harness;
let app: pg.Pool;
let worker: pg.Pool;
let owner: pg.Pool;
let n = 0;
let seq = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "auditor", "purchasing", "marketing", "central_cs"];
const H = 3_600_000;
const BASE = Date.UTC(2032, 2, 1); // 1 March 2032 00:00 UTC (a leap year: 29 Feb exists)
const wib = (d: number, hh: number, mm = 0) => new Date(BASE + d * 86_400_000 + (hh - 7) * H + mm * 60_000);
const dayOf = (d: number) => new Date(BASE + d * 86_400_000).toISOString().slice(0, 10);

async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string, nm: string) =>
    (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Uji') returning id`, [tenantId, c, nm])).rows[0].id as string;
  return { tenantId, b1: await br("AU1", "Kemang"), b2: await br("AU2", "Bintaro") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`au${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf AU ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
const raw = (sql: string, args: unknown[] = []) => h.admin.query(sql, args).then(() => "ok", (e) => `raw:${e.code}`);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
async function paused<R>(tables: string[], fn: () => Promise<R>) {
  for (const t of tables) await h.admin.query(`alter table ${t} disable trigger ${t}_guard`);
  try {
    return await fn();
  } finally {
    for (const t of tables) await h.admin.query(`alter table ${t} enable always trigger ${t}_guard`);
  }
}
async function patient(t: T, name: string, birth = "1990-06-15") {
  const id = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation,
       education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, $3, 'female', 'newborn_via_guardian', 'Fixture sintetis',
       'islam', 'Karyawan', 's1', 'kawin', $4, (select id from staff where tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, name, birth, t.b1])).rows[0].id as string;
  await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t.tenantId, id, `+62856${String(10000000 + ++seq)}`]);
  return id;
}
// A visit closed at a WIB instant with one counted execution of `versionId`.
async function closedVisit(t: T, pt: string, closed: Date, doc: P, fo: P, versionId: string) {
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, $5) returning id`,
    [t.tenantId, t.b1, pt, fo.staffId, new Date(closed.getTime() - H)])).rows[0].id as string;
  const exam = await paused(["examinations"], async () => (await h.admin.query(`insert into examinations (tenant_id, branch_id, visit_id, patient_id, author_id)
      values ($1, $2, $3, $4, $5) returning id`, [t.tenantId, t.b1, v, pt, doc.staffId])).rows[0].id as string);
  const plan = await paused(["care_plans"], async () => (await h.admin.query(`insert into care_plans (tenant_id, branch_id, patient_id, title, condition, created_exam_id,
      created_by) values ($1, $2, $3, 'Rencana', 'Kondisi', $4, $5) returning id`, [t.tenantId, t.b1, pt, exam, doc.staffId])).rows[0].id as string);
  const pi = await paused(["plan_items"], async () => (await h.admin.query(`insert into plan_items (tenant_id, branch_id, plan_id, examination_id, stage, catalog_version_id, qty)
      values ($1, $2, $3, $4, 1, $5, 1) returning id`, [t.tenantId, t.b1, plan, exam, versionId])).rows[0].id as string);
  await paused(["treatment_executions"], () => h.admin.query(`insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id,
      identity_confirmed, state, started_by, started_as, start_command_key, started_at, finished_at, finished_by, finished_as, finish_command_key, outcome)
      values ($1, $2, $3, $4, $5, true, 'finished', $5, 'doctor', $6, $8, $8, $5, 'doctor', $7, 'completed')`,
    [t.tenantId, t.b1, v, pi, doc.staffId, `k-${key()}`, `k-${key()}`, new Date(closed.getTime() - 30 * 60_000)]));
  await paused(["visits"], () => h.admin.query(`update visits set closed_at = $2, closed_by = $3 where id = $1`, [v, closed, fo.staffId]));
  return v;
}
const occ = async (pt: string) => (await h.admin.query(`select x.*, x.planned_for::text planned, x.original_planned_for::text original, o.planned_for::text o_planned
  from automation_occurrences x left join outbound_messages o on o.id = x.outbound_id where x.patient_id = $1 order by x.created_at, x.id`, [pt])).rows;

let A: T; let B: T;
let OWN: P; let CS: P; let MGR: P; let MGR2: P; let FO: P; let DOC: P; let PH: P; let BUY: P; let AP: P; let AU: P; let BPH: P; let BFO: P;
let svc: string; let cream: string; let drug: string; let text: string; let META: { wabaId: string; phoneNumberId: string };
const pnid = "990000000077";
const pdf = (s: string) => Buffer.from(`%PDF-1.7\n${s}\n%%EOF\n`);
async function counsel(o: P, decision: "approved" | "revoked") {
  if (decision === "approved") await as(o, (db) => uploadEvidence(db, { obligationKey: "campaign_rules", fileName: "pendapat.pdf", content: pdf(`counsel ${++n}`),
    expertName: "Konsultan Hukum Sintetis", documentDate: "2026-10-01" }));
  const item = (await h.admin.query(`select id from evidence_items where tenant_id = $1 and obligation_key = 'campaign_rules'`, [o.tenantId])).rows[0].id as string;
  const file = (await h.admin.query(`select id from evidence_files where item_id = $1 order by version desc limit 1`, [item])).rows[0].id as string;
  await as(o, (db) => decideEvidence(db, item, file, decision, decision === "revoked" ? "Dicabut untuk uji" : undefined,
    decision === "approved" ? new Date(Date.now() + 300 * 86_400_000).toISOString().slice(0, 10) : undefined));
}
const consent = (pt: string) => as(FO, (db) => grantConsent(db, key(), { patientId: pt, purpose: "marketing_wa", textId: text, channel: "in_person" }));
const phoneOf = async (pt: string) => (await h.admin.query(`select value from contact_points where patient_id = $1 and kind = 'phone' limit 1`, [pt])).rows[0].value as string;
const wa = async (pt: string) => (await phoneOf(pt)).slice(1);
const nowSec = () => Math.floor(Date.now() / 1000);
const wamid = () => `wamid.P27${key()}`;
async function deliver(body: unknown, bad = false) {
  const s = JSON.stringify(body);
  return receiveMetaWebhook(worker, s, signMeta(bad ? Buffer.alloc(32, 1) : mockMetaAppSecret()!, s));
}
const write = (from: string, t: string, at = nowSec(), id = wamid()) => deliver(inboundText(META, { id, from, text: t, at }));
const conv = async (from: string) => (await h.admin.query(`select * from conversations where tenant_id = $1 and contact_wa_id = $2`, [A.tenantId, from])).rows[0];
const live = async (pt: string) => (await h.admin.query(`select count(*)::int c from consents where patient_id = $1 and purpose = 'marketing_wa' and withdrawn_at is null`, [pt])).rows[0].c as number;
const tplId = async (name: string) => (await h.admin.query(`select id from wa_templates where tenant_id = $1 and name = $2`, [A.tenantId, name])).rows[0].id as string;
const promoTo = async (c: string, p = CS) => why(sendInboxMessage((fn) => as(p, fn), key(), c, { kind: "template", templateId: await tplId("promo_bulan_ini"), params: ["Kemang"] }, { port: mockInboxPort() }));
const enqueue = async (pt: string, name = "promo_bulan_ini", now?: Date) => (await h.admin.query(`select public.outbound_enqueue_do($1, $2, 'promo', $3, $4, $5, 'patient', $3, $6, null, null, $7) id`,
  [A.tenantId, `k-${key()}`, pt, A.b1, await tplId(name), wibDay(now ?? new Date()), now ?? new Date()])).rows[0].id as string;
const wibDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const noon = () => new Date(`${wibDay(new Date(Date.now() + 86_400_000))}T05:00:00Z`); // tomorrow 12.00 WIB, whatever the test's own hour
const state = async (id: string) => (await h.admin.query(`select state, skip_reason from outbound_messages where id = $1`, [id])).rows[0];
const setHours = (open: boolean) => h.admin.query(`create or replace function public.promo_hours(p_tenant uuid, p_branch uuid, p_at timestamptz) returns boolean
  language sql stable set search_path = pg_catalog, pg_temp as $$ select ${open} $$`);
const stockId = async (item: string) => (await h.admin.query(`select id from stock_items where tenant_id = $1 and catalog_item_id = $2`, [A.tenantId, item])).rows[0].id as string;
// a product handed at the counter (no visit): the guards of the counter flow are not under test here
async function handed(pt: string, item: string, at: Date, qty = 1, prescribed = false) {
  const si = await stockId(item);
  const depot = (await h.admin.query(`select id from depots where tenant_id = $1 and branch_id = $2 and is_default`, [A.tenantId, A.b1])).rows[0].id as string;
  await h.admin.query("set session_replication_role = replica"); // a synthetic past handover without its invoice or prescription
  try {
    return await paused(["dispensings"], async () => (await h.admin.query(`insert into dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, prescription_item_id, stock_item_id, quantity, state, prepared_at, prepared_by,
        prepare_key, depot_id, handed_at, handed_by, hand_key, checks) values ($1, $2, $11, $3, $12, $4, $5, $13, 'handed', $6, $7, $8, $9, $6, $7, $10, '{}'::jsonb) returning id`,
      [A.tenantId, A.b1, pt, prescribed ? crypto.randomUUID() : null, si, at, PH.staffId, `pk-${key()}`, depot, `hk-${key()}`, prescribed ? crypto.randomUUID() : null, prescribed ? null : crypto.randomUUID(), qty])).rows[0].id as string);
  } finally {
    await h.admin.query("set session_replication_role = origin");
  }
}
const scenarios = async (pt: string) => (await occ(pt)).map((x) => x.scenario).sort();

beforeAll(async () => {
  setKekRingForTests(RING);
  h = await createHarness();
  const login = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  app = await openAppPool({ connectionString: login, max: 6 });
  worker = await openAppPool({ connectionString: login, max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Klinik Promo Sintetis");
  B = await tenant("PT Klinik Lain Promo");
  OWN = await person(A, "owner"); CS = await person(A, "central_cs"); MGR = await person(A, "manager"); MGR2 = await person(A, "manager", A.b2); FO = await person(A, "fo_cashier");
  DOC = await person(A, "doctor"); PH = await person(A, "pharmacist"); BUY = await person(A, "purchasing"); AP = await person(A, "admin_pusat"); AU = await person(A, "auditor");
  BPH = await person(B, "pharmacist"); BFO = await person(B, "fo_cashier");
  svc = (await as(OWN, (db) => publish(db, { kind: "service", code: "PR-FG" }, { name: "Facial Glow", tax_category: "exempt_medical", tax_basis: "Jasa medis",
    normal_price: 300_000, category: "facial", prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", consent_template: "Templat.",
    delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Layanan baru"))).versionId;
  const product = async (code: string, name: string, registrationNo: string) => {
    const item = (await as(OWN, (db) => publish(db, { kind: "product", code }, { name, tax_category: "non_object", tax_basis: "Barang", normal_price: 150_000 } as never, "Produk"))).itemId;
    await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: item, unit: "tube", storage: "ruang", highValue: false, active: true, registrationNo } as never));
    return item;
  };
  cream = await product("PR-CRM", "Krim Pelembap", "NA18200100123");
  drug = await product("PR-OBT", "Salep Bebas", "DTL1234567890A1");
  const g = mockWabaGraphPort();
  const { wabaId } = await as(OWN, (db) => startWabaSignup(db, key(), { onboardingChannel: "cloud_api" }));
  await as(OWN, (db) => completeWabaSignup(db, wabaId, "code-verified" as never, { port: g }));
  await as(OWN, (db) => addWaNumber(db, key(), wabaId, { branchId: A.b1, phoneNumber: "+6281299900077", phoneNumberId: pnid }, { port: g }));
  await as(OWN, (db) => syncTemplates(db, { port: { ...mockInboxPort(), fetchTemplates: async () => TEMPLATES.map((x) => ({ ...x })) } }));
  META = { wabaId: (await h.admin.query(`select meta_waba_id from waba_accounts where id = $1`, [wabaId])).rows[0].meta_waba_id, phoneNumberId: pnid };
  text = (await as(OWN, (db) => publishConsentText(db, { purpose: "marketing_wa", body: "Saya setuju menerima promosi klinik." }))).id;
  await setHours(true); // the inbox reads the wall clock; the window itself is tested below through its own function
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await app?.end();
  await worker?.end();
  await owner?.end();
  await h?.close();
});

describe("P27 the gate is closed", () => {
  it("campaign queue, daily scan and a single template all refuse, care keeps running; every staff role may read yes or no", async () => {
    const pt = await patient(A, "Pasien Gerbang");
    await consent(pt);
    expect(await as(CS, (db) => promoGateOpen(db))).toBe(false);
    // 1. the queue (campaign, birthday, refill, any code)
    await expect(enqueue(pt)).rejects.toThrow(/ERR_GATE_CLOSED: campaign_sending/);
    // 2. a single marketing template in the inbox
    await write(await wa(pt), "Halo");
    const c = await conv(await wa(pt));
    await as(CS, (db) => updateConversation(db, c.id, { action: "match", patientId: pt }));
    expect(await promoTo(c.id)).toBe("ERR_GATE_CLOSED:campaign_sending");
    expect((await as(CS, (db) => inboxThread(db, c.id))).promo).toBe("locked");
    // 3. the scan: the promo scenarios write no row; the survey does
    await as(PH, (db) => refillDays(db, "00000000-0000-7000-8000-000000000000")).catch(() => undefined);
    const si = await stockId(cream);
    await as(PH, (db) => setRefillDays(db, key(), si, 30));
    await closedVisit(A, pt, wib(400, 15), DOC, FO, svc);
    await handed(pt, cream, wib(389, 10)); // 389 + 30 - 5 = 414
    for (const d of [403, 407, 414]) await runAutomationScan(worker, wib(d, 9));
    expect(await scenarios(pt)).toEqual(["kepuasan"]);
  });

  it("a promo that was queued while the gate was open is not sent after it closes", async () => {
    await counsel(OWN, "approved");
    const pt = await patient(A, "Pasien Antre Lalu Kunci");
    await consent(pt);
    const id = await enqueue(pt);
    await counsel(OWN, "revoked");
    await runOutboundDispatch(worker, { now: noon(), port: mockInboxPort() });
    expect(await state(id)).toEqual({ state: "skipped", skip_reason: "campaign_locked" });
    await counsel(OWN, "approved"); // open from here on
    expect(await as(FO, (db) => promoGateOpen(db))).toBe(true);
  });
});

describe("P27 hours", () => {
  it("07.00 to 21.00 on the branch's clock, and a queued promo waits for it", async () => {
    const at = async (branch: string | null, t: string) => (await h.admin.query(`select l.t >= time '07:00' and l.t < time '21:00' ok from (select ($2::timestamptz at time zone coalesce((select timezone from branches where id = $1), 'Asia/Jakarta'))::time t) l`, [branch, t])).rows[0].ok;
    expect([await at(A.b1, "2032-05-01T00:00:00Z"), await at(A.b1, "2032-05-01T13:59:00Z"), await at(A.b1, "2032-05-01T14:00:00Z"), await at(null, "2032-04-30T23:59:00Z")]).toEqual([true, true, false, false]);
    const pt = await patient(A, "Pasien Jam Kirim");
    await consent(pt);
    const id = await enqueue(pt, "promo_bulan_ini", wib(500, 9));
    const port = mockInboxPort();
    await runOutboundDispatch(worker, { now: wib(500, 22), port });
    expect((await state(id)).state).toBe("queued");
    await runOutboundDispatch(worker, { now: wib(501, 8), port });
    expect((await state(id)).state).toBe("sent");
  });
  it("a single template outside the hours is refused after the other checks", async () => {
    const pt = await patient(A, "Pasien Malam");
    await consent(pt);
    await write(await wa(pt), "Halo");
    const c = await conv(await wa(pt));
    await as(CS, (db) => updateConversation(db, c.id, { action: "match", patientId: pt }));
    await setHours(false);
    try {
      expect(await promoTo(c.id)).toBe("ERR_VERSION_CONFLICT:promo_hours");
    } finally {
      await setHours(true);
    }
    expect(await promoTo(c.id)).toBe("ok");
  });
});

describe("P27 the right number", () => {
  it("one neutral refusal for no patient, no consent, a number that is not the patient's; the match needs a reason and is logged", async () => {
    const pt = await patient(A, "Pasien Setuju");
    await consent(pt);
    const other = "6285700000001";
    await write(other, "Halo, berapa harganya?");
    const c = await conv(other);
    expect(await promoTo(c.id)).toBe("ERR_VERSION_CONFLICT:promo_not_allowed");
    expect(await why(as(CS, (db) => updateConversation(db, c.id, { action: "match", patientId: pt })))).toBe("ERR_VERSION_CONFLICT:match_reason_required");
    expect(await why(as(CS, (db) => updateConversation(db, c.id, { action: "match", patientId: pt, reason: "lainnya" as never })))).toBe("ERR_INVALID_INPUT:update");
    expect((await conv(other)).patient_id).toBeNull();
    await as(CS, (db) => updateConversation(db, c.id, { action: "match", patientId: pt, reason: "nomor_keluarga" }));
    expect((await h.admin.query(`select reason_code from audit_events where tenant_id = $1 and object_id = $2 order by seq desc limit 1`, [A.tenantId, c.id])).rows[0].reason_code).toBe("inbox_match_nomor_keluarga");
    // matched, the patient agreed, but this is not one of the patient's numbers
    expect(await promoTo(c.id)).toBe("ERR_VERSION_CONFLICT:promo_not_allowed");
    expect((await as(CS, (db) => inboxThread(db, c.id))).promo).toBe("refused");
    // a normal reply still goes
    expect(await why(sendInboxMessage((fn) => as(CS, fn), key(), c.id, { kind: "text", body: "Harga ada di halaman kami." }, { port: mockInboxPort() }))).toBe("ok");
    // the own number needs no reason and may get it; no consent = the same words
    await write(await wa(pt), "Halo");
    const own = await conv(await wa(pt));
    await as(CS, (db) => updateConversation(db, own.id, { action: "match", patientId: pt }));
    expect((await as(CS, (db) => inboxThread(db, own.id))).promo).toBe("open");
    expect(await promoTo(own.id)).toBe("ok");
    const no = await patient(A, "Pasien Tidak Setuju");
    await write(await wa(no), "Halo");
    const cn = await conv(await wa(no));
    await as(CS, (db) => updateConversation(db, cn.id, { action: "match", patientId: no }));
    expect(await promoTo(cn.id)).toBe("ERR_VERSION_CONFLICT:promo_not_allowed");
    // wrong role, wrong branch, another clinic
    expect(await why(as(AU, (db) => updateConversation(db, cn.id, { action: "match", patientId: no })))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    expect(await why(as(MGR2, (db) => updateConversation(db, cn.id, { action: "match", patientId: no })))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    expect(await promoTo(cn.id, BFO)).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
  });
});

describe("P27 BERHENTI and STOP", () => {
  it("only the whole message counts", () => {
    for (const t of ["BERHENTI", "stop", " Stop. ", "STOP PROMO", "berhenti promosi!"]) expect(isStop(t), t).toBe(true);
    for (const t of ["Kapan saya bisa berhenti pakai krim?", "jangan stop", "", "konfirmasi", null]) expect(isStop(t), String(t)).toBe(false);
  });

  it("withdraws at once without a staff member, stops queued promos and the survey, twice is once, and the chat shows it", async () => {
    const pt = await patient(A, "Pasien Berhenti");
    await consent(pt);
    const queued = await enqueue(pt);
    const id = wamid();
    expect(await write(await wa(pt), "Stop", nowSec(), id)).toEqual({ status: 200, outcomes: ["processed"] });
    expect(await write(await wa(pt), "Stop", nowSec(), id)).toEqual({ status: 200, outcomes: ["duplicate"] });
    expect(await live(pt)).toBe(0);
    const row = (await as(FO, (db) => patientConsents(db, pt))).find((x) => x.purpose === "marketing_wa");
    expect(row).toMatchObject({ withdrawnBy: null, withdrawnAs: null, withdrawChannel: "whatsapp" });
    expect((await h.admin.query(`select count(*)::int c from domain_events where aggregate_id = $1 and payload ->> 'change' = 'withdrawn'`, [row!.id])).rows[0].c).toBe(1);
    const c = await conv(await wa(pt));
    expect(c.stop_requested_at).not.toBeNull();
    expect((await as(CS, (db) => inboxThread(db, c.id))).conversation.stop_requested_at).not.toBeNull();
    await runOutboundDispatch(worker, { now: noon(), port: mockInboxPort() });
    expect(await state(queued)).toEqual({ state: "skipped", skip_reason: "consent_withdrawn" });
    // the survey stops too, the aftercare does not
    await closedVisit(A, pt, wib(600, 15), DOC, FO, svc);
    await runAutomationScan(worker, wib(601, 9));
    await runAutomationScan(worker, wib(607, 9));
    expect(await scenarios(pt)).toEqual(["aftercare"]);
    // a new consent after the stop counts again
    await new Promise((r) => setTimeout(r, 1100));
    await consent(pt);
    expect((await h.admin.query(`select promo_allowed($1, $2) ok`, [A.tenantId, pt])).rows[0].ok).toBe(true);
  });

  it("reaches every patient of the clinic with that number, matched or not; another number and another clinic keep their consent", async () => {
    const [mother, child, other] = [await patient(A, "Ibu Satu Nomor"), await patient(A, "Anak Satu Nomor"), await patient(A, "Nomor Lain")];
    const theirs = await patient(B, "Pasien Klinik Lain");
    const shared = await phoneOf(mother);
    for (const [t, pt] of [[A, child], [B, theirs]] as const)
      await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value, is_primary) values ($1, $2, 'phone', $3, false)`, [t.tenantId, pt, shared]);
    for (const pt of [mother, child, other]) await consent(pt);
    const bOwner = await person(B, "owner");
    const bText = (await as(bOwner, (db) => publishConsentText(db, { purpose: "marketing_wa", body: "Saya setuju menerima promosi klinik." }))).id;
    await as(BFO, (db) => grantConsent(db, key(), { patientId: theirs, purpose: "marketing_wa", textId: bText, channel: "in_person" }));
    expect(await Array.fromAsync([mother, child, other, theirs], live)).toEqual([1, 1, 1, 1]);
    await write(shared.slice(1), "BERHENTI");
    expect(await Array.fromAsync([mother, child, other, theirs], live)).toEqual([0, 0, 1, 1]);
  });

  it("a stop that arrives late leaves a newer consent; a button payload counts; a bad signature, an echo and a longer sentence change nothing", async () => {
    const pt = await patient(A, "Pasien Telat");
    await consent(pt);
    await write(await wa(pt), "BERHENTI", nowSec() - 7200); // written two hours before the consent
    expect(await live(pt)).toBe(1);
    expect((await h.admin.query(`select promo_allowed($1, $2) ok`, [A.tenantId, pt])).rows[0].ok).toBe(true);
    const from = await wa(pt);
    expect((await deliver(inboundText(META, { id: wamid(), from, text: "STOP", at: nowSec() }), true)).status).toBe(401);
    await deliver(echoText(META, { id: wamid(), to: from, text: "STOP", at: nowSec() }));
    await write(from, "Kapan promo ini berhenti?");
    expect(await live(pt)).toBe(1);
    await deliver(inboundButton(META, { id: wamid(), from, text: "Berhenti promo", payload: "STOP", at: nowSec() }));
    expect(await live(pt)).toBe(0);
    // out of order: an older message after the stop does not reopen anything
    await write(from, "BERHENTI", nowSec() - 3600);
    expect(new Date((await conv(from)).stop_requested_at).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("the handler is unbound only and needs a stored inbound message", async () => {
    const call = (p: object) => worker.query(`select promo_stop_handle($1::jsonb) r`, [JSON.stringify(p)]).then((r) => r.rows[0].r, (e) => `raw:${e.code}`);
    expect(await as(CS, (db) => db.query(`select promo_stop_handle('{"provider_message_id":"x"}'::jsonb)`)).then(() => "ok", (e) => `raw:${e.code}`)).toBe("raw:42501");
    expect(await call({ phone_number_id: pnid, provider_message_id: "wamid.none" })).toBe("no_message");
    expect(await call({ phone_number_id: pnid, provider_message_id: "x", tenant_id: B.tenantId })).toBe("raw:22023");
  });
});

const born = (years: number, days = 0, now = Date.now()) => {
  const d = new Date(wibDay(new Date(now + days * 86_400_000)));
  const month = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  if (d.getUTCMonth() !== month) d.setUTCDate(0); // 29 February becomes 28 February
  return d.toISOString().slice(0, 10);
};

describe("P27 under 18", () => {
  it("uses valid birth dates even when today or ten days ago was 29 February in Jakarta", () => {
    expect(born(17, 0, Date.parse("2028-03-01T00:05:00+07:00"))).toBe("2011-03-01");
    expect(born(17, 0, Date.parse("2028-02-29T12:00:00+07:00"))).toBe("2011-02-28");
    expect(born(18, -10, Date.parse("2028-03-10T12:00:00+07:00"))).toBe("2010-02-28");
  });
  it("a 17-year-old cannot give the consent and gets no promo, whoever agreed; at 18 the own consent replaces the old one", async () => {
    const young = await patient(A, "Pasien Tujuh Belas", born(17));
    expect(await consent(young)).toMatchObject({ ok: false, code: "under_age" });
    // a consent recorded for a minor before this rule
    const eighteen = await patient(A, "Pasien Delapan Belas", born(18, -10));
    const grant = (pt: string, at: string) => h.admin.query(`insert into consents (tenant_id, patient_id, consent_text_id, purpose, granted_at, granted_by, granted_as, grant_channel)
      values ($1, $2, $3, 'marketing_wa', $4, $5, 'fo_cashier', 'in_person')`, [A.tenantId, pt, text, at, FO.staffId]);
    const old = async (pt: string) => { await h.admin.query("set session_replication_role = replica"); try { await paused(["consents"], () => grant(pt, new Date(Date.now() - 200 * 86_400_000).toISOString())); } finally { await h.admin.query("set session_replication_role = origin"); } };
    await old(young); await old(eighteen);
    await expect(enqueue(young)).rejects.toThrow(/no_marketing_consent/);
    await expect(enqueue(eighteen)).rejects.toThrow(/no_marketing_consent/);
    expect(await consent(eighteen)).toMatchObject({ ok: true });
    expect(await live(eighteen)).toBe(1);
    expect(await enqueue(eighteen)).toBeTruthy();
    // a second press answers that it is active
    expect(await consent(eighteen)).toMatchObject({ ok: false, code: "already_granted" });
  });
  it("the profile asks at 18", () => {
    const c = (purpose: string, grantedAt: string, withdrawnAt: string | null = null) => ({ purpose, grantedAt, withdrawnAt });
    const now = "2026-12-24T03:00:00Z";
    const young = c("marketing_wa", "2026-01-01T00:00:00Z");
    expect(ownConsent("2009-12-25", [young], now)).toEqual({ minor: true, old: [], ask: false });
    expect(ownConsent("2008-12-24", [young], now)).toEqual({ minor: false, old: ["marketing_wa"], ask: true });
    // however late the first visit after the birthday is, and until each one is signed again or withdrawn
    expect(ownConsent("2000-12-24", [c("care_notice", "2018-01-01T00:00:00Z"), c("marketing_wa", "2026-12-23T20:00:00Z")], now)).toEqual({ minor: false, old: ["care_notice"], ask: true });
    expect(ownConsent("2008-12-23", [c("care_notice", "2026-01-01T00:00:00Z", "2026-12-23T20:00:00Z"), c("care_notice", "2026-12-23T20:00:00Z")], now).ask).toBe(false);
    expect(ownConsent("1990-01-01", [young], now)).toEqual({ minor: false, old: [], ask: false });
  });
});

describe("P27 care or promo", () => {
  it("each scenario has its own template; the check-up reminder only when the doctor asked; the survey names the date and branch", async () => {
    const pt = await patient(A, "Pasien Dua Jenis");
    const v = await closedVisit(A, pt, wib(700, 15), DOC, FO, svc);
    await runAutomationScan(worker, wib(707, 9)); // kepuasan
    const rows = async () => (await h.admin.query(`select x.scenario, x.state, x.skip_reason, o.purpose, o.id, t.name from automation_occurrences x left join outbound_messages o on o.id = x.outbound_id
      left join wa_templates t on t.id = o.template_id where x.patient_id = $1`, [pt])).rows;
    const survey = (await rows()).find((r) => r.scenario === "kepuasan");
    expect(survey).toMatchObject({ purpose: "care_reminder", name: "survei_kunjungan" });
    const params = (await h.admin.query(`select outbound_params(o) p from outbound_messages o where id = $1`, [survey.id])).rows[0].p as string[];
    expect(params).toEqual(["Pasien Dua Jenis", expect.stringContaining("Kemang"), expect.stringMatching(/^\d{1,2} [A-Z][a-z]+ 203\d$/)]);
    expect(params.join(" ")).not.toMatch(/Facial|Glow/);
    // rencana is a promo: without consent it is skipped
    await runAutomationScan(worker, wib(714, 9));
    expect((await rows()).find((r) => r.scenario === "rencana")).toMatchObject({ state: "skipped", skip_reason: "no_consent" });
    // no check-up asked: nothing on H+21
    await runAutomationScan(worker, wib(721, 9));
    expect((await rows()).some((r) => r.scenario === "belum_jadwal")).toBe(false);
    const ex = (await h.admin.query(`select id from treatment_executions where visit_id = $1`, [v])).rows[0].id as string;
    await h.admin.query(`insert into control_visit_requests (tenant_id, branch_id, visit_id, execution_id, wanted_on, asked_by, asked_as) values ($1, $2, $3, $4, $5, $6, 'doctor')`,
      [A.tenantId, A.b1, v, ex, dayOf(730), DOC.staffId]);
    await runAutomationScan(worker, wib(721, 10));
    expect((await rows()).find((r) => r.scenario === "belum_jadwal")).toMatchObject({ purpose: "care_reminder", name: "kontrol_dokter", state: "queued" });
    // with consent the plan is a promo message with name and branch
    const yes = await patient(A, "Pasien Rencana Promo");
    await consent(yes);
    await closedVisit(A, yes, wib(740, 15), DOC, FO, svc);
    await runAutomationScan(worker, wib(754, 9));
    const plan = (await h.admin.query(`select o.purpose, t.name, outbound_params(o) p from automation_occurrences x join outbound_messages o on o.id = x.outbound_id
      join wa_templates t on t.id = o.template_id where x.patient_id = $1 and x.scenario = 'rencana'`, [yes])).rows[0];
    expect(plan).toMatchObject({ purpose: "promo", name: "rencana_perawatan", p: ["Pasien Rencana Promo", expect.stringContaining("Kemang")] });
  });
});

describe("P27 reviews", () => {
  it("score 2 and score 5 get the same link once in 12 months; a low score still makes the task; no consent or under 18 gets none", async () => {
    const low = await patient(A, "Pasien Nilai Dua"); const high = await patient(A, "Pasien Nilai Lima"); const none = await patient(A, "Pasien Tanpa Setuju Ulasan");
    await consent(low); await consent(high);
    const [v2, v5] = [await closedVisit(A, low, wib(800, 15), DOC, FO, svc), await closedVisit(A, high, wib(800, 15), DOC, FO, svc)];
    await closedVisit(A, none, wib(800, 15), DOC, FO, svc);
    await as(MGR, (db) => recordSurvey(db, key(), { visitId: v2, score: 2 }));
    await as(MGR, (db) => recordSurvey(db, key(), { visitId: v5, score: 5 }));
    expect((await h.admin.query(`select score, review_eligible, followup_id is not null task from surveys where visit_id = any($1) order by score`, [[v2, v5]])).rows)
      .toEqual([{ score: 2, review_eligible: false, task: true }, { score: 5, review_eligible: false, task: false }]);
    await runAutomationScan(worker, wib(803, 9));
    await runAutomationScan(worker, wib(803, 10));
    const link = async (pt: string) => (await h.admin.query(`select x.state, o.purpose, t.name, o.source_kind from automation_occurrences x join outbound_messages o on o.id = x.outbound_id
      join wa_templates t on t.id = o.template_id where x.patient_id = $1 and x.scenario = 'ulasan'`, [pt])).rows;
    expect(await link(low)).toEqual([{ state: "queued", purpose: "promo", name: "ajakan_ulasan", source_kind: "patient" }]);
    expect(await link(high)).toEqual(await link(low));
    expect(await scenarios(none)).toEqual([]);
    // another visit within 12 months: no second link
    await closedVisit(A, low, wib(900, 15), DOC, FO, svc);
    await runAutomationScan(worker, wib(903, 9));
    expect(await link(low)).toHaveLength(1);
  });
});

describe("P27 refill", () => {
  it("a cosmetic with days of supply only: quantity counts, the value on the day of handover counts, a prescription item, a medicine and no value give nothing", async () => {
    const si = await stockId(cream);
    const go = async (name: string) => { const pt = await patient(A, name); await consent(pt); return pt; };
    const [one, two, rx, med] = [await go("Pasien Satu Tube"), await go("Pasien Dua Tube"), await go("Pasien Resep"), await go("Pasien Obat Bebas")];
    await handed(one, cream, wib(1000, 10)); await handed(two, cream, wib(1000, 10), 2); await handed(rx, cream, wib(1000, 10), 1, true); await handed(med, drug, wib(1000, 10));
    await runAutomationScan(worker, wib(1025, 9)); // 1000 + 30 - 5
    expect([await scenarios(one), await scenarios(two)]).toEqual([["isi_ulang"], []]);
    await runAutomationScan(worker, wib(1055, 9)); // 1000 + 60 - 5
    expect(await scenarios(two)).toEqual(["isi_ulang"]);
    expect([await scenarios(rx), await scenarios(med)]).toEqual([[], []]);
    // Scan on the exact day a 30-day supply would be due (30 - 5), even before 07:00 WIB.
    const early = await go("Pasien Sebelum Aturan");
    const at = new Date(`${wibDay(new Date())}T10:00:00+07:00`);
    const handover = await handed(early, cream, new Date(at.getTime() - 25 * 86_400_000));
    const due = await h.admin.query(`select ((handed_at at time zone 'Asia/Jakarta')::date + 25)::text as day from dispensings where id = $1`, [handover]);
    expect(due.rows).toEqual([{ day: wibDay(at) }]);
    await runAutomationScan(worker, at);
    expect(await scenarios(early)).toEqual([]); // the first supply rule was set after this handover
    expect(await as(PH, (db) => refillDays(db, si))).toEqual({ allowed: true, can_set: true, days: 30 });
  });

  it("who sets it: pharmacist, purchasing, Admin Pusat; not another role, not for a medicine, not from another clinic; a double click is one row", async () => {
    const si = await stockId(cream); const med = await stockId(drug);
    const k = key();
    const first = await as(BUY, (db) => setRefillDays(db, k, si, 45));
    expect(await as(BUY, (db) => setRefillDays(db, k, si, 45))).toEqual({ id: first.id, replayed: true });
    expect((await h.admin.query(`select count(*)::int c from stock_refill_days where command_key = $1`, [k])).rows[0].c).toBe(1);
    expect(await why(as(BUY, (db) => setRefillDays(db, k, si, 46)))).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
    await as(AP, (db) => setRefillDays(db, key(), si, null));
    expect((await as(OWN, (db) => refillDays(db, si))).days).toBeNull();
    expect(await why(as(PH, (db) => setRefillDays(db, key(), med, 30)))).toBe("ERR_INVALID_INPUT:refill_not_allowed");
    expect((await as(PH, (db) => refillDays(db, med))).allowed).toBe(false);
    for (const d of [0, 366]) expect(await code(as(PH, (db) => setRefillDays(db, key(), si, d)))).toBe("ERR_INVALID_INPUT");
    for (const p of [FO, CS, DOC, MGR, AU]) expect(await code(as(p, (db) => setRefillDays(db, key(), si, 30))), p.role).toBe("ERR_FORBIDDEN");
    expect(await code(as(BPH, (db) => setRefillDays(db, key(), si, 30)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BPH, (db) => refillDays(db, si)))).toBe("ERR_NOT_FOUND");
    expect(await raw(`update stock_refill_days set days = 1`)).toBe("raw:42501");
    expect(await raw(`truncate stock_refill_days`)).toBe("raw:42501");
    expect(await as(PH, (db) => db.query(`select * from stock_refill_days`)).then(() => "ok", (e) => `raw:${e.code}`)).toBe("raw:42501"); // only through the reader
  });
});

describe("P27 the guardian's document", () => {
  it("is kept with the guardian and read back; an unknown one is refused", async () => {
    const reg = (document: string | null, i: number) => as(FO, (db) => registerPatient(db, { full_name: `Anak Wali ${i}`, birth_date: `2015-04-0${i}`, sex: "female",
      phone: `+62857111100${i}0`, identity_type: "nik", religion: "islam", occupation: "Pelajar", education: "sd", marital_status: "belum_kawin", branch_id: A.b1,
      guardian: { name: "Ibu Sintetis", relation: "ibu", phone: null, document } }, { enc: "v1.1.aa.bb.cc", bidx: createHash("sha256").update(`g${i}`).digest("base64url").slice(0, 43) }, null));
    const ok = await reg("kartu_keluarga", 1);
    if (!ok.ok) throw new Error(ok.code);
    expect((await as(FO, (db) => getPatient(db, ok.patientId)))?.guardians[0]).toMatchObject({ relation: "ibu", document: "kartu_keluarga" });
    const none = await reg(null, 2);
    if (!none.ok) throw new Error(none.code);
    expect((await as(FO, (db) => getPatient(db, none.patientId)))?.guardians[0].document).toBeNull();
    expect(await code(reg("sim", 3))).toBe("ERR_INVALID_INPUT");
  });
});

// ── Review of 0243 (0246) ────────────────────────────────────────────────────────────────────────────────────────
describe("P27 repairs", () => {
  beforeAll(() => counsel(OWN, "approved"));
  it("a stop from a chat nobody was matched to counts when it is matched, and the patient can agree again", async () => {
    const pt = await patient(A, "Pasien Nomor Baru");
    await consent(pt);
    const from = "6285700000099"; // not on any patient
    await write(from, "BERHENTI");
    expect(await live(pt)).toBe(1);
    const c = await conv(from);
    await as(CS, (db) => updateConversation(db, c.id, { action: "match", patientId: pt, reason: "nomor_baru" }));
    expect(await live(pt)).toBe(0);
    expect((await as(FO, (db) => patientConsents(db, pt))).find((x) => x.purpose === "marketing_wa")).toMatchObject({ withdrawnBy: null, withdrawChannel: "whatsapp" });
    expect((await as(CS, (db) => inboxThread(db, c.id))).conversation.stop_requested_at).not.toBeNull();
    expect(await consent(pt)).toMatchObject({ ok: true });
    expect((await h.admin.query(`select promo_allowed($1, $2) ok`, [A.tenantId, pt])).rows[0].ok).toBe(true);
    // the notice in the chat ends with the newer consent; matching again leaves that consent alone
    expect((await as(CS, (db) => inboxThread(db, c.id))).conversation.stop_requested_at).toBeNull();
    await as(CS, (db) => updateConversation(db, c.id, { action: "match", patientId: pt, reason: "nomor_baru" }));
    expect(await live(pt)).toBe(1);
  });

  it("a number with a stop that is added to the patient later: the blocked consent can be replaced", async () => {
    const pt = await patient(A, "Pasien Ganti Nomor");
    await consent(pt);
    const from = "6285700000098";
    await write(from, "STOP");
    await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value, is_primary) values ($1, $2, 'phone', $3, false)`, [A.tenantId, pt, `+${from}`]);
    await expect(enqueue(pt)).rejects.toThrow(/no_marketing_consent/);
    expect(await consent(pt)).toMatchObject({ ok: true });
    expect(await live(pt)).toBe(1);
    expect(await enqueue(pt)).toBeTruthy();
    expect(await consent(pt)).toMatchObject({ ok: false, code: "already_granted" });
  });

  it("at 18 the patient signs the care notice again; an adult's care notice still cannot be ended", async () => {
    const [grown, young, adult] = [await patient(A, "Pasien Baru Dewasa", born(18, -10)), await patient(A, "Pasien Masih Anak", born(16)), await patient(A, "Pasien Dewasa Lama")];
    const care = (await as(OWN, (db) => publishConsentText(db, { purpose: "care_notice", body: "Pemberitahuan layanan." }))).id;
    const grant = (pt: string) => as(FO, (db) => grantConsent(db, key(), { patientId: pt, purpose: "care_notice", textId: care, channel: "in_person" }));
    await h.admin.query("set session_replication_role = replica");
    try {
      for (const pt of [grown, young, adult]) await paused(["consents"], () => h.admin.query(`insert into consents (tenant_id, patient_id, consent_text_id, purpose, granted_at, granted_by, granted_as, grant_channel)
        values ($1, $2, $3, 'care_notice', $4, $5, 'fo_cashier', 'in_person')`, [A.tenantId, pt, care, new Date(Date.now() - 200 * 86_400_000).toISOString(), FO.staffId]));
    } finally {
      await h.admin.query("set session_replication_role = origin");
    }
    expect(await grant(grown)).toMatchObject({ ok: true });
    expect(await grant(grown)).toMatchObject({ ok: false, code: "already_granted" });
    const rows = (await as(FO, (db) => patientConsents(db, grown))).filter((x) => x.purpose === "care_notice");
    expect(rows.map((x) => x.withdrawnAt === null)).toEqual([true, false]);
    for (const pt of [young, adult]) expect(await grant(pt)).toMatchObject({ ok: false, code: "already_granted" });
    for (const pt of [young, adult]) expect(await raw(`update consents set withdrawn_at = clock_timestamp(), withdrawn_by = granted_by, withdrawn_as = granted_as, withdraw_channel = 'paper', withdraw_reason = 'uji' where patient_id = $1`, [pt])).toBe("raw:42501");
  });

  it("the review request is never sent by hand: not offered, refused in Pesan, in the queue and in a campaign", async () => {
    const pt = await patient(A, "Pasien Ulasan Manual");
    await consent(pt);
    await write(await wa(pt), "Halo");
    const c = await conv(await wa(pt));
    const t = await as(CS, (db) => inboxThread(db, c.id));
    expect(t.promo).toBe("open");
    expect(t.templates.map((x) => x.name)).toContain("promo_bulan_ini");
    expect(t.templates.map((x) => x.name)).not.toContain("ajakan_ulasan");
    const id = await tplId("ajakan_ulasan");
    expect(await why(sendInboxMessage((fn) => as(CS, fn), key(), c.id, { kind: "template", templateId: id, params: ["a", "b"] }, { port: mockInboxPort() }))).toBe("ERR_VERSION_CONFLICT:review_template");
    await expect(enqueue(pt, "ajakan_ulasan")).rejects.toThrow(/review_template/);
  });

  it("refill: never on the day of the sale, one reminder for the last purchase, one per product, and a huge quantity does not stop the scan", async () => {
    const si = await stockId(cream);
    const go = async (name: string) => { const pt = await patient(A, name); await consent(pt); return pt; };
    await as(PH, (db) => setRefillDays(db, key(), si, 4)); // shorter than the 5 days of SET-19
    const short = await go("Pasien Produk Pendek");
    await handed(short, cream, wib(1200, 10));
    for (const d of [1199, 1200, 1201]) await runAutomationScan(worker, wib(d, 12));
    expect(await scenarios(short)).toEqual([]);
    await runAutomationScan(worker, wib(1202, 9)); // half of the supply
    expect(await scenarios(short)).toEqual(["isi_ulang"]);
    await as(PH, (db) => setRefillDays(db, key(), si, 30));
    const again = await go("Pasien Beli Lagi");
    await handed(again, cream, wib(1300, 10));
    await handed(again, cream, wib(1320, 10));
    await runAutomationScan(worker, wib(1325, 9)); // the first tube: bought again since
    expect(await scenarios(again)).toEqual([]);
    await runAutomationScan(worker, wib(1345, 9));
    expect(await scenarios(again)).toEqual(["isi_ulang"]);
    const huge = await go("Pasien Jumlah Besar"); const normal = await go("Pasien Sesudahnya");
    await handed(huge, cream, wib(1400, 10), 1_000_000_000);
    await handed(normal, cream, wib(1400, 10));
    await runAutomationScan(worker, wib(1425, 9));
    expect([await scenarios(huge), await scenarios(normal)]).toEqual([[], ["isi_ulang"]]);
  });

  it("a plan reminder queued as care before 0243 is not sent any more", async () => {
    const pt = await patient(A, "Pasien Antrean Lama");
    const old = async (k: string, tplName: string) => {
      const o = (await h.admin.query(`select public.outbound_enqueue_do($1, $2, 'care_reminder', $3, $4, $5, 'followup', $6, $7, null, null, $8) id`,
        [A.tenantId, k, pt, A.b1, await tplId(tplName), crypto.randomUUID(), dayOf(1500), wib(1500, 9)])).rows[0].id as string;
      return o;
    };
    const plan = await old(`auto:rencana:${key()}:14`, "tindak_lanjut_perawatan");
    const back = await old(`auto:belum_jadwal:${key()}:21`, "tindak_lanjut_perawatan");
    const asked = await old(`auto:belum_jadwal:${key()}:21`, "kontrol_dokter");
    const care = await old(`auto:aftercare:${key()}:1`, "tindak_lanjut_perawatan");
    const file = readdirSync("drizzle").find((f) => f.endsWith("_promo_rules_repairs.sql"))!;
    const step = readFileSync(`drizzle/${file}`, "utf8").split("--> statement-breakpoint").find((x) => x.includes("One data step"))!;
    await h.admin.query(step);
    expect([await state(plan), await state(back)]).toEqual([{ state: "skipped", skip_reason: "campaign_locked" }, { state: "skipped", skip_reason: "campaign_locked" }]);
    expect([(await state(asked)).state, (await state(care)).state]).toEqual(["queued", "queued"]);
    expect((await h.admin.query(`select count(*)::int c from domain_events where type = 'OutboundMessageSkipped' and aggregate_id = any($1)`, [[plan, back]])).rows[0].c).toBe(2);
  });
});

describe("P27 at the edges", () => {
  it("the 18th birthday starts at 00.00 WIB, for the consent and for the promo", async () => {
    const pt = await patient(A, "Pasien Tengah Malam", "2008-08-20");
    const at = async (granted: string) => {
      await h.admin.query("set session_replication_role = replica");
      try {
        await paused(["consents"], async () => {
          await h.admin.query(`delete from consents where patient_id = $1`, [pt]);
          await h.admin.query(`insert into consents (tenant_id, patient_id, consent_text_id, purpose, granted_at, granted_by, granted_as, grant_channel)
            values ($1, $2, $3, 'marketing_wa', $4, $5, 'fo_cashier', 'in_person')`, [A.tenantId, pt, text, granted, FO.staffId]);
        });
      } finally {
        await h.admin.query("set session_replication_role = origin");
      }
      return (await h.admin.query(`select promo_allowed($1, $2) ok`, [A.tenantId, pt])).rows[0].ok;
    };
    expect(await at("2026-08-19T16:59:59Z")).toBe(false); // 19 August, 23.59.59 WIB
    expect(await at("2026-08-19T17:00:00Z")).toBe(true); // 20 August, 00.00 WIB
  });

  it("two scans at once, two presses at once and two stops at once each count once", async () => {
    const pt = await patient(A, "Pasien Bersamaan");
    const two = await Promise.all([consent(pt), consent(pt)]);
    expect(two.map((x) => x.ok).sort()).toEqual([false, true]);
    await closedVisit(A, pt, wib(1600, 15), DOC, FO, svc);
    await closedVisit(A, pt, wib(1600, 17), DOC, FO, svc); // two visits on one day: one review request
    await Promise.all([runAutomationScan(worker, wib(1603, 9)), runAutomationScan(worker, wib(1603, 9))]);
    expect((await scenarios(pt)).filter((x) => x === "ulasan")).toEqual(["ulasan"]);
    const from = await wa(pt);
    expect((await Promise.all([write(from, "STOP"), write(from, "BERHENTI")])).map((x) => x.status)).toEqual([200, 200]);
    expect(await live(pt)).toBe(0);
    expect((await h.admin.query(`select count(*)::int c from domain_events where payload ->> 'patient_id' = $1 and payload ->> 'change' = 'withdrawn'`, [pt])).rows[0].c).toBe(1);
  });
});

describe("the stop button of WhatsApp itself (webhook field user_preferences, 0263)", () => {
  const press = (from: string | undefined, value: string, at = nowSec()) => deliver(preferenceEvent(META, { from, value, at }));
  const receipts = async (since: Date) => (await h.admin.query(`select * from meta_webhook_receipts where kind = 'preference' and received_at >= $1 order by received_at, id`, [since])).rows;

  it("stop withdraws once without a staff member, a replay is a duplicate, and nothing of the person stays in the receipt", async () => {
    const pt = await patient(A, "Pasien Tombol Berhenti");
    await consent(pt);
    const from = await wa(pt);
    await write(from, "Halo");
    const chat = (await conv(from)).id as string;
    const queued = await enqueue(pt);
    const t0 = new Date();
    const at = nowSec();
    expect(await press(from, "stop", at)).toEqual({ status: 200, outcomes: ["processed"] });
    expect(await press(from, "stop", at)).toEqual({ status: 200, outcomes: ["duplicate"] });
    expect(await live(pt)).toBe(0);
    expect((await as(FO, (db) => patientConsents(db, pt))).find((x) => x.purpose === "marketing_wa")).toMatchObject({ withdrawnBy: null, withdrawnAs: null, withdrawChannel: "whatsapp" });
    expect((await h.admin.query(`select count(*)::int c from domain_events where payload ->> 'patient_id' = $1 and payload ->> 'change' = 'withdrawn'`, [pt])).rows[0].c).toBe(1);
    expect((await as(CS, (db) => inboxThread(db, chat))).conversation.stop_requested_at).not.toBeNull();
    await runOutboundDispatch(worker, { now: noon(), port: mockInboxPort() });
    expect(await state(queued)).toEqual({ state: "skipped", skip_reason: "consent_withdrawn" });
    const rows = await receipts(t0);
    expect(rows.map((r) => [r.state, r.tenant_id, r.raw_payload_enc])).toEqual([["processed", A.tenantId, null], ["duplicate", A.tenantId, null]]);
    expect(JSON.stringify(rows)).not.toContain(from);
    // the id cannot be found again by trying every number: a hash without the app secret does not give it
    for (const parts of [[pnid, from, "stop", at], ["pref", pnid, from, "stop", at]]) expect(rows[0].provider_event_id).not.toBe(`pref:${createHash("sha256").update(parts.join("|")).digest("hex")}`);
  });

  it("resume never gives a consent back; an old stop leaves a newer consent; stop after resume counts, in any order of arrival", async () => {
    const pt = await patient(A, "Pasien Nyalakan Lagi");
    await consent(pt);
    const from = await wa(pt);
    expect((await press(from, "stop", nowSec() - 7200)).outcomes).toEqual(["processed"]); // pressed two hours before the consent
    expect((await press(from, "resume", nowSec() - 3600)).outcomes).toEqual(["processed"]);
    expect(await live(pt)).toBe(1);
    const at = nowSec();
    await press(from, "stop", at);
    await press(from, "resume", at - 60); // arrives late
    await press(from, "resume", at + 1);
    expect(await live(pt)).toBe(0);
    expect((await h.admin.query(`select promo_allowed($1, $2) ok`, [A.tenantId, pt])).rows[0].ok).toBe(false);
    await new Promise((r) => setTimeout(r, 1100));
    expect(await consent(pt)).toMatchObject({ ok: true }); // asked again by the clinic
    expect(await live(pt)).toBe(1);
  });

  it("without a chat every patient with the number is reached, never another clinic; an unknown number of the clinic is dropped", async () => {
    const [mine, child, theirs] = [await patient(A, "Ibu Tombol"), await patient(A, "Anak Tombol"), await patient(B, "Klinik Lain Tombol")];
    const shared = await phoneOf(mine);
    for (const [t, pt] of [[A, child], [B, theirs]] as const) await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value, is_primary) values ($1, $2, 'phone', $3, false)`, [t.tenantId, pt, shared]);
    for (const pt of [mine, child]) await consent(pt);
    const bText = (await h.admin.query(`select id from consent_texts where tenant_id = $1 and purpose = 'marketing_wa' order by version desc limit 1`, [B.tenantId])).rows[0].id as string;
    await as(BFO, (db) => grantConsent(db, key(), { patientId: theirs, purpose: "marketing_wa", textId: bText, channel: "in_person" }));
    const lost = preferenceEvent({ ...META, phoneNumberId: "990000000099" }, { from: shared.slice(1), value: "stop", at: nowSec() });
    expect((await deliver(lost)).outcomes).toEqual(["dropped_unknown_route"]);
    expect(await Array.fromAsync([mine, child, theirs], live)).toEqual([1, 1, 1]);
    expect((await press(shared.slice(1), "stop")).outcomes).toEqual(["processed"]);
    expect(await Array.fromAsync([mine, child, theirs], live)).toEqual([0, 0, 1]);
  });

  it("a bad signature changes nothing; an event without a number, with another value or category is refused alone and the rest goes on", async () => {
    const pt = await patient(A, "Pasien Paket Kiriman");
    await consent(pt);
    const from = await wa(pt);
    const ev = (o: Partial<Parameters<typeof preferenceEvent>[1]>) => preferenceEvent(META, { from, value: "stop", at: nowSec(), ...o });
    expect(await deliver(ev({}), true)).toEqual({ status: 401, outcomes: ["rejected_signature"] });
    expect(await live(pt)).toBe(1);
    expect(await deliver(batch(ev({ from: undefined }), ev({ value: "pause" }), ev({ category: "other" }), inboundText(META, { id: wamid(), from, text: "Halo", at: nowSec() }), ev({}))))
      .toEqual({ status: 200, outcomes: ["refused", "refused", "refused", "processed", "processed"] });
    expect(await live(pt)).toBe(0);
  });

  it("two deliveries at once withdraw once; the handler is unbound only and takes no clinic from its caller", async () => {
    const pt = await patient(A, "Pasien Tombol Ganda");
    await consent(pt);
    const [from, at] = [await wa(pt), nowSec()];
    expect((await Promise.all([press(from, "stop", at), press(from, "stop", at)])).flatMap((x) => x.outcomes).sort()).toEqual(["duplicate", "processed"]);
    const p = { provider_event_id: "pref:x", phone_number_id: pnid, body_sha256: "0".repeat(64), contact_wa_id: from, value: "stop", at: new Date().toISOString() };
    const call = (q: { query: (s: string, a: unknown[]) => Promise<unknown> }, x: object) => q.query(`select promo_preference_handle($1::jsonb)`, [JSON.stringify(x)]).then(() => "ok", (e) => `raw:${e.code}`);
    expect(await as(CS, (db) => call(db, p))).toBe("raw:42501");
    expect(await call(worker, { ...p, tenant_id: B.tenantId })).toBe("raw:22023");
  });
});

describe("names for Marketing follow the promo rule (0263)", () => {
  it("lead, survey and automation log hide the person once promos may not go out, although a consent row is still open", async () => {
    const MKT = await person(A, "marketing"); const BMKT = await person(B, "marketing");
    const pt = await patient(A, "Pasien Nama Marketing");
    await consent(pt);
    const { leadId } = await as(CS, (db) => createLead(db, key(), { source: "instagram", branchId: A.b1, patientId: pt } as never));
    const v = await closedVisit(A, pt, wib(1700, 15), DOC, FO, svc);
    await as(MGR, (db) => recordSurvey(db, key(), { visitId: v, score: 4 }));
    await runAutomationScan(worker, wib(1701, 9));
    const occId = (await occ(pt))[0].id as string;
    const surveyId = (await h.admin.query(`select id from surveys where visit_id = $1`, [v])).rows[0].id as string;
    const seen = async (p: P) => {
      const [l, g, s, a] = [await as(p, (db) => leadList(db, "all")), await as(p, (db) => leadGet(db, leadId)), await as(p, (db) => surveyList(db)), await as(p, (db) => automationLog(db))];
      return [l.leads.find((x) => x.id === leadId), g.lead, s.rows.find((x) => x.id === surveyId), a.rows.find((x) => x.id === occId)].map((x) => x?.patient_name ?? null);
    };
    const all = Array(4).fill("Pasien Nama Marketing");
    expect([await seen(MKT), await seen(MGR)]).toEqual([all, all]);
    // a number whose owner stopped promos is added to the patient later: the consent row stays open, promos do not go out
    await write("6285700000055", "STOP");
    await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value, is_primary) values ($1, $2, 'phone', '+6285700000055', false)`, [A.tenantId, pt]);
    expect(await live(pt)).toBe(1);
    expect([await seen(MKT), await seen(MGR)]).toEqual([Array(4).fill(null), all]);
    expect((await as(MKT, (db) => leadGet(db, leadId))).lead).toMatchObject({ consent_masked: true, contact_phone: null, patient_mrn: null, marketing_consent: false });
    expect((await as(BMKT, (db) => leadList(db, "all"))).leads.map((x) => x.id)).not.toContain(leadId);
  });
});

describe("a stop belongs to the number, not to one chat (r-access)", () => {
  const pn2 = "990000000078";
  let second: typeof META;
  const byNumber = async (from: string, pn: string) => (await h.admin.query(`select c.* from conversations c join wa_numbers w on w.id = c.wa_number_id where c.tenant_id = $1 and c.contact_wa_id = $2 and w.phone_number_id = $3`, [A.tenantId, from, pn])).rows[0];
  beforeAll(async () => {
    await counsel(OWN, "approved");
    const waba = (await h.admin.query(`select id from waba_accounts where tenant_id = $1`, [A.tenantId])).rows[0].id as string;
    await as(OWN, (db) => addWaNumber(db, key(), waba, { branchId: A.b2, phoneNumber: "+6281299900078", phoneNumberId: pn2 }, { port: mockWabaGraphPort() }));
    second = { ...META, phoneNumberId: pn2 };
  });
  const chat = (m: typeof META, from: string, t: string) => deliver(inboundText(m, { id: wamid(), from, text: t, at: nowSec() }));

  it("BERHENTI to the other clinic number ends the promos of the patient matched in the first chat", async () => {
    const pt = await patient(A, "Pasien Dua Nomor Klinik");
    await consent(pt);
    const from = "6285700000181"; // not on the patient
    await chat(META, from, "Halo");
    await as(CS, async (db) => updateConversation(db, (await byNumber(from, pnid)).id, { action: "match", patientId: pt, reason: "nomor_kedua" }));
    expect(await live(pt)).toBe(1);
    await chat(second, from, "BERHENTI");
    expect(await live(pt)).toBe(0);
    expect((await byNumber(from, pnid)).stop_requested_at).not.toBeNull();
  });

  it("a stop in one chat counts when the other chat of the number is matched, also a chat that began after it", async () => {
    const pt = await patient(A, "Pasien Chat Kedua");
    await consent(pt);
    const from = "6285700000182";
    await chat(second, from, "STOP");
    await chat(META, from, "Halo"); // a new chat, after the stop
    expect((await byNumber(from, pnid)).stop_requested_at).toBeNull();
    await as(CS, async (db) => updateConversation(db, (await byNumber(from, pnid)).id, { action: "match", patientId: pt, reason: "nomor_kedua" }));
    expect(await live(pt)).toBe(0);
  });

  it("the stop stays with the matched chat: a patient who never agreed to promos counts as someone who refused", async () => {
    const pt = await patient(A, "Pasien Tanpa Promo");
    const from = "6285700000183";
    await chat(second, from, "STOP");
    await chat(META, from, "Halo");
    await as(CS, async (db) => updateConversation(db, (await byNumber(from, pnid)).id, { action: "match", patientId: pt, reason: "nomor_kedua" }));
    expect((await h.admin.query(`select promo_stopped($1, $2) s`, [A.tenantId, pt])).rows[0].s).toBe(true);
  });
});
