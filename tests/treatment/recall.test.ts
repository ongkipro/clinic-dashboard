// Wave 20 lane w20-recall (GAP-10, GAP-11; migration 0178). GAP-10: recall_after_days on a service version (1–730, null = off,
// services only, carried forward when omitted, audited as a catalog edit); a completed treatment of an item whose active version has
// a value creates one PR-30 'recall' follow-up (BC queue) due finished-day + N and no patient message (review M1); null, a stop, or a
// replay creates nothing more; another tenant never sees it; a recall failure never blocks the finish and leaves an ids-only
// RecallFollowUpFailed event. GAP-11: the recall trace lists the patients who received the batch in a treatment room (consumed, a bulk
// estimate, or issued and not yet consumed, with returns) and nothing of other branches or tenants. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { itemVersions, publish } from "../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord, type StepUp } from "../../src/modules/clinical/records/records";
import { followupList } from "../../src/modules/crm/followups/followups";
import { createDepot } from "../../src/modules/inventory/depots/depots";
import { issueMaterials, proposeReturn, requestMaterials, setItemClass } from "../../src/modules/inventory/materials/materials";
import { receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { recallTrace } from "../../src/modules/pharmacy/pharmacy";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay } from "../support/dates";
import { billAndPay } from "../support/bill";
import { stepUpForTests } from "../support/step-up";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "admin_pusat"];
const STEP: StepUp = stepUpForTests();

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Recall Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("RC1"), b2: await br("RC2") };
}
async function person(t: T, role: Role, branch?: string): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`rcl${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Recall ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch ?? t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branch ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
function png(): Buffer {
  const b = Buffer.alloc(80);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(640, 16);
  b.writeUInt32BE(240, 20);
  return b;
}
async function credential(t: T, p: P, branch: string) {
  for (const [kind, b] of [["str", null], ["sip", branch]] as const) {
    const id = (await h.admin.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
      [t.tenantId, p.staffId, kind, `NO-${++n}`, b, b ? "2099-12-31" : null, OWN.staffId])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, FH.staffId]);
  }
}
async function patient(phone: boolean): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  const pid = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Recall', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [A.tenantId, A.b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
  if (phone) await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [A.tenantId, pid, `+62857${String(10000000 + ++n)}`]);
  return pid;
}
// A visit with a signed exam, a one-item plan of `version` and an active consent.
async function ready(version: string, phone = true, known?: string) {
  const pid = known ?? await patient(phone);
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
  const { planId } = await as(DOC, (db) => createPlan(db, key(), examId, "Program Recall", "Kondisi uji"));
  const item = (await as(DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: version, qty: 1 }))).itemId;
  await as(DOC, (db) => signRecord(db, key(), examId, STEP));
  const t = await as(DOC, (db) => consentText(db, v, planId));
  await as(DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
  await billAndPay(h.admin, (fn) => as(FO, fn), v, [item]);
  return { pid, v, item };
}
const start = (v: string, item: string, materialRequestId?: string) =>
  as(DOC, (db) => startTreatment(db, key(), v, { performerId: DOC.staffId, identityConfirmed: true, planItemId: item, materialRequestId }));
const recalls = async (execution: string) => (await h.admin.query(
  `select f.id, f.rule_code, f.source_kind, f.role_queue, f.state, f.branch_id, f.patient_id, f.due_on::text due,
          ((e.finished_at at time zone 'Asia/Jakarta')::date)::text finished_day
     from followups f join treatment_executions e on e.id = f.source_id where f.rule_code = 'recall' and f.source_id = $1`, [execution])).rows;
const outbound = async (patient: string) => (await h.admin.query(`select id from outbound_messages where patient_id = $1`, [patient])).rows;
// the item's active version (the first describe publishes newer ones)
const activeOf = async (item: string) => (await h.admin.query(`select id from catalog_versions where item_id = $1 and state = 'active'`, [item])).rows[0].id as string;
const plusDays = (d: string, k: number) => new Date(Date.parse(`${d}T00:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);

let A: T; let B: T;
let OWN: P; let FH: P; let DOC: P; let FO: P; let PH: P; let PHB2: P; let BC: P; let MGR: P; let BOWN: P; let BBC: P; let BPH: P;
let botoxItem: string; let facial: string; let vial: string; let ROOMDEP: string; let G1: string; let BATCH: string; let OTHER: string; let bulk: string; let BULK: string;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head"); DOC = await person(A, "doctor"); FO = await person(A, "fo_cashier");
  PH = await person(A, "pharmacist"); PHB2 = await person(A, "pharmacist", A.b2); BC = await person(A, "bc"); MGR = await person(A, "manager");
  BOWN = await person(B, "owner"); BBC = await person(B, "bc"); BPH = await person(B, "pharmacist");
  await credential(A, DOC, A.b1);
  const svc = async (c: string, name: string, extra: Record<string, unknown>) => {
    const v = await as(OWN, (db) => publish(db, { kind: "service", code: c }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat persetujuan ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan",
      eligibility: [{ role: "doctor", mode: "performs" }], ...extra,
    } as never, "Layanan baru"));
    if (v.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    return v;
  };
  const b = await svc("RC-BTX", "Perawatan Recall", { recall_after_days: 90 });
  botoxItem = b.itemId;
  facial = (await svc("RC-FAC", "Facial Tanpa Recall", {})).versionId;
  // A room injectable with two batches.
  const vialCat = (await as(OWN, (db) => publish(db, { kind: "material", code: "RC-VIAL" }, { name: "Vial Recall", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
  vial = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: vialCat, unit: "ml", storage: "ruang", highValue: false, active: true }))).itemId;
  G1 = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [A.b1])).rows[0].id;
  const room = (await h.admin.query(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang Recall', 'treatment') returning id`, [A.tenantId, A.b1])).rows[0].id;
  ROOMDEP = (await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Depot Ruang Recall", kind: "ruang", roomId: room }))).depotId;
  await as(PH, (db) => receiveStock(db, key(), null, { itemId: vial, batchNo: "RC-B1", expiry: wibDay(300), quantity: "20", reason: "stok_awal" }));
  BATCH = (await h.admin.query(`select id from stock_batches where item_id = $1 and batch_no = 'RC-B1'`, [vial])).rows[0].id;
  const bulkCat = (await as(OWN, (db) => publish(db, { kind: "material", code: "RC-BULK" }, { name: "Kasa Recall", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 500 } as never, "Bahan"))).itemId;
  bulk = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: bulkCat, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId;
  await as(PH, (db) => receiveStock(db, key(), null, { itemId: bulk, batchNo: "RC-K1", expiry: wibDay(300), quantity: "50", reason: "stok_awal" }));
  BULK = (await h.admin.query(`select id from stock_batches where item_id = $1 and batch_no = 'RC-K1'`, [bulk])).rows[0].id;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("GAP-10: recall_after_days on the service", () => {
  it("bounds 1–730, services only; omitted carries forward, null turns it off; active at once and audited", async () => {
    // the clinical fields as published (unchanged → no clinical review); everything else omitted carries forward
    const field = { name: "Perawatan Recall", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, indications: "Indikasi",
      consent_template: "Templat persetujuan Perawatan Recall.", delegation: "Dokter" } as const;
    expect(await code(as(OWN, (db) => publish(db, { itemId: botoxItem }, { ...field, recall_after_days: 0 }, "Ubah recall")))).toBe("ERR_INVALID_INPUT");
    expect(await code(as(OWN, (db) => publish(db, { itemId: botoxItem }, { ...field, recall_after_days: 731 }, "Ubah recall")))).toBe("ERR_INVALID_INPUT");
    expect(await code(as(OWN, (db) => publish(db, { itemId: botoxItem }, { ...field, recall_after_days: 1.5 }, "Ubah recall")))).toBe("ERR_INVALID_INPUT");
    expect(await code(as(OWN, (db) => publish(db, { kind: "product", code: "RC-PRD" }, { name: "Produk", tax_category: "non_object", tax_basis: "Barang", normal_price: 1, recall_after_days: 30 }, "Produk")))).toBe("ERR_INVALID_INPUT");
    expect(await code(as(FO, (db) => publish(db, { itemId: botoxItem }, { ...field, recall_after_days: 30 }, "Ubah recall")))).toBe("ERR_FORBIDDEN");
    // omitted (e.g. the Katalog form): carried forward, operational only → active at once
    const kept = await as(OWN, (db) => publish(db, { itemId: botoxItem }, { ...field }, "Ubah harga"));
    expect(kept.state).toBe("active");
    const vs = await as(OWN, (db) => itemVersions(db, botoxItem));
    expect(vs.find((v) => v.id === kept.versionId)?.recallAfterDays).toBe(90);
    // null turns it off; 730 is allowed; both active at once with a settings_change audit row each
    const off = await as(MGR, (db) => publish(db, { itemId: botoxItem }, { ...field, recall_after_days: null }, "Matikan recall"));
    expect(off.state).toBe("active");
    expect((await h.admin.query(`select recall_after_days from catalog_versions where id = $1`, [off.versionId])).rows[0].recall_after_days).toBeNull();
    const max = await as(OWN, (db) => publish(db, { itemId: botoxItem }, { ...field, recall_after_days: 730 }, "Recall maksimal"));
    expect(max.state).toBe("active");
    const back = await as(OWN, (db) => publish(db, { itemId: botoxItem }, { ...field, recall_after_days: 90 }, "Recall 90 hari"));
    const audit = (await h.admin.query(`select reason_code from audit_events where tenant_id = $1 and object_kind = 'catalog_version' and object_id = any($2::uuid[])`,
      [A.tenantId, [off.versionId, max.versionId, back.versionId]])).rows.map((r) => r.reason_code);
    expect(audit).toEqual(["catalog_version_published", "catalog_version_published", "catalog_version_published"]);
  });
});

describe("GAP-10: the recall follow-up and its queued reminder", () => {
  it("a completed treatment creates one BC follow-up due finished-day + N and queues no patient message", async () => {
    const s = await ready(await activeOf(botoxItem));
    const { executionId } = await start(s.v, s.item);
    const fk = key();
    await as(DOC, (db) => finishTreatment(db, fk, executionId, { outcome: "completed" }));
    const fu = await recalls(executionId);
    expect(fu).toHaveLength(1);
    expect(fu[0]).toMatchObject({ rule_code: "recall", source_kind: "treatment_execution", role_queue: "bc", state: "open", branch_id: A.b1, patient_id: s.pid });
    expect(fu[0].due).toBe(plusDays(fu[0].finished_day, 90));
    const ev = (await h.admin.query(`select payload from domain_events where type = 'FollowUpCreated' and aggregate_id = $1`, [fu[0].id])).rows;
    expect(ev).toHaveLength(1);
    expect(Object.keys(ev[0].payload).sort()).toEqual(["followup_id", "patient_id", "role_queue", "rule_code", "source_id", "source_kind"]);
    expect(await outbound(s.pid)).toHaveLength(0); // review M1: the PR-94 message is a later step, never queued at finish
    // idempotent: replaying the finish creates nothing more
    await as(DOC, (db) => finishTreatment(db, fk, executionId, { outcome: "completed" }));
    expect(await recalls(executionId)).toHaveLength(1);
    // the BC of the branch reads it under the recall filter; another tenant's BC never does
    const mine = await as(BC, (db) => followupList(db, "open", "all", "recall"));
    expect(mine.followups.map((f) => f.id)).toContain(fu[0].id);
    expect(mine.followups.find((f) => f.id === fu[0].id)?.rule_code).toBe("recall");
    const other = await as(BBC, (db) => followupList(db, "all", "all", "recall"));
    expect(other.followups.map((f) => f.id)).not.toContain(fu[0].id);
    expect((await as(BOWN, (db) => followupList(db, "all", "all"))).followups.map((f) => f.id)).not.toContain(fu[0].id);
  });

  it("null recall = no task; a stop = no task", async () => {
    const s1 = await ready(facial);
    const e1 = (await start(s1.v, s1.item)).executionId;
    await as(DOC, (db) => finishTreatment(db, key(), e1, { outcome: "completed" }));
    expect(await recalls(e1)).toHaveLength(0);
    const s2 = await ready(await activeOf(botoxItem));
    const e2 = (await start(s2.v, s2.item)).executionId;
    await as(DOC, (db) => finishTreatment(db, key(), e2, { outcome: "patient_stop", reason: "Pasien memilih berhenti" }));
    expect(await recalls(e2)).toHaveLength(0);
  });

  it("PLAN 23: the work list holds no recall of a patient with a booking ahead; the recall is back once the booking is cancelled or past, and a second treatment replaces it", async () => {
    const book = async (pid: string, state: string, when: string) => {
      await h.admin.query(`alter table appointments disable trigger appointments_guard`);
      try {
        return (await h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as,
            state_changed_at, state_changed_by, state_reason)
          values ($1, $2, $3, $4, $5, now() + $6::interval, now() + $6::interval + interval '30 minutes', $7, 'phone', $5, 'fo_cashier',
            case when $7 <> 'booked' then now() end, case when $7 <> 'booked' then $5::uuid end, case when $7 = 'cancelled' then 'Uji batal' end) returning id`, [A.tenantId, A.b1, pid, facial, DOC.staffId, when, state])).rows[0].id as string;
      } finally {
        await h.admin.query(`alter table appointments enable always trigger appointments_guard`);
      }
    };
    const alter = async (sql: string, args: unknown[]) => {
      await h.admin.query(`alter table appointments disable trigger appointments_guard`);
      try {
        await h.admin.query(sql, args);
      } finally {
        await h.admin.query(`alter table appointments enable always trigger appointments_guard`);
      }
    };
    const treat = async (s: { v: string; item: string }) => {
      const e = (await start(s.v, s.item)).executionId;
      expect(await code(as(DOC, (db) => finishTreatment(db, key(), e, { outcome: "completed" })))).toBe("ok");
      expect((await h.admin.query(`select 1 from domain_events where type = 'RecallFollowUpFailed' and aggregate_id = $1`, [e])).rowCount).toBe(0);
      const rows = await recalls(e);
      expect(rows).toHaveLength(1); // the finish always records it
      return rows[0].id as string;
    };
    const listed = async (id: string) => (await as(BC, (db) => followupList(db, "open", "all", "recall"))).followups.some((f) => f.id === id);
    // the control visit of next week, booked before the treatment ends, only holds the recall back while it lies ahead
    const s = await ready(await activeOf(botoxItem));
    const control = await book(s.pid, "booked", "7 days");
    const r = await treat(s);
    expect(await listed(r)).toBe(false);
    expect((await as(BC, (db) => followupList(db, "all", "all", "recall"))).followups.some((f) => f.id === r)).toBe(true);
    await alter(`update appointments set starts_at = now() - interval '1 day', ends_at = now() - interval '1 day' + interval '30 minutes' where id = $1`, [control]);
    expect(await listed(r)).toBe(true);
    // a booking made later, at another branch and confirmed, counts too; cancelled, it does not
    const later = await book(s.pid, "confirmed", "40 days");
    await alter(`update appointments set branch_id = $2 where id = $1`, [later, A.b2]);
    expect(await listed(r)).toBe(false);
    await alter(`update appointments set state = 'cancelled', state_changed_at = now(), state_changed_by = $2, state_reason = 'Uji batal' where id = $1`, [later, DOC.staffId]);
    expect(await listed(r)).toBe(true);
    await book(await patient(false), "booked", "5 days");
    expect(await listed(r)).toBe(true); // somebody else's
    // the same service done again: the older recall is closed by the system, the new one is open; another patient's stays
    const mate = await treat(await ready(await activeOf(botoxItem)));
    await h.admin.query(`alter table visits disable trigger visits_guard`);
    try {
      await h.admin.query(`update visits set closed_at = clock_timestamp(), closed_by = $2 where id = $1`, [s.v, FO.staffId]);
    } finally {
      await h.admin.query(`alter table visits enable always trigger visits_guard`);
    }
    const next = await treat(await ready(await activeOf(botoxItem), false, s.pid));
    const states = async (id: string) => (await h.admin.query(`select state, outcome, closed_by from followups where id = $1`, [id])).rows[0];
    expect(await states(r)).toEqual({ state: "dismissed", outcome: "diganti", closed_by: null });
    expect([(await states(next)).state, (await states(mate)).state]).toEqual(["open", "open"]);
  });

  it("a recall failure never blocks the finish: the finish commits, no task, an ids-only RecallFollowUpFailed event", async () => {
    const s = await ready(await activeOf(botoxItem), false);
    const e = (await start(s.v, s.item)).executionId;
    // force the follow-up insert to fail for this patient only (a raw test trigger, removed right after)
    await h.admin.query(`create function public.zz_recall_boom() returns trigger language plpgsql as $f$ begin
      if new.rule_code = 'recall' and new.patient_id = '${s.pid}' then raise exception 'boom' using errcode = '23505'; end if; return new; end $f$`);
    await h.admin.query(`create trigger zz_recall_boom before insert on followups for each row execute function public.zz_recall_boom()`);
    await h.admin.query(`alter table followups enable always trigger zz_recall_boom`);
    try {
      // a unique_violation must not surface as the finish's own idempotency conflict (review M2)
      expect(await code(as(DOC, (db) => finishTreatment(db, key(), e, { outcome: "completed" })))).toBe("ok");
    } finally {
      await h.admin.query(`drop trigger zz_recall_boom on followups`);
      await h.admin.query(`drop function public.zz_recall_boom()`);
    }
    expect((await h.admin.query(`select state, outcome from treatment_executions where id = $1`, [e])).rows[0]).toEqual({ state: "finished", outcome: "completed" });
    expect(await recalls(e)).toHaveLength(0);
    const ev = (await h.admin.query(`select aggregate_kind, payload from domain_events where type = 'RecallFollowUpFailed' and aggregate_id = $1`, [e])).rows;
    expect(ev).toEqual([{ aggregate_kind: "treatment_execution", payload: { execution_id: e, plan_item_id: s.item, error: "sqlstate_23505" } }]);
  });

  it("the recall rule is a legal follow-up shape only with its execution source and the BC queue", async () => {
    const s = await ready(await activeOf(botoxItem));
    expect(await code(h.admin.query(`insert into followups (tenant_id, branch_id, patient_id, rule_code, source_kind, source_id, step, role_queue, original_due_on, due_on)
      values ($1, $2, $3, 'recall', 'treatment_execution', gen_random_uuid(), 'recall', 'cs', current_date, current_date)`, [A.tenantId, A.b1, s.pid]))).toBe("raw:23514");
  });
});

describe("GAP-11: the recall trace includes room-consumed batches", () => {
  it("lists the room patients (consumed, bulk estimate, issued not yet used with its return) of this batch only; other branches and tenants are refused", async () => {
    // consumed: issued to the room and used in a completed treatment
    const s1 = await ready(facial);
    const r1 = (await as(DOC, (db) => requestMaterials(db, key(), { visitId: s1.v, roomDepotId: ROOMDEP, planItemId: s1.item, lines: [{ itemId: vial, quantity: "2" }] }))).requestId;
    await as(PH, (db) => issueMaterials(db, key(), r1, { fromDepotId: G1 }));
    const e1 = (await start(s1.v, s1.item, r1)).executionId;
    await as(DOC, (db) => finishTreatment(db, key(), e1, { outcome: "completed", materials: { [r1]: [{ itemId: vial, quantity: "1.5" }] } }));
    // issued, treatment not finished yet
    const s2 = await ready(facial);
    const r2 = (await as(DOC, (db) => requestMaterials(db, key(), { visitId: s2.v, roomDepotId: ROOMDEP, planItemId: s2.item, lines: [{ itemId: vial, quantity: "1" }] }))).requestId;
    await as(PH, (db) => issueMaterials(db, key(), r2, { fromDepotId: G1 }));
    // another batch of the same item: its patient is not listed
    await as(PH, (db) => receiveStock(db, key(), null, { itemId: vial, batchNo: "RC-B2", expiry: wibDay(100), quantity: "5", reason: "stok_awal" }));
    OTHER = (await h.admin.query(`select id from stock_batches where item_id = $1 and batch_no = 'RC-B2'`, [vial])).rows[0].id;
    const s3 = await ready(facial);
    const r3 = (await as(DOC, (db) => requestMaterials(db, key(), { visitId: s3.v, roomDepotId: ROOMDEP, planItemId: s3.item, lines: [{ itemId: vial, quantity: "1" }] }))).requestId;
    await as(PH, (db) => issueMaterials(db, key(), r3, { fromDepotId: G1 })); // FEFO: RC-B2 expires first
    const picked = (await h.admin.query(`select batch_id from material_issue_lines where request_id = $1`, [r3])).rows.map((x) => x.batch_id);
    expect(picked).toEqual([OTHER]);

    // a bulk item used as an estimate (no batch on the consumption line; a consumed bulk line is never returned, 0079)
    await as(PH, (db) => setItemClass(db, key(), bulk, "bulk"));
    const s4 = await ready(facial);
    const r4 = (await as(DOC, (db) => requestMaterials(db, key(), { visitId: s4.v, roomDepotId: ROOMDEP, planItemId: s4.item, lines: [{ itemId: bulk, quantity: "4" }] }))).requestId;
    await as(PH, (db) => issueMaterials(db, key(), r4, { fromDepotId: G1 }));
    const e4 = (await start(s4.v, s4.item, r4)).executionId;
    await as(DOC, (db) => finishTreatment(db, key(), e4, { outcome: "completed", materials: { [r4]: [{ itemId: bulk, quantity: "3" }] } }));
    const tb = await as(PH, (db) => recallTrace(db, BULK));
    expect(tb.room.map((x) => ({ patient: x.patient.patient_id, basis: x.basis, quantity: Number(x.quantity), returned: Number(x.returned) })))
      .toEqual([{ patient: s4.pid, basis: "estimated", quantity: 4, returned: 0 }]);
    // part of an issued, not yet used request comes back unopened: listed with what came back
    await as(DOC, (db) => proposeReturn(db, key(), r2, { condition: "unopened", lines: [{ itemId: vial, quantity: "0.5" }] }));

    const tr = await as(PH, (db) => recallTrace(db, BATCH));
    const rows = tr.room.map((x) => ({ patient: x.patient.patient_id, basis: x.basis, quantity: Number(x.quantity), returned: Number(x.returned) }));
    expect(rows).toEqual(expect.arrayContaining([{ patient: s1.pid, basis: "consumed", quantity: 1.5, returned: 0 }, { patient: s2.pid, basis: "issued", quantity: 1, returned: 0.5 }]));
    expect(rows).toHaveLength(2);
    expect(tr.room.every((x) => x.patient.mrn?.startsWith("RM-"))).toBe(true);
    expect(JSON.stringify(tr)).not.toContain("Facial Tanpa Recall"); // no treatment name
    expect((await as(PH, (db) => recallTrace(db, OTHER))).room.map((x) => x.patient.patient_id)).toEqual([s3.pid]);
    // role and scope as 0087: the manager reads; another branch's pharmacist, another tenant and a doctor do not
    expect(await code(as(MGR, (db) => recallTrace(db, BATCH)))).toBe("ok");
    expect(await code(as(PHB2, (db) => recallTrace(db, BATCH)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BPH, (db) => recallTrace(db, BATCH)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(DOC, (db) => recallTrace(db, BATCH)))).toBe("ERR_FORBIDDEN");
  });
});
