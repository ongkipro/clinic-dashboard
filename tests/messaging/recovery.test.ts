// HYG-AUDIT-118, migration 0193: the confirmed messaging defects, each reproduced (the tests fail on the bodies of 0105-0115 and the old
// parser and dispatcher).
//   PR-28: every inbound type is stored; an event that can never be stored is refused by itself (duplicate, mixed batch, bad signature).
//   PR-69 / PR-83: Konfirmasi and Ubah Jadwal answer the H-3 message of the pengingat scenario.
//   PR-69: the claim rechecks the appointment and the 07:00-21:00 window, and a full budget never moves a reminder past its appointment.
//   DEC-106: provider ids with "+" and "/"; a send that did not leave is tried again, an unknown one is not; small batches per clinic.
//   PR-4 / W-05: no promotion to a conversation without a matched patient.
//   PR-31: a failure Meta reports later shows in the Otomasi log and the campaign results.
// The port is the mock adapter or the Cloud adapter with a recorded fetch (DEC-082); the global `fetch` is spied and never called. Synthetic
// data (MIG-2); clocks are passed explicitly.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import type { KekRing } from "../../src/lib/keys/envelope";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { publish } from "../../src/modules/catalog/catalog";
import { runAutomationScan, automationLog } from "../../src/modules/crm/automation/automation";
import { runReminderScan } from "../../src/modules/crm/reminders/reminders";
import { accountEvent, batch, echoOther, inboundButton, inboundImage, inboundListReply, inboundOther, INBOUND_OTHER, inboundText, statusEvent } from "../../src/modules/messaging/inbox/fixtures";
import { type InTx, inboxThread, receiveMetaWebhook, sendInboxMessage, syncTemplates } from "../../src/modules/messaging/inbox/inbox";
import { mockInboxPort, mockMetaAppSecret, signMeta } from "../../src/modules/messaging/inbox/mock";
import { outboundBacklog, runOutboundDispatch } from "../../src/modules/messaging/outbound/outbound";
import { CloudApiError, configuredInboxPort, createCloudInboxPort } from "../../src/modules/messaging/cloud/cloud";
import { mockWabaGraphPort } from "../../src/modules/messaging/waba/mock";
import { addWaNumber, completeWabaSignup, startWabaSignup, wabaStatus } from "../../src/modules/messaging/waba/waba";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { grantConsent, publishConsentText } from "../../src/modules/patients/consents/consents";
import { CommandError } from "../../src/lib/command";
import { TenantJobError } from "../../src/lib/each-tenant";
import { whatsappSending } from "../../src/lib/sending";
import { setWhatsappConfigForTests } from "../../src/modules/messaging/cloud/config";
import { parseWorkerConfig, runWorkerLoop } from "../../src/workers/runner";
import { SKIP } from "../../src/app/(app)/otomasi/labels";
import { outStatus, restrictionText, unansweredText } from "../../src/app/(app)/pesan/labels";
import { anyHour, openPromoGate } from "../crm/promo-gate";
import { createHarness, type Harness, testPool } from "../rls/harness";

vi.mock("../../src/lib/sending", async (original) => {
  const real = await original<typeof import("../../src/lib/sending")>();
  return { ...real, whatsappSending: vi.fn(real.whatsappSending) };
});
vi.mock("../../src/modules/messaging/cloud/cloud", async (original) => {
  const real = await original<typeof import("../../src/modules/messaging/cloud/cloud")>();
  return { ...real, configuredInboxPort: vi.fn(real.configuredInboxPort) };
});
process.env.DEPLOY_ENV = "local";
const RING: KekRing = { current: 1, keys: new Map([[1, Buffer.alloc(32, 8)]]) };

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

async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string, nm: string) =>
    (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Uji') returning id`, [tenantId, c, nm])).rows[0].id as string;
  return { tenantId, b1: await br("RM1", "Kemang"), b2: await br("RM2", "Bintaro") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`rm${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf RM ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
const raw = (sql: string, args: unknown[] = []) => h.admin.query(sql, args).then(() => "ok", (e) => `raw:${e.code}`);
async function paused<R>(tables: string[], fn: () => Promise<R>) {
  for (const t of tables) await h.admin.query(`alter table ${t} disable trigger ${t}_guard`);
  try {
    return await fn();
  } finally {
    for (const t of tables) await h.admin.query(`alter table ${t} enable always trigger ${t}_guard`);
  }
}
async function patient(t: T, name: string, withPhone = true) {
  const id = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation,
       education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis',
       'islam', 'Karyawan', 's1', 'kawin', $3, (select id from staff where tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, name, t.b1])).rows[0].id as string;
  const phone = `62857${String(10000000 + ++seq)}`;
  if (withPhone) await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t.tenantId, id, `+${phone}`]);
  return { id, phone };
}
// A booked appointment at a fixed instant (the guard paused: the booking writer would check rosters and rooms, not this task's subject).
async function appointment(t: T, pt: string, start: Date, by: P, versionId: string, branch = t.b1) {
  return paused(["appointments"], async () => (await h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id,
      performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as) values ($1, $2, $3, $4, $5, $6, $7, 'booked', 'phone', $5, 'fo_cashier') returning id`,
    [t.tenantId, branch, pt, versionId, by.staffId, start, new Date(start.getTime() + 30 * 60_000)])).rows[0].id as string);
}
// A WIB wall-clock instant: `d` days after the base day at hh:mm (the base day is far ahead so no other test's clock interferes).
const BASE = Date.UTC(2031, 0, 6); // a Monday, 00:00 UTC
const wib = (d: number, hh: number, mm = 0) => new Date(BASE + d * 86_400_000 + (hh - 7) * H + mm * 60_000);
async function deliver(body: unknown) {
  const s = JSON.stringify(body);
  return receiveMetaWebhook(worker, s, signMeta(mockMetaAppSecret()!, s));
}
type Wa = { metaWabaId: string; pn: string };
async function connect(t: T, own: P, codeName: string): Promise<Wa> {
  const g = mockWabaGraphPort();
  const { wabaId } = await as(own, (db) => startWabaSignup(db, key(), { onboardingChannel: "cloud_api" }));
  await as(own, (db) => completeWabaSignup(db, wabaId, codeName as never, { port: g }));
  const pn = `5${String(Date.now()).slice(-9)}${++seq}`;
  await as(own, (db) => addWaNumber(db, key(), wabaId, { branchId: t.b1, phoneNumber: `+62812${String(3000000 + seq)}`, phoneNumberId: pn }, { port: g }));
  await as(own, (db) => syncTemplates(db, { port: mockInboxPort() }));
  return { metaWabaId: (await h.admin.query(`select meta_waba_id from waba_accounts where id = $1`, [wabaId])).rows[0].meta_waba_id as string, pn };
}
const rem = async (apt: string) => (await h.admin.query(`select r.* from appointment_reminders r where r.appointment_id = $1 order by r.kind`, [apt])).rows;
const outOf = async (apt: string) => (await h.admin.query(`select *, planned_for::text planned from outbound_messages where source_kind = 'appointment' and source_id = $1
  order by created_at`, [apt])).rows;
const ob = async (id: string) => (await h.admin.query(`select *, planned_for::text planned from outbound_messages where id = $1`, [id])).rows[0];
const apState = async (apt: string) => (await h.admin.query(`select state, state_changed_by from appointments where id = $1`, [apt])).rows[0];

async function limit(t: T, n: number) {
  await paused(["waba_accounts"], () => h.admin.query(`update waba_accounts set portfolio_messaging_limit = $2 where tenant_id = $1 and state <> 'revoked'`, [t.tenantId, n]));
}
const mid = () => `wamid.RC${Date.now()}${++seq}`;
const nowSec = () => Math.floor(Date.now() / 1000);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const tplId = async (t: T, name: string) => (await h.admin.query(`select id from wa_templates where tenant_id = $1 and name = $2`, [t.tenantId, name])).rows[0].id as string;
const conv = async (t: T, from: string) => (await h.admin.query(`select * from conversations where tenant_id = $1 and contact_wa_id = $2`, [t.tenantId, from])).rows[0];
// a queued message without an appointment behind it (source ids are free): only the queue's own rules apply
async function queued(t: T, plannedFor: Date, o: { apt?: string; pt?: string } = {}) {
  const pt = o.pt ?? (await patient(t, "Pasien Antrean Sintetis")).id;
  return (await h.admin.query(`select public.outbound_enqueue_do($1, $2, 'care_reminder', $3, $4, $5, 'appointment', $6, ($7::timestamptz at time zone 'Asia/Jakarta')::date, null, null, now()) id`,
    [t.tenantId, `rc-${key()}`, pt, t.b1, await tplId(t, "pengingat_janji"), o.apt ?? key(), plannedFor])).rows[0].id as string;
}
const cancel = (apt: string) => paused(["appointments"], () => h.admin.query(`update appointments set state = 'cancelled', state_reason = 'Batal uji', state_changed_at = now(),
  state_changed_by = $2 where id = $1`, [apt, FO.staffId]));
const failing = (e: unknown) => ({ ...mockInboxPort(), sendMessage: async () => { throw e; } });

const fetchSpy = vi.fn();
let A: T; let B: T;
let OWN: P; let CS: P; let FO: P; let DOC: P; let BOWN: P;
let WA: Wa; let WB: Wa;
let svc: string;

beforeAll(async () => {
  setKekRingForTests(RING);
  h = await createHarness();
  const login = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  app = await openAppPool({ connectionString: login, max: 6 });
  worker = await openAppPool({ connectionString: login, max: 3 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Klinik Pengingat Sintetis");
  B = await tenant("PT Klinik Lain Pengingat");
  OWN = await person(A, "owner"); CS = await person(A, "central_cs"); FO = await person(A, "fo_cashier", A.b1); DOC = await person(A, "doctor", A.b1);
  BOWN = await person(B, "owner");
  const pub = (p: P, code: string) => as(p, (db) => publish(db, { kind: "service", code }, { name: "Facial Glow", tax_category: "exempt_medical", tax_basis: "Jasa medis",
    normal_price: 300_000, category: "facial", prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", consent_template: "Templat.",
    delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Layanan baru"));
  svc = (await pub(OWN, "RM-FG")).versionId;
  WA = await connect(A, OWN, "code-verified");
  WB = await connect(B, BOWN, "code-verified-2");
  // budgets wide enough unless a test narrows them
  for (const t of [A, B]) await limit(t, 10_000);
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await app?.end();
  await worker?.end();
  await owner?.end();
  await h?.close();
});
beforeEach(() => {
  fetchSpy.mockReset();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});


describe("PR-28: inbound events of every type", () => {
  it.each(Object.keys(INBOUND_OTHER))("%s is stored with a neutral text; the redelivery is a duplicate", async (type) => {
    const from = `62856${String(10000000 + ++seq)}`;
    const m = { wabaId: WA.metaWabaId, phoneNumberId: WA.pn };
    const ev = inboundOther(m, { id: mid(), from, type, at: nowSec() });
    expect(await deliver(ev)).toEqual({ status: 200, outcomes: ["processed"] });
    expect(await deliver(ev)).toEqual({ status: 200, outcomes: ["duplicate"] });
    const c = await conv(A, from);
    expect(c.window_expires_at).not.toBeNull();
    const t = await as(CS, (db) => inboxThread(db, c.id));
    expect(t.messages).toHaveLength(1);
    expect(t.messages[0]).toMatchObject({ direction: "in", kind: "text", body: expect.stringMatching(/^\[.*tidak dapat ditampilkan di sini\]$/) });
    // nothing of the content is copied
    expect(t.messages[0].body).not.toMatch(/Sintetis|6281100000009|Uji/);
  });

  it("a list reply carries its title; a media echo is stored as media; an unknown echo as a neutral text", async () => {
    const from = `62856${String(10000000 + ++seq)}`;
    const m = { wabaId: WA.metaWabaId, phoneNumberId: WA.pn };
    expect(await deliver(inboundListReply(m, { id: mid(), from, title: "Jadwal sore", at: nowSec() - 30 }))).toEqual({ status: 200, outcomes: ["processed"] });
    expect(await deliver(echoOther(m, { id: mid(), to: from, type: "image", content: { image: { id: "998877", mime_type: "image/jpeg", caption: "Brosur" } }, at: nowSec() - 20 })))
      .toEqual({ status: 200, outcomes: ["processed"] });
    expect(await deliver(echoOther(m, { id: mid(), to: from, type: "location", content: INBOUND_OTHER.location, at: nowSec() - 10 }))).toEqual({ status: 200, outcomes: ["processed"] });
    const t = await as(CS, async (db) => inboxThread(db, (await conv(A, from)).id));
    expect(t.messages.map((x) => [x.direction, x.kind, x.body])).toEqual([["in", "text", "Jadwal sore"], ["out", "media", "Brosur"],
      ["out", "text", "[Lokasi: tidak dapat ditampilkan di sini]"]]);
  });

  it("a mixed delivery: the events that can never be stored are refused by themselves, the rest is stored; ids only are kept", async () => {
    const from = `62856${String(10000000 + ++seq)}`;
    const m = { wabaId: WA.metaWabaId, phoneNumberId: WA.pn };
    const [bad1, bad2, bad3] = [mid(), mid(), mid()];
    const ev = batch(
      inboundText(m, { id: bad1, from: "bukan-nomor", text: "Rahasia satu", at: nowSec() }), // malformed: refused by the parser
      inboundImage(m, { id: bad2, from, mediaId: "https://lookaside.fbsbx.com/x", caption: "Rahasia dua", at: nowSec() }), // refused by messages_check
      statusEvent(m, { id: bad3, status: "dibaca" as never, to: from, at: nowSec() }),
      inboundOther(m, { id: mid(), from, type: "location", at: nowSec() - 5 }),
      inboundText(m, { id: mid(), from, text: "Halo", at: nowSec() }),
    );
    // an unsigned copy stores nothing but rejected receipts
    const raws = JSON.stringify(ev);
    expect((await receiveMetaWebhook(worker, raws, "sha256=" + "0".repeat(64))).status).toBe(401);
    expect(await conv(A, from)).toBeUndefined();
    expect(await deliver(ev)).toEqual({ status: 200, outcomes: ["refused", "refused", "refused", "processed", "processed"] });
    expect(await deliver(ev)).toEqual({ status: 200, outcomes: ["refused", "refused", "refused", "duplicate", "duplicate"] });
    const t = await as(CS, async (db) => inboxThread(db, (await conv(A, from)).id));
    expect(t.messages.map((x) => x.body)).toEqual(["[Lokasi: tidak dapat ditampilkan di sini]", "Halo"]);
    const rs = (await h.admin.query(`select provider_event_id, kind, tenant_id, raw_payload_enc, error_code from meta_webhook_receipts
      where state = 'refused_event' and provider_event_id = any($1) order by received_at limit 3`, [[bad1, bad2, bad3]])).rows;
    expect(rs).toEqual([[bad1, "message"], [bad2, "message"], [bad3, "status"]].map(([id, kind]) => ({ provider_event_id: id, kind, tenant_id: null, raw_payload_enc: null, error_code: "event_refused" })));
  });

  it("an id that cannot be stored (a NUL, half a surrogate pair) is refused by itself, signed or not; as a quoted id it is ignored", async () => {
    const from = `62856${String(10000000 + ++seq)}`;
    const m = { wabaId: WA.metaWabaId, phoneNumberId: WA.pn };
    for (const id of ["wamid.\u00001", "wamid.\ud8001"]) {
      const ev = batch(inboundText(m, { id, from, text: "Satu", at: nowSec() }), statusEvent(m, { id, status: "read", to: from, at: nowSec() }), inboundText(m, { id: mid(), from, text: "Dua", at: nowSec() }));
      expect((await receiveMetaWebhook(worker, JSON.stringify(ev), "sha256=" + "0".repeat(64))).status).toBe(401);
      expect(await deliver(ev)).toEqual({ status: 200, outcomes: ["refused", "refused", "processed"] });
      expect(await deliver(inboundButton(m, { id: mid(), from, text: "Konfirmasi", contextId: id, at: nowSec() }))).toEqual({ status: 200, outcomes: ["processed"] });
    }
  });

  it("a passing database fault still answers 500 and stores nothing, so Meta's redelivery is processed", async () => {
    const from = `62856${String(10000000 + ++seq)}`;
    const ev = inboundText({ wabaId: WA.metaWabaId, phoneNumberId: WA.pn }, { id: mid(), from, text: "Halo", at: nowSec() });
    await h.admin.query(`create function rc_fault() returns trigger language plpgsql as $f$ begin raise exception 'x' using errcode = '40001'; end $f$`);
    await h.admin.query(`create trigger rc_fault before insert on messages for each row execute function rc_fault()`);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await deliver(ev)).toEqual({ status: 500, outcomes: ["retry"] });
    } finally {
      quiet.mockRestore();
      await h.admin.query(`drop trigger rc_fault on messages`);
      await h.admin.query(`drop function rc_fault()`);
    }
    expect(await conv(A, from)).toBeUndefined();
    expect(await deliver(ev)).toEqual({ status: 200, outcomes: ["processed"] });
  });
});

describe("PR-69 / PR-83: replies to the H-3 message of the pengingat scenario", () => {
  async function h3(t: T, d: number, by: P, version: string) {
    const pt = await patient(t, "Pasien H-3 Sintetis");
    const apt = await appointment(t, pt.id, wib(d + 3, 14, 0), by, version);
    await runAutomationScan(worker, wib(d, 9));
    expect(await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(d, 9, 1) })).toEqual({ sent: 1, failed: 0 });
    const [o] = await outOf(apt);
    expect(o).toMatchObject({ state: "sent", source_kind: "appointment" });
    expect(await rem(apt)).toEqual([]);
    return { pt, apt, o };
  }
  const tap = (w: Wa, pt: { phone: string }, text: string, contextId?: string) =>
    deliver(inboundButton({ wabaId: w.metaWabaId, phoneNumberId: w.pn }, { id: mid(), from: pt.phone, text, contextId, at: nowSec() }));

  it("Konfirmasi quoting it confirms the appointment, once", async () => {
    const { pt, apt, o } = await h3(A, 0, DOC, svc);
    // another clinic's number quoting the same message changes nothing (TEN-2)
    await tap(WB, pt, "Konfirmasi", o.provider_message_id);
    expect(await apState(apt)).toEqual({ state: "booked", state_changed_by: null });
    expect(await tap(WA, pt, "Konfirmasi", o.provider_message_id)).toEqual({ status: 200, outcomes: ["processed"] });
    expect(await apState(apt)).toEqual({ state: "confirmed", state_changed_by: null });
    expect(await rem(apt)).toMatchObject([{ kind: "auto_h3", reply: "confirm", outbound_id: o.id, tenant_id: A.tenantId, branch_id: A.b1, patient_id: pt.id }]);
    await tap(WA, pt, "Ubah Jadwal", o.provider_message_id); // answered already
    expect(await rem(apt)).toMatchObject([{ reply: "confirm", followup_id: null }]);
  });

  it("Ubah Jadwal without a quote opens the CS task; after the H-1 message the latest unanswered one is meant; a closed appointment takes none", async () => {
    const { pt, apt } = await h3(A, 10, DOC, svc);
    await tap(WA, pt, "Ubah Jadwal");
    expect((await apState(apt)).state).toBe("booked");
    const [r] = await rem(apt);
    expect(r).toMatchObject({ kind: "auto_h3", reply: "reschedule" });
    expect((await h.admin.query(`select rule_code, source_id, step, role_queue, state from followups where id = $1`, [r.followup_id])).rows[0])
      .toEqual({ rule_code: "reschedule_request", source_id: apt, step: "auto_h3", role_queue: "cs", state: "open" });
    // the H-1 reminder follows: an unquoted Konfirmasi answers it, not the H-3 one
    await runReminderScan(worker, wib(12, 10, 0));
    expect(await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(12, 10, 1) })).toEqual({ sent: 1, failed: 0 });
    await tap(WA, pt, "Konfirmasi");
    expect((await rem(apt)).map((x) => [x.kind, x.reply])).toEqual([["auto_h3", "reschedule"], ["h1", "confirm"]]);
    const closed = await h3(A, 20, DOC, svc);
    await cancel(closed.apt);
    await tap(WA, closed.pt, "Konfirmasi", closed.o.provider_message_id);
    expect(await rem(closed.apt)).toEqual([]);
    expect((await apState(closed.apt)).state).toBe("cancelled");
  });
});

describe("TEN-2: a scan that reaches its lock limit", () => {
  it.each([["reminder_scan", (at: Date) => runReminderScan(worker, at), 1], ["automation_scan", (at: Date) => runAutomationScan(worker, at), 3]] as const)(
    "%s: a row that stays locked is the clinic's error, never a refused or skipped message; the next run queues it", async (name, run, days) => {
    const pt = await patient(A, "Pasien Kunci Sintetis");
    const now = wib(34 + days, 10);
    const apt = await appointment(A, pt.id, wib(34 + 2 * days, 9), DOC, svc);
    const marks = async () => [...(await outOf(apt)).map((o) => o.state), ...(await h.admin.query(`select skip_reason r from automation_occurrences where source_id = $1 and state = 'skipped'`, [apt])).rows.map((x) => x.r)];
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await h.admin.query(`alter function ${name}_tenant(uuid, timestamptz) set lock_timeout = '300ms'`);
    const c = await owner.connect();
    try {
      await c.query("begin");
      await c.query(`select 1 from wa_templates where tenant_id = $1 for update`, [A.tenantId]); // the queued row's foreign key waits for the template
      const e = await run(now).then(() => null, (x) => x);
      expect(e).toBeInstanceOf(TenantJobError);
      expect(e.failed).toEqual([{ tenantId: A.tenantId, code: "55P03" }]);
      expect(await marks()).toEqual([]);
    } finally {
      await c.query("rollback");
      c.release();
      quiet.mockRestore();
      await h.admin.query(`alter function ${name}_tenant(uuid, timestamptz) set lock_timeout = '15s'`);
    }
    await run(now);
    expect(await marks()).toEqual(["queued"]);
    await runOutboundDispatch(worker, { port: mockInboxPort(), now });
  });
});

describe("PR-69: a redelivered reply", () => {
  it("two unanswered reminders: the same unquoted Konfirmasi delivered twice answers one of them", async () => {
    const pt = await patient(A, "Pasien Dua Janji Sintetis");
    const apts = [await appointment(A, pt.id, wib(28, 14), DOC, svc), await appointment(A, pt.id, wib(28, 16), DOC, svc)];
    await runAutomationScan(worker, wib(25, 9));
    for (const d of [25, 26]) await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(d, 9, 1) });
    expect((await Promise.all(apts.map(outOf))).map(([o]) => o.state)).toEqual(["sent", "sent"]);
    const ev = inboundText({ wabaId: WA.metaWabaId, phoneNumberId: WA.pn }, { id: mid(), from: pt.phone, text: "Konfirmasi", at: nowSec() });
    expect([await deliver(ev), await deliver(ev)].map((r) => r.outcomes)).toEqual([["processed"], ["duplicate"]]);
    expect((await Promise.all(apts.map(apState))).map((x) => x.state).sort()).toEqual(["booked", "confirmed"]);
  });
});

describe("PR-83: one request to move an appointment is one CS task", () => {
  const tasks = async (apt: string) => (await h.admin.query(`select id, state from followups where rule_code = 'reschedule_request' and source_id = $1 order by created_at`, [apt])).rows;
  it("Ubah Jadwal typed twice after the H-3 and H-1 messages: both answers point at one open task; after it is closed a new request opens a new one", async () => {
    const pt = await patient(A, "Pasien Dua Kali Sintetis");
    const apt = await appointment(A, pt.id, wib(33, 14), DOC, svc);
    await runAutomationScan(worker, wib(30, 9));
    expect(await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(30, 9, 1) })).toEqual({ sent: 1, failed: 0 });
    await runReminderScan(worker, wib(32, 10));
    expect(await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(32, 10, 1) })).toEqual({ sent: 1, failed: 0 });
    const m = { wabaId: WA.metaWabaId, phoneNumberId: WA.pn };
    const typed = () => deliver(inboundText(m, { id: mid(), from: pt.phone, text: "Ubah Jadwal", at: nowSec() }));
    await typed();
    const [task] = await tasks(apt);
    expect((await rem(apt)).map((x) => [x.kind, x.reply])).toEqual([["h1", "reschedule"]]);
    await typed();
    expect(await tasks(apt)).toEqual([task]);
    expect((await rem(apt)).map((x) => [x.kind, x.reply, x.followup_id])).toEqual([["auto_h3", "reschedule", task.id], ["h1", "reschedule", task.id]]);
    // the same-day message arrives after CS closed the task: a new request is a new task
    await paused(["followups"], () => h.admin.query(`update followups set state = 'done', outcome = 'dihubungi', closed_at = now(), closed_by = $2, closed_as = 'central_cs' where id = $1`,
      [task.id, CS.staffId]));
    await runReminderScan(worker, wib(33, 12));
    expect(await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(33, 12, 1) })).toEqual({ sent: 1, failed: 0 });
    await typed();
    expect((await tasks(apt)).map((x) => x.state)).toEqual(["done", "open"]);
  });
});

describe("PR-69: the claim rechecks the appointment", () => {
  it("a cancelled or already started appointment: skipped with an event of ids only, no port call", async () => {
    const p1 = await patient(A, "Pasien Batal Sintetis");
    const p2 = await patient(A, "Pasien Lewat Sintetis");
    const a1 = await appointment(A, p1.id, wib(41, 15, 0), DOC, svc);
    const a2 = await appointment(A, p2.id, wib(41, 9, 0), DOC, svc);
    const o1 = await queued(A, wib(40, 10), { apt: a1, pt: p1.id });
    const o2 = await queued(A, wib(40, 10), { apt: a2, pt: p2.id });
    await cancel(a1);
    const port = mockInboxPort();
    expect(await runOutboundDispatch(worker, { port, now: wib(41, 10) })).toEqual({ sent: 0, failed: 0 });
    expect(port.sent).toEqual([]);
    for (const [o, pt] of [[o1, p1], [o2, p2]] as const) {
      expect(await ob(o)).toMatchObject({ state: "skipped", skip_reason: "appointment_closed" });
      expect((await h.admin.query(`select payload from domain_events where type = 'OutboundMessageSkipped' and aggregate_id = $1`, [o])).rows)
        .toEqual([{ payload: { outbound_id: o, patient_id: pt.id, purpose: "care_reminder", skip_reason: "appointment_closed" } }]);
    }
  });

  it("outside 07:00-21:00 of the branch it waits; from 07:00 it goes out", async () => {
    const pt = await patient(A, "Pasien Malam Sintetis");
    const apt = await appointment(A, pt.id, wib(51, 15, 0), DOC, svc);
    const o = await queued(A, wib(50, 10), { apt, pt: pt.id });
    for (const at of [wib(50, 21, 0), wib(51, 0, 5), wib(51, 6, 59)]) expect(await runOutboundDispatch(worker, { port: mockInboxPort(), now: at })).toEqual({ sent: 0, failed: 0 });
    expect(await ob(o)).toMatchObject({ state: "queued", attempt_count: 0 });
    expect(await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(51, 7, 0) })).toEqual({ sent: 1, failed: 0 });
  });

  it("a full budget moves a reminder to the next day only while the appointment is still ahead; on its day it stays due", async () => {
    await limit(A, 20);
    const fit = Number((await h.admin.query(`select public.outbound_budget_limit(w.tenant_id, w.id, now()) n from waba_accounts w where w.tenant_id = $1`, [A.tenantId])).rows[0].n);
    try {
      for (let i = 0; i < fit; i++) await queued(A, wib(60, 8)); // fill today's budget
      expect(await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(60, 8) })).toEqual({ sent: fit, failed: 0 });
      const p1 = await patient(A, "Pasien Besok Sintetis");
      const p2 = await patient(A, "Pasien Hari Ini Sintetis");
      const o1 = await queued(A, wib(60, 8), { apt: await appointment(A, p1.id, wib(61, 15), DOC, svc), pt: p1.id });
      const o2 = await queued(A, wib(60, 8), { apt: await appointment(A, p2.id, wib(60, 18), DOC, svc), pt: p2.id });
      expect(await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(60, 9) })).toEqual({ sent: 0, failed: 0 });
      expect(await ob(o1)).toMatchObject({ state: "queued", planned: "2031-03-08", deferred_reason: "budget_reached", rescheduled_count: 1 });
      expect(await ob(o2)).toMatchObject({ state: "queued", planned: "2031-03-07", deferred_reason: "budget_reached", rescheduled_count: 0 });
      // the budget frees on the appointment's day: it still goes out before the appointment
      await limit(A, 10_000);
      expect(await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(60, 12) })).toEqual({ sent: 1, failed: 0 });
      expect((await ob(o2)).state).toBe("sent");
    } finally {
      await limit(A, 10_000);
      await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(61, 12) });
    }
  });
});

describe("DEC-106: provider ids, recovery and batches", () => {
  const cfg = { graphVersion: "v21.0" } as never;
  const cloud = (id: string) => createCloudInboxPort(cfg, (async () => new Response(JSON.stringify({ messages: [{ id }] }), { status: 200 })) as never);

  it("a provider id with + and / is recorded on both send paths, and its status and a quoted reply find the message", async () => {
    const id1 = `wamid.HBgN/a+b${Date.now()}==`;
    const id2 = `wamid.HBgN+c/d${Date.now()}==`;
    const pt = await patient(A, "Pasien Id Sintetis");
    const apt = await appointment(A, pt.id, wib(71, 15), DOC, svc);
    await runReminderScan(worker, wib(70, 10));
    expect(await runOutboundDispatch(worker, { port: cloud(id1), now: wib(70, 10, 1) })).toEqual({ sent: 1, failed: 0 });
    const m = { wabaId: WA.metaWabaId, phoneNumberId: WA.pn };
    expect(await deliver(statusEvent(m, { id: id1, status: "delivered", to: pt.phone, at: nowSec() }))).toEqual({ status: 200, outcomes: ["processed"] });
    await deliver(inboundButton(m, { id: mid(), from: pt.phone, text: "Konfirmasi", contextId: id1, at: nowSec() }));
    expect((await apState(apt)).state).toBe("confirmed");
    const c = await conv(A, pt.phone);
    expect(await sendInboxMessage((fn) => as(FO, fn), key(), c.id, { kind: "text", body: "Sampai jumpa" }, { port: cloud(id2) })).toMatchObject({ status: "sent" });
    expect(await deliver(statusEvent(m, { id: id2, status: "read", to: pt.phone, at: nowSec() }))).toEqual({ status: 200, outcomes: ["processed"] });
    expect((await h.admin.query(`select status from messages where provider_message_id = any($1) order by created_at desc`, [[id1, id2]])).rows.map((r) => r.status).sort()).toEqual(["delivered", "read"]);
  });

  it("a send that surely did not leave is tried again after 5, 10, 20 and 40 minutes and is final at the fifth attempt", async () => {
    const o = await queued(A, wib(80, 9));
    const busy = failing(new CloudApiError("send", 429, "not_sent"));
    let at = wib(80, 9).getTime();
    for (const [attempt, wait] of [[1, 5], [2, 10], [3, 20], [4, 40]]) {
      expect(await runOutboundDispatch(worker, { port: busy, now: new Date(at) })).toEqual({ sent: 0, failed: 0 });
      expect(await ob(o)).toMatchObject({ state: "queued", deferred_reason: "send_retry", attempt_count: attempt });
      const early = mockInboxPort();
      await runOutboundDispatch(worker, { port: early, now: new Date(at + wait * 60_000 - 1000) });
      expect(early.sent).toEqual([]);
      at += wait * 60_000;
    }
    expect(await runOutboundDispatch(worker, { port: busy, now: new Date(at) })).toEqual({ sent: 0, failed: 1 });
    expect(await ob(o)).toMatchObject({ state: "failed", error_code: "http_429", attempt_count: 5 });
  });

  it("a retried message sends once; a refusal is final; a timeout, a 5xx and an unreadable answer stay claimed and are never sent again", async () => {
    const retried = await queued(A, wib(90, 9));
    // the real adapter classifies: the connection was refused
    const refusedNet = createCloudInboxPort(cfg, (async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }); }) as never);
    expect(await runOutboundDispatch(worker, { port: refusedNet, now: wib(90, 9) })).toEqual({ sent: 0, failed: 0 });
    const ok = mockInboxPort();
    expect(await runOutboundDispatch(worker, { port: ok, now: wib(90, 9, 5) })).toEqual({ sent: 1, failed: 0 });
    expect(ok.sent).toHaveLength(1);
    expect(await ob(retried)).toMatchObject({ state: "sent", attempt_count: 2 });

    const http = (status: number, body: string) => createCloudInboxPort(cfg, (async () => new Response(body, { status })) as never);
    const denied = await queued(A, wib(90, 10));
    expect(await runOutboundDispatch(worker, { port: http(400, "{}"), now: wib(90, 10) })).toEqual({ sent: 0, failed: 1 });
    expect(await ob(denied)).toMatchObject({ state: "failed", error_code: "http_400" });

    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const lost: string[] = [];
    try {
      const timeout = createCloudInboxPort(cfg, (async () => { throw new DOMException("timeout", "TimeoutError"); }) as never);
      for (const port of [timeout, http(503, "{}"), http(200, "<html>")]) {
        lost.push(await queued(A, wib(90, 11)));
        expect(await runOutboundDispatch(worker, { port, now: wib(90, 11) })).toEqual({ sent: 0, failed: 0 });
      }
      // ids and codes only
      expect(quiet.mock.calls.map((c) => c[1])).toEqual(lost.map((outbound, i) => ({ outbound, code: ["CloudApiError", "http_503", "http_200"][i] })));
    } finally {
      quiet.mockRestore();
    }
    const later = mockInboxPort();
    for (const at of [wib(90, 13), wib(91, 9)]) await runOutboundDispatch(worker, { port: later, now: at });
    expect(later.sent).toEqual([]);
    for (const id of lost) expect(await ob(id)).toMatchObject({ state: "sending", attempt_count: 1 });
  });

  it("a token that cannot be opened: nothing leaves; the message waits and goes out when the token is back", async () => {
    const o = await queued(B, wib(100, 9));
    // the claim answers without the sealed token (as after a lost data key)
    const blind = { query: async (sql: string, args: unknown[]) => {
      const r = await worker.query(sql, args);
      if (sql.includes("outbound_claim_tenant(")) for (const c of r.rows[0].r) c.encrypted_token = null;
      return r;
    } } as unknown as pg.Pool;
    const port = mockInboxPort();
    expect(await runOutboundDispatch(blind, { port, now: wib(100, 9) })).toEqual({ sent: 0, failed: 0 });
    expect(port.sent).toEqual([]);
    expect(await ob(o)).toMatchObject({ state: "queued", deferred_reason: "send_retry", attempt_count: 1 });
    expect(await runOutboundDispatch(worker, { port, now: wib(100, 9, 5) })).toEqual({ sent: 1, failed: 0 });
  });

  it("without the key ring the dispatch stops before it claims: no attempt is used, and everything goes out when the keys are back", async () => {
    const ids = [await queued(A, wib(102, 9)), await queued(B, wib(102, 9))];
    const port = mockInboxPort();
    setKekRingForTests(null);
    try {
      await expect(runOutboundDispatch(worker, { port, now: wib(102, 9) })).rejects.toThrow("encryption keys are not installed");
    } finally {
      setKekRingForTests(RING);
    }
    expect(port.sent).toEqual([]);
    for (const id of ids) expect(await ob(id)).toMatchObject({ state: "queued", attempt_count: 0, claimed_at: null });
    expect(await runOutboundDispatch(worker, { port, now: wib(102, 9, 1) })).toEqual({ sent: 2, failed: 0 });
  });

  it("keys that cannot open the token (a missing key version, a wrong key): nothing left, so the message is tried again", async () => {
    const port = mockInboxPort();
    const o = await queued(A, wib(104, 9));
    const wrong: KekRing[] = [{ current: 2, keys: new Map([[2, Buffer.alloc(32, 9)]]) }, { current: 1, keys: new Map([[1, Buffer.alloc(32, 9)]]) }];
    for (const [i, ring] of wrong.entries()) {
      setKekRingForTests(ring);
      try {
        expect(await runOutboundDispatch(worker, { port, now: wib(104, 9, i * 5) })).toEqual({ sent: 0, failed: 0 });
      } finally {
        setKekRingForTests(RING);
      }
      expect(await ob(o)).toMatchObject({ state: "queued", deferred_reason: "send_retry", attempt_count: i + 1 });
    }
    expect(port.sent).toEqual([]);
    expect(await runOutboundDispatch(worker, { port, now: wib(104, 9, 15) })).toEqual({ sent: 1, failed: 0 });
  });

  it("a claim takes one clinic's batch only; a worker that stops leaves at most that batch, and the rest is sent", async () => {
    const a = await Promise.all(Array.from({ length: 25 }, () => queued(A, wib(110, 9))));
    const b = await queued(B, wib(110, 9));
    const claimed = (await worker.query(`select outbound_claim_tenant($1, $2, 20) r`, [A.tenantId, wib(110, 9)])).rows[0].r as { id: string; tenant_id: string }[];
    expect(claimed).toHaveLength(20);
    expect(new Set(claimed.map((c) => c.tenant_id))).toEqual(new Set([A.tenantId]));
    expect((await ob(b)).state).toBe("queued");
    // the worker died here; the next run sends the rest and never the 20 (they may have been sent)
    const port = mockInboxPort();
    expect(await runOutboundDispatch(worker, { port, now: wib(110, 9, 30) })).toEqual({ sent: 6, failed: 0 });
    expect((await Promise.all(a.map(ob))).filter((x) => x.state === "sending").map((x) => x.id).sort()).toEqual(claimed.map((c) => c.id).sort());
    // more than one batch in one run
    await Promise.all(Array.from({ length: 41 }, () => queued(A, wib(112, 9))));
    expect(await runOutboundDispatch(worker, { port, now: wib(112, 9) })).toEqual({ sent: 41, failed: 0 });
  });

  it("one clinic's failing claim does not stop the others", async () => {
    const [first, second] = A.tenantId < B.tenantId ? [A, B] : [B, A];
    await queued(first, wib(120, 9));
    const o2 = await queued(second, wib(120, 9));
    await h.admin.query(`create function rc_claim() returns trigger language plpgsql as $f$ begin if new.tenant_id = '${first.tenantId}' then raise exception 'x' using errcode = 'P0001'; end if; return new; end $f$`);
    await h.admin.query(`create trigger rc_claim before update on outbound_messages for each row execute function rc_claim()`);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      // the others go on, and the failure is still an error at the end: the worker heartbeat shows it (N14)
      const e = await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(120, 9) }).then(() => null, (x) => x);
      expect(e).toBeInstanceOf(TenantJobError);
      expect([e.job, e.failed]).toEqual(["outbound.dispatch", [{ tenantId: first.tenantId, code: "P0001" }]]);
      expect((await ob(o2)).state).toBe("sent");
      expect(quiet).toHaveBeenCalledWith("outbound: dispatch failed for one clinic", { tenant: first.tenantId, code: "P0001" });
    } finally {
      quiet.mockRestore();
      await h.admin.query(`drop trigger rc_claim on outbound_messages`);
      await h.admin.query(`drop function rc_claim()`);
    }
    await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(120, 10) });
  });

  it("a late answer of an earlier attempt changes nothing: the newer claim keeps its message and records its own result", async () => {
    const o = await queued(A, wib(125, 9));
    const claim = async (at: Date) => (await worker.query(`select outbound_claim_tenant($1, $2, 20) r`, [A.tenantId, at])).rows[0].r.map((c: { id: string; attempt: number }) => [c.id, c.attempt]);
    const s = async (q: string, args: unknown[]) => (await worker.query(`select ${q} s`, args)).rows[0].s;
    expect(await claim(wib(125, 9))).toEqual([[o, 1]]);
    expect(await s(`outbound_release($1, 1, 'http_429', $2)`, [o, wib(125, 9)])).toBe("queued");
    expect(await s(`outbound_complete_attempt($1, 1, 'wamid.TERLAMBAT0', null, $2)`, [o, wib(125, 9)]).catch((e) => e.code)).toBe("55000"); // released: nothing to complete
    expect(await claim(wib(125, 9, 5))).toEqual([[o, 2]]);
    expect(await s(`outbound_release($1, 1, 'http_429', $2)`, [o, wib(125, 9, 5)])).toBe("superseded");
    for (const [id, err] of [["wamid.TERLAMBAT1", null], [null, "http_400"]]) expect(await s(`outbound_complete_attempt($1, 1, $2, $3, $4)`, [o, id, err, wib(125, 9, 5)])).toBe("superseded");
    expect(await ob(o)).toMatchObject({ state: "sending", attempt_count: 2 });
    expect(await s(`outbound_complete_attempt($1, 2, $2, null, $3)`, [o, mid(), wib(125, 9, 5)])).toBe("sent");
    expect(await s(`outbound_release($1, 2, 'http_429', $2)`, [o, wib(125, 9, 6)])).toBe("sent"); // replay
  });

  it("a sent message whose result cannot be recorded is an error at the end too: the other messages leave, and it is never sent again", async () => {
    const [first, second] = A.tenantId < B.tenantId ? [A, B] : [B, A];
    const o1 = await queued(first, wib(126, 9));
    const o2 = await queued(second, wib(126, 9));
    await h.admin.query(`create function rc_record() returns trigger language plpgsql as $f$ begin
      if new.id = '${o1}' and new.state = 'sent' then raise exception 'x' using errcode = 'P0001'; end if; return new; end $f$`);
    await h.admin.query(`create trigger rc_record before update on outbound_messages for each row execute function rc_record()`);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const port = mockInboxPort();
    const send = vi.spyOn(port, "sendMessage");
    try {
      const e = await runOutboundDispatch(worker, { port, now: wib(126, 9) }).then(() => null, (x) => x);
      expect(e).toBeInstanceOf(TenantJobError);
      expect(e.failed).toEqual([{ tenantId: first.tenantId, code: "P0001" }]);
      expect([(await ob(o1)).state, (await ob(o2)).state]).toEqual(["sending", "sent"]);
    } finally {
      quiet.mockRestore();
      await h.admin.query(`drop trigger rc_record on outbound_messages`);
      await h.admin.query(`drop function rc_record()`);
    }
    expect(await runOutboundDispatch(worker, { port, now: wib(126, 9, 30) })).toEqual({ sent: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("the server going away during the dispatch is an error, not one clinic's failure", async () => {
    const gone = Object.assign(new Error("terminating"), { code: "57P01" });
    await queued(A, wib(127, 9));
    const db = { query: async (sql: string, args: unknown[]) => { if (sql.includes("outbound_claim_tenant(")) throw gone; return worker.query(sql, args); } } as unknown as pg.Pool;
    await expect(runOutboundDispatch(db, { port: mockInboxPort(), now: wib(127, 9) })).rejects.toBe(gone);
    expect(await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(127, 9) })).toEqual({ sent: 1, failed: 0 });
  });

  it("the server going away while a result is recorded is not hidden, also in the last batch (r-access)", async () => {
    const o = await queued(A, wib(128, 9));
    const gone = Object.assign(new Error("terminating"), { code: "57P01" });
    const db = { query: async (sql: string, args: unknown[]) => { if (sql.includes("outbound_complete_attempt(")) throw gone; return worker.query(sql, args); } } as unknown as pg.Pool;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const e = await runOutboundDispatch(db, { port: mockInboxPort(), now: wib(128, 9) }).then(() => null, (x) => x);
      expect(e).toBe(gone); // not one clinic's failure: the job stops, as it does when a claim meets it
    } finally {
      quiet.mockRestore();
    }
    expect((await ob(o)).state).toBe("sending"); // it may have been sent: never again by itself
  });

  it("the new definers refuse a staff connection; only the release returns a claimed row to the queue", async () => {
    for (const q of [`select outbound_claim_tenants(null)`, `select outbound_claim_tenant('${A.tenantId}', null, 1)`, `select outbound_release('${key()}', 1, 'x', null)`,
      `select outbound_complete_attempt('${key()}', 1, null, 'x', null)`]) {
      expect(await why(as(FO, (db) => db.query(q))), q).toBe("raw:42501");
    }
    expect(await why(worker.query(`select outbound_effective_state('sent', null, null, now())`))).toBe("raw:42501");
    expect(await why(worker.query(`update outbound_messages set state = 'queued'`))).toBe("raw:42501");
    const o = await queued(A, wib(130, 9));
    expect((await worker.query(`select outbound_release($1, 1, 'x', null) s`, [o])).rows[0].s).toBe("queued"); // not claimed: nothing changes
    expect(await ob(o)).toMatchObject({ attempt_count: 0, deferred_reason: null });
    await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(130, 9) });
    expect((await worker.query(`select outbound_release($1, 1, 'x', null) s`, [o])).rows[0].s).toBe("sent"); // a sent row stays sent
    expect(await raw(`update outbound_messages set state = 'queued', sent_at = null, provider_message_id = null, decided_at = null where id = $1`, [o])).toBe("raw:42501");
  });
});

describe("DEC-102: a reply from Pesan is stored before the call, its outcome after it", () => {
  const PAGI = { kind: "text" as const, body: "Selamat pagi" };
  const tx: InTx = (fn) => as(FO, fn);
  async function talk() {
    const from = `62856${String(10000000 + ++seq)}`;
    await deliver(inboundText({ wabaId: WA.metaWabaId, phoneNumberId: WA.pn }, { id: mid(), from, text: "Halo", at: nowSec() }));
    const c = await conv(A, from);
    const out = async () => (await h.admin.query(`select id, status, provider_message_id from messages where conversation_id = $1 and direction = 'out' order by created_at`, [c.id])).rows;
    return { id: c.id as string, out };
  }
  // a port that counts its calls, then answers or fails
  const counting = (e?: unknown) => {
    const p = { ...mockInboxPort(), calls: 0, sendMessage: async () => { p.calls++; if (e) throw e; return { providerMessageId: mid() }; } };
    return p;
  };
  let quiet: MockInstance;
  beforeEach(() => { quiet = vi.spyOn(console, "error").mockImplementation(() => undefined); });
  afterEach(() => { quiet.mockRestore(); });

  it("a timeout keeps the message as unknown: the same key never sends it again, and another text under it is a conflict", async () => {
    const c = await talk();
    const k = key();
    const port = counting(new CloudApiError("send", null, "unknown"));
    const first = await sendInboxMessage(tx, k, c.id, PAGI, { port });
    expect(first).toMatchObject({ status: "unknown", replayed: false });
    expect(await c.out()).toEqual([{ id: first.messageId, status: "queued", provider_message_id: null }]);
    expect(await sendInboxMessage(tx, k, c.id, PAGI, { port })).toEqual({ messageId: first.messageId, status: "unknown", replayed: true });
    expect(await why(sendInboxMessage(tx, k, c.id, { kind: "text", body: "Teks lain" }, { port }))).toBe("ERR_IDEMPOTENCY_CONFLICT:");
    expect(port.calls).toBe(1);
    expect(await c.out()).toHaveLength(1);
    expect(quiet.mock.calls).toEqual([["inbox: send failed", { message: first.messageId, outcome: "unknown", code: "CloudApiError" }]]);
  });

  it("the process or the database lost after WhatsApp took it: the stored message reads unknown and the same key never sends it again", async () => {
    const c = await talk();
    const k = key();
    const port = counting();
    let step = 0;
    const dies: InTx = (fn) => (++step === 2 ? Promise.reject(Object.assign(new Error("terminating"), { code: "57P01" })) : as(FO, fn));
    const r = await sendInboxMessage(dies, k, c.id, PAGI, { port });
    expect(r).toMatchObject({ status: "unknown", replayed: false });
    expect(await sendInboxMessage(tx, k, c.id, PAGI, { port })).toEqual({ messageId: r.messageId, status: "unknown", replayed: true });
    expect(port.calls).toBe(1);
    expect(await c.out()).toEqual([{ id: r.messageId, status: "queued", provider_message_id: null }]);
  });

  it("while WhatsApp is asked, the message is committed, the clinic's lock is free, and a second press with the same key does not send", async () => {
    const c = await talk();
    const k = key();
    let during: unknown;
    const port = { ...mockInboxPort(), sendMessage: async () => {
      const free = (await h.admin.query(`select pg_try_advisory_xact_lock(hashtextextended('staff_access:' || $1::text, 0)) ok`, [A.tenantId])).rows[0].ok;
      during = [free, (await c.out()).map((x) => x.status), (await sendInboxMessage(tx, k, c.id, PAGI, { port: counting(new Error("sent twice")) })).status];
      return { providerMessageId: mid() };
    } };
    expect(await sendInboxMessage(tx, k, c.id, PAGI, { port })).toMatchObject({ status: "sent", replayed: false });
    expect(during).toEqual([true, ["queued"], "unknown"]);
    expect(await sendInboxMessage(tx, k, c.id, PAGI, { port })).toMatchObject({ status: "sent", replayed: true });
  });

  it.each([["refused", 400], ["not_sent", 429]] as const)("%s (HTTP %i): the message is stored as failed; the same key answers that, a new key sends", async (failure, status) => {
    const c = await talk();
    const k = key();
    const port = counting(new CloudApiError("send", status, failure));
    const r = await sendInboxMessage(tx, k, c.id, PAGI, { port });
    expect(r).toMatchObject({ status: "failed", failure, replayed: false });
    expect(await c.out()).toEqual([{ id: r.messageId, status: "failed", provider_message_id: null }]);
    expect(await sendInboxMessage(tx, k, c.id, PAGI, { port })).toEqual({ messageId: r.messageId, status: "failed", replayed: true });
    expect(port.calls).toBe(1);
    expect(await sendInboxMessage(tx, key(), c.id, PAGI, { port: mockInboxPort() })).toMatchObject({ status: "sent", replayed: false });
    // failed is final; another clinic's staff cannot reach the message
    expect((await as(FO, (db) => db.query(`select inbox_send_record($1, $2) s`, [r.messageId, mid()]))).rows[0].s).toBe("failed");
    expect(await why(as(BOWN, (db) => db.query(`select inbox_send_fail($1)`, [r.messageId])))).toMatch(/^raw:(42501|P0002)$/);
    expect(await why(worker.query(`select inbox_send_fail($1)`, [r.messageId]))).toMatch(/^raw:/);
  });

  it("a template that surely did not go out takes no place in the clinic's budget of recipients; one without an answer does (W-06)", async () => {
    const template = { kind: "template" as const, templateId: await tplId(A, "konfirmasi_booking"), params: ["besok"] };
    const reached = async (id: string) => (await h.admin.query(`select c.contact_wa_id = any (outbound_recipients_24h(c.tenant_id, c.waba_id, now())) r from conversations c where c.id = $1`, [id])).rows[0].r;
    for (const [failure, status, counted] of [["refused", 400, false], ["not_sent", 429, false], ["unknown", 503, true]] as const) {
      const c = await talk();
      await sendInboxMessage(tx, key(), c.id, template, { port: counting(new CloudApiError("send", status, failure)) });
      expect(await c.out(), failure).toHaveLength(1);
      expect(await reached(c.id), failure).toBe(counted);
    }
    // a failure Meta reports after it took the message still counts, as before
    const c = await talk();
    const sent = await sendInboxMessage(tx, key(), c.id, template, { port: mockInboxPort() });
    await h.admin.query(`update messages set status = 'failed', failed_at = now() where id = $1`, [sent.messageId]);
    expect(await reached(c.id)).toBe(true);
  });

  it("the thread shown beside the answer says at once that nobody knows, or that it failed", async () => {
    for (const [failure, label] of [["unknown", "Belum pasti terkirim"], ["refused", "Gagal"]] as const) {
      const c = await talk();
      await sendInboxMessage(tx, key(), c.id, PAGI, { port: counting(new CloudApiError("send", null, failure)) });
      const thread = await as(FO, (db) => inboxThread(db, c.id));
      expect(thread.messages.filter((m) => m.direction === "out").map((m) => outStatus(m)[0])).toEqual([label]);
    }
  });

  it("what cannot be sent at all (no key ring) stores nothing", async () => {
    const c = await talk();
    const port = counting();
    setKekRingForTests(null);
    try {
      expect(await why(sendInboxMessage(tx, key(), c.id, PAGI, { port }))).toMatch(/^raw:/);
    } finally {
      setKekRingForTests(RING);
    }
    expect([port.calls, await c.out()]).toEqual([0, []]);
  });
});

describe("PR-4 / W-05: a promotion needs a matched patient with consent", () => {
  it("a number shared by two patients: refused until the conversation is matched and the patient consented", async () => {
    const shared = `62857${String(10000000 + ++seq)}`;
    const p1 = await patient(A, "Pasien Bersama Satu", false);
    const p2 = await patient(A, "Pasien Bersama Dua", false);
    for (const p of [p1, p2]) await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [A.tenantId, p.id, `+${shared}`]);
    await deliver(inboundText({ wabaId: WA.metaWabaId, phoneNumberId: WA.pn }, { id: mid(), from: shared, text: "Halo", at: nowSec() }));
    const c = await conv(A, shared);
    expect(c.patient_id).toBeNull();
    const port = mockInboxPort();
    const promo = async (k = key()) => sendInboxMessage((fn) => as(FO, fn), k, c.id, { kind: "template", templateId: await tplId(A, "promo_bulan_ini"), params: ["Kemang"] }, { port });
    expect(await why(promo())).toBe("ERR_GATE_CLOSED:campaign_sending"); // P27: nothing at all while the legal gate is closed
    await openPromoGate(h.admin, A.tenantId, (fn) => as(OWN, fn));
    await anyHour(h.admin);
    expect(await why(promo())).toBe("ERR_VERSION_CONFLICT:promo_not_allowed");
    expect(port.sent).toEqual([]);
    // a care template still goes to an unmatched contact
    expect(await sendInboxMessage((fn) => as(FO, fn), key(), c.id, { kind: "template", templateId: await tplId(A, "konfirmasi_booking"), params: ["besok"] }, { port })).toMatchObject({ status: "sent" });
    await h.admin.query(`update conversations set patient_id = $2 where id = $1`, [c.id, p1.id]);
    expect(await why(promo())).toBe("ERR_VERSION_CONFLICT:promo_not_allowed");
    const text = (await as(OWN, (db) => publishConsentText(db, { purpose: "marketing_wa", body: "Saya setuju menerima promosi." }))).id;
    expect((await as(FO, (db) => grantConsent(db, key(), { patientId: p1.id, purpose: "marketing_wa", textId: text, channel: "in_person" }))).ok).toBe(true);
    expect(await promo()).toMatchObject({ status: "sent" });
  });
});

describe("PR-31: what the readers show", () => {
  it("the Otomasi log: a failure Meta reports later is Gagal, a claim without an answer is unknown after 15 minutes; each has its filter; B sees none", async () => {
    const p1 = await patient(A, "Pasien Gagal Sintetis");
    const p2 = await patient(A, "Pasien Hilang Sintetis");
    const a1 = await appointment(A, p1.id, wib(143, 14), DOC, svc);
    const a2 = await appointment(A, p2.id, wib(143, 15), DOC, svc);
    await runAutomationScan(worker, wib(140, 9));
    expect(await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(140, 9) })).toEqual({ sent: 2, failed: 0 });
    const states = async (f: Parameters<typeof automationLog>[2], who = OWN) => (await as(who, (db) => automationLog(db, "pengingat", f))).rows
      .filter((r) => [p1, p2].some((p) => r.patient_name && r.original_planned_for === "2031-05-26" && p)).map((r) => [r.patient_name, r.state]).sort();
    const [o1] = await outOf(a1);
    const [o2] = await outOf(a2);
    expect(await states("sent")).toEqual([["Pasien Gagal Sintetis", "sent"], ["Pasien Hilang Sintetis", "sent"]]);
    await deliver(statusEvent({ wabaId: WA.metaWabaId, phoneNumberId: WA.pn }, { id: o1.provider_message_id, status: "failed", to: p1.phone, at: nowSec() }));
    // a claim whose worker stopped, 16 minutes ago
    const stale = (min: number) => paused(["outbound_messages"], () => h.admin.query(`update outbound_messages set state = 'sending', sent_at = null, provider_message_id = null,
      message_id = null, decided_at = null, claimed_at = now() - make_interval(mins => $2) where id = $1`, [o2.id, min]));
    await stale(14);
    expect(await states("queued")).toEqual([["Pasien Hilang Sintetis", "sending"]]);
    await stale(16);
    expect(await states("failed")).toEqual([["Pasien Gagal Sintetis", "failed"]]);
    expect(await states("unknown")).toEqual([["Pasien Hilang Sintetis", "unknown"]]);
    expect(await states("sent")).toEqual([]);
    expect(await states("queued")).toEqual([]);
    expect(await states("all")).toEqual([["Pasien Gagal Sintetis", "failed"], ["Pasien Hilang Sintetis", "unknown"]]);
    expect((await as(BOWN, (db) => automationLog(db, "pengingat", "failed"))).rows).toEqual([]);
    // the queue row itself stays final
    expect((await ob(o1.id)).state).toBe("sent");
  });

  it("a message skipped when it goes out: under Dilewati, with its reason", async () => {
    const pt = await patient(A, "Pasien Dilewati Sintetis");
    const apt = await appointment(A, pt.id, wib(153, 14), DOC, svc);
    await runAutomationScan(worker, wib(150, 9));
    await cancel(apt);
    expect(await runOutboundDispatch(worker, { port: mockInboxPort(), now: wib(150, 9, 1) })).toEqual({ sent: 0, failed: 0 });
    const found = async (f: Parameters<typeof automationLog>[2]) => (await as(OWN, (db) => automationLog(db, "pengingat", f))).rows
      .filter((r) => r.patient_name === "Pasien Dilewati Sintetis").map((r) => [r.state, r.skip_reason]);
    for (const f of ["all", "skipped"] as const) expect(await found(f), f).toEqual([["skipped", "appointment_closed"]]);
    for (const f of ["queued", "sent", "failed", "unknown", "capped"] as const) expect(await found(f), f).toEqual([]);
    expect(SKIP.appointment_closed).toBeTruthy();
  });

  it("sends without an answer: the vendor's health and the clinic's backlog count them after 15 minutes; the other clinic stays ok", async () => {
    const C = await tenant("PT Klinik Gangguan Sintetis");
    const own = await person(C, "owner");
    await connect(C, own, "code-unverified-2");
    await limit(C, 10_000);
    const ids = await Promise.all([1, 2, 3].map(() => queued(C, wib(160, 9))));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await runOutboundDispatch(worker, { port: failing(new CloudApiError("send", 503, "unknown")), now: wib(160, 9) })).toEqual({ sent: 0, failed: 0 });
    } finally {
      quiet.mockRestore();
    }
    const wa = async (t: T, at: Date) => (await h.admin.query(`select vendor_health_whatsapp($1, $2) r`, [t.tenantId, at])).rows[0].r;
    const tone = async (t: T, at: Date) => (await h.admin.query(`select vendor_tenant_health($1, $2) r`, [t.tenantId, at])).rows[0].r;
    expect(await wa(C, wib(160, 9, 14))).toMatchObject({ failed_1h: 0, failed_24h: 0, codes: [] }); // still being sent
    expect(await wa(C, wib(160, 9, 16))).toMatchObject({ open: 0, failed_1h: 3, failed_24h: 3, attempts_1h: 3, codes: [{ code: "no_answer", count: 3 }] });
    expect(await tone(C, wib(160, 9, 16))).toBe("warning");
    expect(await wa(C, wib(160, 11))).toMatchObject({ failed_1h: 0, failed_24h: 3 });
    expect(await wa(C, wib(161, 10))).toMatchObject({ failed_1h: 0, failed_24h: 0, codes: [] });
    expect(await wa(B, wib(160, 9, 16))).toMatchObject({ failed_1h: 0, failed_24h: 0 });
    // the clinic's own backlog reads the clock: the same rows, claimed 14 and then 16 minutes ago
    const claimed = (min: number) => paused(["outbound_messages"], () => h.admin.query(`update outbound_messages set claimed_at = now() - make_interval(mins => $2) where id = any($1)`, [ids, min]));
    await claimed(14);
    expect(await as(own, (db) => outboundBacklog(db))).toMatchObject({ queued: [], unknown: [] });
    await claimed(16);
    expect((await as(own, (db) => outboundBacklog(db))).unknown).toEqual([{ planned_for: (await ob(ids[0])).planned, purpose: "care_reminder", count: 3 }]);
    // Pesan shows them to every inbox role (pesan/data.ts loadInbox), counts and purposes only
    for (const role of ["fo_cashier", "manager", "bc", "central_cs"] as const) {
      const who = await person(C, role, C.b1);
      expect(unansweredText((await as(who, (db) => outboundBacklog(db))).unknown), role)
        .toBe("3 pesan belum pasti terkirim dalam 24 jam terakhir (3 pengingat). WhatsApp tidak menjawab dan pesan tidak dikirim ulang otomatis.");
    }
    expect(unansweredText([])).toBeNull();
    expect((await as(own, (db) => outboundBacklog(db, C.b2))).unknown).toEqual([]);
    expect((await as(BOWN, (db) => outboundBacklog(db))).unknown).toEqual([]);
  });
});

// INTEGRATION-OPEN 6 (N14): the worker schedules the dispatch behind whatsappSending(), and its error reaches both heartbeats.
describe("the scheduled dispatch", () => {
  // one daemon cycle whose outbound queue reads the clock `at`
  async function daemon(id: string, at: Date) {
    const dir = mkdtempSync(join(tmpdir(), "outbound-hb-"));
    const pool = Object.create(worker) as pg.Pool;
    const clock = { outbound_claim_tenants: 0, outbound_claim_tenant: 1, outbound_release: 3, outbound_complete_attempt: 4 } as Record<string, number>; // the position of p_now
    pool.query = ((sql: string, args?: unknown[]) => {
      const i = clock[/select (\w+)\(/.exec(sql)?.[1] ?? ""];
      return worker.query(sql, args?.map((x, k) => (k === i ? at : x)));
    }) as never;
    const ac = new AbortController();
    try {
      await runWorkerLoop(pool, parseWorkerConfig({ WORKER_ID: id, WORKER_HEARTBEAT_FILE: join(dir, "hb.json") }), { signal: ac.signal, onCycle: () => ac.abort() });
      return { file: JSON.parse(readFileSync(join(dir, "hb.json"), "utf8")) as { ok: boolean; errors: string[] },
        db: (await h.admin.query(`select ok, error_count from ops_worker_heartbeats where worker_id = $1`, [id])).rows[0] };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const CFG = { graphVersion: "v21.0", appSecret: Buffer.from("x"), verifyToken: "x", otpPhoneNumberId: "1", otpAccessToken: "x" };
  const runDaemon = async (id: string, at: Date) => (await daemon(id, at)).file.errors.filter((e) => e.startsWith("outbound."));

  it("without the owner's WHATSAPP_* set: a due message stays queued and is not marked sent by the mock", async () => {
    const o = await queued(A, wib(170, 9));
    expect(whatsappSending()).toBe(false);
    expect(await runDaemon("n14-closed", wib(170, 9))).toEqual([]);
    expect(await ob(o)).toMatchObject({ state: "queued", attempt_count: 0, sent_at: null });
  });

  // VW-1: the real adapter over recorded answers, through the worker's own cycle. The global fetch stays untouched (afterEach).
  it("with the whole set the worker sends through the Cloud adapter: once; no answer is not sent twice; a refusal is shown", async () => {
    const at = wib(172, 9);
    const answers: (() => Promise<Response>)[] = [];
    const posts: { url: string; auth: string; body: { to: string; template: { name: string } } }[] = [];
    const recorded = (async (url: string, init: RequestInit) => {
      posts.push({ url, auth: (init.headers as Record<string, string>).authorization, body: JSON.parse(String(init.body)) });
      return answers.shift()!();
    }) as unknown as typeof fetch;
    setWhatsappConfigForTests(CFG);
    vi.mocked(configuredInboxPort).mockImplementation(() => createCloudInboxPort(CFG, recorded));
    try {
      expect(whatsappSending()).toBe(true);
      // what earlier tests left behind is over by now
      await runOutboundDispatch(worker, { port: mockInboxPort(), now: at });
      const steps: [string, () => Promise<Response>, Record<string, unknown>][] = [
        ["ok", async () => Response.json({ messages: [{ id: `wamid.VW1${Date.now()}` }] }), { state: "sent" }],
        ["timeout", async () => { throw new TypeError("fetch failed"); }, { state: "sending", sent_at: null }],
        ["refused", async () => new Response("{}", { status: 400 }), { state: "failed", error_code: "http_400" }],
      ];
      const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        for (const [name, answer, want] of steps) {
          const pt = await patient(A, "Pasien Kirim Nyata Sintetis");
          const o = await queued(A, at, { pt: pt.id });
          answers.push(answer);
          const before = posts.length;
          await runDaemon(`vw1-${name}`, at);
          await runDaemon(`vw1-${name}`, new Date(at.getTime() + H)); // the next cycles never repeat it
          expect(posts.slice(before).map((p) => [p.url, p.body.to, p.body.template.name]), name)
            .toEqual([[`https://graph.facebook.com/v21.0/${WA.pn}/messages`, pt.phone, "pengingat_janji"]]);
          expect(posts[before].auth, name).toMatch(/^Bearer .{10,}/); // the clinic's own token, not the platform's
          expect(posts[before].auth, name).not.toBe(`Bearer ${CFG.otpAccessToken}`);
          expect(await ob(o), name).toMatchObject({ ...want, attempt_count: 1 });
        }
      } finally {
        quiet.mockRestore();
      }
    } finally {
      vi.mocked(configuredInboxPort).mockReset();
      setWhatsappConfigForTests(undefined);
    }
  });

  // 0451: the queue filled while WhatsApp was off
  it("on the first day with a sender what is more than three days late is skipped, not sent; three days late still goes out", async () => {
    const at = wib(180, 9);
    const [old, fresh] = [await queued(A, wib(176, 9)), await queued(A, wib(177, 9))];
    const other = await queued(B, wib(176, 9));
    const port = mockInboxPort();
    await runOutboundDispatch(worker, { port, now: at });
    expect(await ob(old)).toMatchObject({ state: "skipped", skip_reason: "too_late", attempt_count: 0 });
    expect(await ob(other)).toMatchObject({ state: "skipped", skip_reason: "too_late" });
    expect((await ob(fresh)).state).toBe("sent");
    const ev = (await h.admin.query(`select payload from domain_events where aggregate_id = $1 and type = 'OutboundMessageSkipped'`, [old])).rows;
    expect(ev).toHaveLength(1);
    expect(Object.keys(ev[0].payload).sort()).toEqual(["outbound_id", "patient_id", "purpose", "skip_reason"]);
    expect(SKIP.too_late).toBe("Sudah lewat lebih dari 3 hari");
  });

  it("with the gate open a failing clinic shows in the heartbeat file and the database beat, and the other clinic's messages leave", async () => {
    const [first, second] = A.tenantId < B.tenantId ? [A, B] : [B, A];
    await queued(first, wib(171, 9));
    const o2 = await queued(second, wib(171, 9));
    await h.admin.query(`create function rc_claim() returns trigger language plpgsql as $f$ begin if new.tenant_id = '${first.tenantId}' then raise exception 'x' using errcode = 'P0001'; end if; return new; end $f$`);
    await h.admin.query(`create trigger rc_claim before update on outbound_messages for each row execute function rc_claim()`);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(whatsappSending).mockReturnValue(true);
    vi.mocked(configuredInboxPort).mockReturnValue(mockInboxPort());
    try {
      const hb = await daemon("n14-open", wib(171, 9));
      expect(hb.file.ok).toBe(false);
      expect(hb.file.errors).toContain("outbound.dispatch:tenant_failed");
      expect(hb.db).toMatchObject({ ok: false });
      expect((await ob(o2)).state).toBe("sent");
    } finally {
      vi.mocked(whatsappSending).mockReset();
      vi.mocked(configuredInboxPort).mockReset();
      quiet.mockRestore();
      await h.admin.query(`drop trigger rc_claim on outbound_messages`);
      await h.admin.query(`drop function rc_claim()`);
    }
  });
});

// VW-2, 0451: what Meta says about the account itself. Its own clinics: the last event ends a link.
describe("account events of Meta", () => {
  let C: T; let D: T; let COWN: P; let DOWN: P; let WC: Wa; let WD: Wa;
  const PARTNER = "900000000000009";
  let t0: number;
  beforeAll(async () => {
    C = await tenant("PT Klinik Akun Sintetis"); D = await tenant("PT Klinik Akun Lain Sintetis");
    COWN = await person(C, "owner"); DOWN = await person(D, "owner");
    WC = await connect(C, COWN, "code-unverified"); WD = await connect(D, DOWN, "code-cloud-after-bsp");
    for (const t of [C, D]) await limit(t, 10_000);
    t0 = nowSec() + 10;
  });
  const waba = async (t: T) => (await h.admin.query(`select * from waba_accounts where tenant_id = $1`, [t.tenantId])).rows[0];
  const num = async (t: T) => (await h.admin.query(`select * from wa_numbers where tenant_id = $1`, [t.tenantId])).rows[0];
  const notes = async (t: T, type: string) => (await h.admin.query(`select recipient_role, case when settled_at is null then 'open' else 'settled' end as state from notifications where tenant_id = $1 and type = $2 order by created_at, recipient_role`, [t.tenantId, type])).rows;
  const ev = (value: Record<string, unknown>, at: number, field?: string, entryId = WC.metaWabaId) => accountEvent({ entryId, field, at, value });
  const restriction = (type: string, at: number, expiration?: number) => ev({ event: "ACCOUNT_RESTRICTION", restriction_info: [{ restriction_type: type, ...(expiration ? { expiration } : {}) }] }, at);
  const canSend = async (t: T) => (await h.admin.query(`select inbox_can_send(n.tenant_id, n.waba_id, n.id) r from wa_numbers n where n.tenant_id = $1`, [t.tenantId])).rows[0].r as boolean;
  const ok = (outcome: string) => ({ status: 200, outcomes: [outcome] });

  it("a restriction on starting conversations: the queue waits, replies go on; owner and Admin Pusat are told once; the redelivery is a duplicate", async () => {
    const e = restriction("RESTRICTED_BIZ_INITIATED_MESSAGING", t0, t0 + 5 * 86_400);
    const raws = JSON.stringify(e);
    expect((await receiveMetaWebhook(worker, raws, "sha256=" + "0".repeat(64))).status).toBe(401); // a bad signature changes nothing
    expect((await waba(C)).restriction).toBeNull();
    expect(await deliver(e)).toEqual(ok("processed"));
    expect(await deliver(e)).toEqual(ok("duplicate"));
    expect(await waba(C)).toMatchObject({ restriction: "start", restricted_until: new Date((t0 + 5 * 86_400) * 1000), state: expect.not.stringMatching("revoked") });
    expect((await notes(C, "waba_restricted")).map((x) => x.recipient_role)).toEqual(["admin_pusat", "owner"]);
    expect(await canSend(C)).toBe(true);
    const st = (await as(COWN, (db) => wabaStatus(db))).waba!;
    expect(st).toMatchObject({ restriction: "start", sending_allowed: false });
    expect(restrictionText(st, "Asia/Jakarta")).toMatch(/^Meta membatasi WhatsApp klinik sampai .+ Balasan ke pasien yang baru menulis tetap terkirim\.$/);
    const now = new Date();
    const [o, other] = [await queued(C, now), await queued(D, now)];
    const port = mockInboxPort();
    await runOutboundDispatch(worker, { port, now });
    expect((await ob(o)).state).toBe("queued");
    expect((await ob(other)).state).toBe("sent"); // another clinic is not held
    expect((await waba(D)).restriction).toBeNull();
  });

  it("out of order: an older end changes nothing; the later one ends it, settles the notice, and the queue goes out", async () => {
    expect(await deliver(ev({ event: "DISABLED_UPDATE", ban_info: { waba_ban_state: "REINSTATE" } }, t0 - 5))).toEqual(ok("stale"));
    expect((await waba(C)).restriction).toBe("start");
    expect(await deliver(ev({ event: "DISABLED_UPDATE", ban_info: { waba_ban_state: "DISABLE" } }, t0 + 10))).toEqual(ok("processed"));
    expect(await canSend(C)).toBe(false);
    const st = (await as(COWN, (db) => wabaStatus(db))).waba!;
    expect(st).toMatchObject({ restriction: "all", restricted_until: null });
    expect(restrictionText(st, "Asia/Jakarta")).toContain("sampai Meta membukanya lagi");
    expect(await deliver(ev({ event: "DISABLED_UPDATE", ban_info: { waba_ban_state: "REINSTATE" } }, t0 + 20))).toEqual(ok("processed"));
    expect(await waba(C)).toMatchObject({ restriction: null, restricted_until: null });
    expect(await canSend(C)).toBe(true);
    expect((await notes(C, "waba_restricted")).every((x) => x.state !== "open")).toBe(true);
    // a restriction that was over before it reached us
    expect(await deliver(restriction("RESTRICTED_BIZ_INITIATED_MESSAGING", t0 + 30, nowSec() - 60))).toEqual(ok("stale"));
    expect((await waba(C)).restriction).toBeNull();
    const port = mockInboxPort();
    expect((await runOutboundDispatch(worker, { port, now: new Date() })).sent).toBeGreaterThanOrEqual(1);
  });

  it("quality, name, limit and verification are kept; a fall is told, an unknown number is not", async () => {
    const display_phone_number = (await num(C)).phone_number.replace("+", "");
    expect(await deliver(ev({ event: "UNFLAGGED", display_phone_number }, t0 + 1, "phone_number_quality_update"))).toEqual(ok("processed"));
    expect(await deliver(ev({ event: "FLAGGED", display_phone_number }, t0 + 2, "phone_number_quality_update"))).toEqual(ok("processed"));
    expect((await num(C)).quality_rating).toBe("red");
    expect(await notes(C, "waba_quality_low")).toHaveLength(2);
    expect(await deliver(ev({ decision: "REJECTED", display_phone_number, requested_verified_name: "X", rejection_reason: "NAME" }, t0 + 3, "phone_number_name_update"))).toEqual(ok("processed"));
    expect((await num(C)).display_name_status).toBe("declined");
    expect(await notes(C, "waba_name_declined")).toHaveLength(2);
    expect(await deliver(ev({ decision: "APPROVED", display_phone_number }, t0 + 4, "phone_number_name_update"))).toEqual(ok("processed"));
    expect((await notes(C, "waba_name_declined")).every((x) => x.state !== "open")).toBe(true);
    expect(await deliver(ev({ event: "ONBOARDING", display_phone_number, max_daily_conversations_per_business: "TIER_2K" }, t0 + 5, "phone_number_quality_update"))).toEqual(ok("processed"));
    expect((await waba(C)).portfolio_messaging_limit).toBe(2000);
    expect(await deliver(ev({ event: "PARTNER_CLIENT_CERTIFICATION_STATUS_UPDATE", partner_client_certification_info: { status: "APPROVED" } }, t0 + 6))).toEqual(ok("processed"));
    expect((await waba(C)).business_verification_status).toBe("verified");
    expect(await deliver(ev({ event: "FLAGGED", display_phone_number: "6281999999999" }, t0 + 7, "phone_number_quality_update"))).toEqual(ok("unknown_number"));
  });

  it("news without a consequence is answered 200 and leaves nothing; an unknown account is dropped; a malformed one is refused by itself", async () => {
    expect(await deliver(ev({ event: "BUSINESS_PRIMARY_LOCATION_COUNTRY_UPDATE" }, t0 + 40))).toEqual({ status: 200, outcomes: [] });
    expect(await deliver(ev({ whatever: 1 }, t0 + 40, "security"))).toEqual({ status: 200, outcomes: [] });
    expect(await deliver(ev({ event: "ACCOUNT_DELETED" }, t0 + 41, undefined, "777777777777777"))).toEqual(ok("dropped_unknown_route"));
    expect(await deliver(ev({ event: "ACCOUNT_DELETED" }, Number.NaN))).toEqual(ok("refused"));
    expect((await waba(C)).state).not.toBe("revoked");
  });

  it("the end of the link: late news of an earlier connection is ignored, the real one ends this clinic's link only", async () => {
    const removed = (at: number) => ev({ event: "PARTNER_REMOVED", waba_info: { waba_id: WC.metaWabaId, owner_business_id: "1" } }, at, undefined, PARTNER);
    expect(await deliver(removed(t0 - 86_400))).toEqual(ok("stale"));
    expect((await waba(C)).state).not.toBe("revoked");
    expect(await deliver(removed(t0 + 50))).toEqual(ok("processed"));
    expect(await deliver(removed(t0 + 50))).toEqual(ok("duplicate"));
    expect((await waba(C)).state).toBe("revoked");
    expect(await notes(C, "waba_revoked")).toHaveLength(1);
    expect((await notes(C, "waba_quality_low")).every((x) => x.state !== "open")).toBe(true);
    expect((await waba(D)).state).not.toBe("revoked");
    // receipts hold ids, times and codes only
    const rs = (await h.admin.query(`select raw_payload_enc from meta_webhook_receipts where kind = 'account'`)).rows;
    expect(rs.length).toBeGreaterThan(8);
    expect(rs.every((r) => r.raw_payload_enc === null)).toBe(true);
  });

  it("the definer refuses a staff connection and unknown fields", async () => {
    const p = JSON.stringify({ provider_event_id: `acct:${"0".repeat(64)}`, meta_waba_id: WD.metaWabaId, body_sha256: "0".repeat(64), at: new Date().toISOString(), event: "account_revoked", detail: {} });
    expect(await as(DOWN, (db) => db.query(`select meta_account_event($1::jsonb)`, [p]).then(() => "ok", (e) => e.code))).toBe("42501");
    expect(await worker.query(`select meta_account_event($1::jsonb || '{"x":1}')`, [p]).then(() => "ok", (e) => e.code)).toBe("22023");
    expect((await waba(D)).state).not.toBe("revoked");
  });
});
