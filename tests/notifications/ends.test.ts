// AU-people-settings-6 (0578): a notice that asks for a step ends when the step is done, one case per kind. Only the triggers of 0578 run here: the constraints and the other
// triggers are off, so a case holds no more than the rows its kind looks at. That the real commands change exactly these rows is tested where those commands are.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHarness, type Harness, testClient } from "../rls/harness";

type Row = Record<string, unknown>;
type Step = (x: Ctx) => Promise<unknown>;
type Ctx = { t: string; b: string; s: string; add: (table: string, row: Row) => Promise<string>; set: (table: string, id: string, row: Row) => Promise<unknown>; r: Record<string, string> };
/** `make` gives what the notice is about, `step` does what it asks for. `not` is something else that happens and must leave the notice open. */
type Case = { make: Step; step: Step; not?: Step };

const DAY = (d: number) => new Date(Date.now() + d * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const AGO = (minutes: number) => new Date(Date.now() - minutes * 60_000);
/** The subject row has a state that changes. */
const state = (table: string, from: string, to: string, more: Row = {}, not?: string): Case => ({
  make: (x) => x.add(table, { id: x.s, state: from, ...more }), step: (x) => x.set(table, x.s, { state: to }), ...(not ? { not: (x: Ctx) => x.set(table, x.s, { state: not }) } : {}),
});
const difference: Case = {
  make: async (x) => { x.r.diff = await x.add("depot_transfer_differences", { transfer_id: x.s, quantity: 3, value: 0, uncosted_qty: 0 }); },
  not: (x) => x.add("depot_transfer_decisions", { transfer_id: x.s, difference_id: x.r.diff, state: "posted", ...FOUND(1) }),
  step: (x) => x.add("depot_transfer_decisions", { transfer_id: x.s, difference_id: x.r.diff, state: "posted", ...FOUND(2) }),
};
const FOUND = (n: number) => ({ found_from: n, found_to: 0, lost: 0, found_from_value: 0, found_to_value: 0, lost_value: 0, found_from_uncosted: 0, found_to_uncosted: 0, lost_uncosted: 0 });
const check = (sealed: boolean, day = 0): Row => ({ kind: "emergency_kit", kit_event: "check", performed_on: DAY(day), kit_complete: true, kit_sealed: sealed, nearest_expiry: DAY(300) });
// recorded_at is left to the database, as logbook_record leaves it: a Date has whole milliseconds, so the later entry could carry the earlier time.
const kit: Case = { make: (x) => x.add("logbook_entries", check(false)), step: (x) => x.add("logbook_entries", check(true)) };
const schedule: Case = {
  make: (x) => x.add("device_schedules", { id: x.s, active: true, next_due_on: DAY(0) }), step: (x) => x.set("device_schedules", x.s, { next_due_on: DAY(180) }),
};
const report: Case = {
  make: async (x) => { x.r.rep = await x.add("clinical_incident_reports", { incident_id: x.s, channel: "bpom_obat" }); x.r.other = await x.add("clinical_incident_reports", { incident_id: x.s, channel: "kemenkes_alat" }); },
  not: (x) => x.set("clinical_incident_reports", x.r.rep, { sent_on: DAY(0) }),
  step: (x) => x.set("clinical_incident_reports", x.r.other, { withdrawn_at: new Date() }),
};
const ring: Case = {
  make: async (x) => { await x.add("visits", { id: x.s }); x.r.e = await x.add("treatment_executions", { visit_id: x.s, state: "started", stage: "anesthesia", stage_started_at: AGO(60) }); },
  step: (x) => x.set("treatment_executions", x.r.e, { stage: "treatment", stage_started_at: new Date() }),
};

const CASES: Record<string, Case> = {
  leave_requested: state("leave_requests", "pending", "approved"),
  approval_waiting_now: state("approvals", "pending", "approved"),
  commission_question: state("commission_questions", "open", "answered"),
  credential_expiry: {
    make: (x) => x.add("staff_credentials", { id: x.s, state: "verified" }),
    not: async (x) => { x.r.n = await x.add("staff_credentials", { replaces: x.s, state: "pending" }); },
    step: (x) => x.set("staff_credentials", x.r.n, { state: "verified" }),
  },
  competence_letter_due: { make: (x) => x.add("staff_competence_letters", { id: x.s, staff_id: x.b, recorded_at: AGO(60) }), step: (x) => x.add("staff_competence_letters", { staff_id: x.b, recorded_at: new Date() }) },
  delegation_due: {
    make: (x) => x.add("treatment_delegations", { id: x.s, staff_id: x.b, category: "laser", valid_until: DAY(5) }),
    not: (x) => x.add("treatment_delegations", { staff_id: x.b, category: "filler", valid_until: DAY(365) }),
    step: (x) => x.add("treatment_delegations", { staff_id: x.b, category: "laser", valid_until: DAY(365) }),
  },
  branch_paper_expiry: {
    make: (x) => x.add("branch_papers", { id: x.s, kind: "clinic_permit", recorded_at: AGO(60) }),
    not: (x) => x.add("branch_papers", { kind: "other", title: "Lain", recorded_at: new Date() }),
    step: (x) => x.add("branch_papers", { kind: "clinic_permit", recorded_at: new Date() }),
  },
  waitlist_offer: state("waitlist_entries", "offered", "booked"),
  pickup_doctor: {
    make: async (x) => { const p = await x.add("prescriptions", { visit_id: x.s }); x.r.p = await x.add("prescription_pickups", { prescription_id: p, state: "doctor" }); },
    step: (x) => x.set("prescription_pickups", x.r.p, { state: "waiting" }),
  },
  room_needs_doctor: { make: (x) => x.add("visits", { id: x.s }), not: (x) => x.add("treatment_marks", { visit_id: x.s, kind: "wait_doctor", is_on: true, set_at: new Date() }),
    step: (x) => x.add("treatment_marks", { visit_id: x.s, kind: "wait_doctor", is_on: false, set_at: new Date() }) },
  room_time_over: ring,
  incident_report_due: report,
  incident_report_line: report,
  addition_unpaid_finished: {
    make: async (x) => {
      const v = await x.add("visits", {});
      const inv = await x.add("invoices", { visit_id: v, state: "issued" });
      await x.add("treatment_executions", { visit_id: v, plan_item_id: x.s, outcome: "completed", state: "finished" });
      x.r.line = await x.add("invoice_lines", { invoice_id: inv, plan_item_id: x.s, line_total: 500_000 });
    },
    not: (x) => x.add("payment_allocations", { invoice_line_id: x.r.line, amount: 200_000, is_simulated: false }),
    step: (x) => x.add("payment_allocations", { invoice_line_id: x.r.line, amount: 300_000, is_simulated: false }),
  },
  instalment_due: {
    make: async (x) => {
      const v = await x.add("receivables", { collected_amount: 0, state: "open" });
      x.r.rec = v;
      await x.add("instalment_schedules", { id: x.s, receivable_id: v, state: "active", base_paid: 0 });
      await x.add("instalment_rows", { schedule_id: x.s, seq: 1, amount: 100_000, reminded_on: DAY(0) });
      await x.add("instalment_rows", { schedule_id: x.s, seq: 2, amount: 100_000 });
    },
    not: (x) => x.set("receivables", x.r.rec, { collected_amount: 50_000 }),
    step: (x) => x.set("receivables", x.r.rec, { collected_amount: 100_000 }),
  },
  medicine_stopped: { make: async () => {}, step: (x) => x.add("refunds", { invoice_id: x.s, state: "requested", requested_at: new Date(Date.now() + 1000) }) },
  package_ending: {
    make: async (x) => { await x.add("packages", { id: x.s, state: "active" }); x.r.one = await x.add("package_sessions", { package_id: x.s, state: "available" }); x.r.two = await x.add("package_sessions", { package_id: x.s, state: "reserved" }); },
    not: (x) => x.set("package_sessions", x.r.one, { state: "redeemed" }),
    step: (x) => x.set("package_sessions", x.r.two, { state: "redeemed" }),
  },
  session_reversal_asked: { make: async (x) => { x.r.v = await x.add("package_session_reversals", { session_id: x.s, state: "requested" }); }, step: (x) => x.set("package_session_reversals", x.r.v, { state: "confirmed" }) },
  session_reversal_confirmed: { make: async (x) => { x.r.v = await x.add("package_session_reversals", { session_id: x.s, state: "confirmed" }); }, step: (x) => x.set("package_session_reversals", x.r.v, { state: "done" }) },
  supplier_account_check: { make: async (x) => { x.r.a = await x.add("supplier_accounts", { supplier_id: x.s, state: "waiting" }); }, step: (x) => x.set("supplier_accounts", x.r.a, { state: "active" }) },
  vendor_invoice_reminder: state("vendor_invoices", "issued", "paid"),
  vendor_slip_missing: state("vendor_invoices", "issued", "paid"),
  transfer_difference: difference,
  transfer_difference_special: difference,
  transfer_difference_late: difference,
  device_problem: { make: async (x) => { x.r.p = await x.add("device_reports", { device_id: x.s }); }, step: (x) => x.set("device_reports", x.r.p, { closed_at: new Date() }) },
  device_head_low: { make: async (x) => { x.r.h = await x.add("device_heads", { device_id: x.s, rated_shots: 100, start_shots: 95 }); }, step: (x) => x.set("device_heads", x.r.h, { removed_at: new Date() }) },
  device_warranty_ending: { make: async (x) => { x.r.c = await x.add("device_cards", { device_id: x.s, warranty_until: DAY(20), warranty_told: DAY(20) }); }, step: (x) => x.set("device_cards", x.r.c, { warranty_until: DAY(385) }) },
  logbook_calibration_due: schedule,
  logbook_maintenance_due: schedule,
  temperature_out: {
    make: (x) => x.add("logbook_entries", { id: x.s, kind: "temperature", place_id: x.b, performed_on: DAY(0), out_of_range: true, recorded_at: AGO(60) }),
    not: (x) => x.add("logbook_entries", { kind: "temperature", place_id: x.s, performed_on: DAY(0), out_of_range: false, recorded_at: new Date() }), // another refrigerator
    step: (x) => x.add("logbook_entries", { kind: "temperature", place_id: x.b, performed_on: DAY(0), out_of_range: false, recorded_at: new Date() }),
  },
  kit_opened: kit,
  kit_problem: kit,
  waste_near_limit: {
    make: (x) => x.add("logbook_entries", { id: x.s, kind: "waste_stored", performed_on: DAY(-1) }),
    step: async (x) => x.add("waste_handover_items", { stored_id: x.s, handover_id: await x.add("logbook_entries", { kind: "waste_handover", performed_on: DAY(0) }) }),
  },
  automation_proposed: state("automation_scenario_drafts", "pending", "rejected"),
  site_text_waiting: {
    make: async (x) => { await x.add("catalog_versions", { item_id: x.s, version: 2, state: "active" }); x.r.w = await x.add("public_web_fields", { item_id: x.s, published: true, clinical_reviewed_version: 1 }); },
    not: (x) => x.set("public_web_fields", x.r.w, { caption: "Teks lain" }),
    step: (x) => x.set("public_web_fields", x.r.w, { clinical_reviewed_version: 2 }),
  },
};

// Kinds that end by a function of their own; a kind nobody ends is a decision, named here with its reason.
const OWN = ["allergy_reported", "breach_late", "breach_near", "clinical_request_pending", "complaint_contact_due", "complaint_contact_late", "complaint_klinis", "complaint_layanan", "complaint_overdue",
  "contact_request_new", "control_asked", "credential_waiting", "data_request_late", "data_request_near", "exam_handed_over", "followup_unreached", "goods_request", "incident_reported", "intake_ready",
  "lead_given", "lead_waiting", "online_check_late", "online_check_new", "online_check_red", "patient_page_request", "record_copy_checked", "record_copy_wanted", "resource_out", "room_patient_changed", "room_refill", "site_domain_broken",
  "site_domain_failed", "staff_left", "stock_arrived", "stock_empty", "stock_low", "stock_near_expiry", "stock_registration", "stock_vial_lapsed", "supervisor_chosen", "waba_name_declined", "waba_quality_low",
  "waba_restricted", "visit_doctor_changed"]; // the last: visit_doctor_notices (0673), its case in tests/visits/visit-doctor.test.ts
const BY_HAND: Record<string, string> = {
  account_recovery_issued: "somebody must look whether this was asked for", account_recovery_used: "somebody must look whether this was asked for",
  platform_recovery_issued: "somebody must look whether this was asked for", platform_recovery_used: "somebody must look whether this was asked for",
  branch_practice_changed: "the papers of the branch are read again, which leaves no row", online_check_answered: "the message is copied to the patient by hand",
  patient_search_abuse: "a person is spoken to", satusehat_ihs_changed: "somebody compares two names", session_reversal_record: "the note in the record is written by hand",
  stock_promo_wish: "marketing decides whether to make a promo", stock_recalled: "the shelf is looked at", waba_revoked: "the number is connected again outside the app",
  test_alert: "fixture", test_staff_alert: "fixture",
};

let h: Harness; let db: pg.Client; let clinic: { t: string; b: string }; let other: { t: string; b: string };
const quoted = (k: string) => `"${k}"`;
beforeAll(async () => {
  h = await createHarness();
  db = testClient({ connectionString: h.ownerUrl() });
  await db.connect();
}, 240_000);
afterAll(async () => { await db?.end(); await h?.close(); });

const add = (t: string, b: string) => async (table: string, row: Row): Promise<string> => {
  const has = new Set((await db.query(`select attname from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped`, [table])).rows.map((r) => r.attname));
  const full: Row = { id: randomUUID(), tenant_id: t, ...(has.has("branch_id") ? { branch_id: b } : {}), ...row };
  const k = Object.keys(full);
  await db.query(`insert into ${table} (${k.map(quoted)}) values (${k.map((_, i) => `$${i + 1}`)})`, Object.values(full));
  return full.id as string;
};
const set = (table: string, id: string, row: Row) => db.query(`update ${table} set ${Object.keys(row).map((k, i) => `${quoted(k)} = $${i + 2}`)} where id = $1`, [id, ...Object.values(row)]);
const open = async (id: string) => (await db.query(`select settled_at is null as o from notifications where id = $1`, [id])).rows[0].o as boolean;

describe("one case per kind", () => {
  beforeAll(async () => {
    clinic = { t: randomUUID(), b: randomUUID() }; other = { t: randomUUID(), b: randomUUID() };
    // Committed every 100: one transaction holds a lock per table, constraint and index it touches, more than the shared lock table of a default PostgreSQL (CI) has.
    await db.query(`set synchronous_commit = off`);
    await db.query(`do $$ declare r record; n int := 0; begin
      for r in select conrelid::regclass::text t, quote_ident(conname) c from pg_constraint where connamespace = 'public'::regnamespace and contype in ('f') and conparentid = 0 loop execute format('alter table %s drop constraint if exists %s', r.t, r.c); n := n + 1; if n % 100 = 0 then commit; end if; end loop;
      for r in select conrelid::regclass::text t, quote_ident(conname) c from pg_constraint where connamespace = 'public'::regnamespace and contype = 'c' and conrelid <> 0 and conislocal loop execute format('alter table %s drop constraint if exists %s cascade', r.t, r.c); n := n + 1; if n % 100 = 0 then commit; end if; end loop;
      for r in select a.attrelid::regclass::text t, quote_ident(a.attname) c from pg_attribute a join pg_class k on k.oid = a.attrelid where k.relnamespace = 'public'::regnamespace and k.relkind = 'r' and a.attnum > 0 and a.attnotnull and not a.attisdropped
                 and a.attidentity = '' and not exists (select 1 from pg_index i where i.indrelid = a.attrelid and i.indisprimary and a.attnum = any(i.indkey)) loop execute format('alter table %s alter column %s drop not null', r.t, r.c); n := n + 1; if n % 100 = 0 then commit; end if; end loop;
      for r in select tgrelid::regclass::text t, quote_ident(tgname) c from pg_trigger where not tgisinternal and tgfoid in ('notices_recheck'::regproc, 'notices_recheck_money'::regproc, 'site_text_tell'::regproc, 'automation_proposed_tell'::regproc)
        loop execute format('alter table %s enable always trigger %s', r.t, r.c); n := n + 1; if n % 100 = 0 then commit; end if; end loop;
      for r in select tgrelid::regclass::text t, quote_ident(tgname) c from pg_trigger where not tgisinternal and tgenabled in ('A', 'R') and tgfoid not in ('notices_recheck'::regproc, 'notices_recheck_money'::regproc, 'site_text_tell'::regproc, 'automation_proposed_tell'::regproc)
        loop execute format('alter table %s disable trigger %s', r.t, r.c); n := n + 1; if n % 100 = 0 then commit; end if; end loop;
    end $$`);
    await db.query(`set session_replication_role = replica`);
  }, 240_000);

  it("the cases are exactly the kinds of notice_done, and every other kind is a decision", async () => {
    const src = (await db.query(`select prosrc from pg_proc where proname = 'notice_done'`)).rows[0].prosrc as string;
    const ruled = [...src.matchAll(/WHEN '([a-z_]+)' THEN/g)].map((m) => m[1]).sort();
    expect(Object.keys(CASES).sort()).toEqual(ruled);
    const kinds = (await db.query(`select key from notification_types where not news order by key`)).rows.map((r) => r.key as string);
    expect(kinds.filter((k) => !CASES[k] && !OWN.includes(k) && !BY_HAND[k]), "a new kind: news, a rule in notice_done, its own function, or by hand with a reason").toEqual([]);
    expect([...OWN, ...Object.keys(BY_HAND)].filter((k) => !kinds.includes(k) || CASES[k])).toEqual([]);
    const code = (await db.query(`select string_agg(prosrc, ' ') s from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~ 'settled_at|settle'`)).rows[0].s as string;
    expect(OWN.filter((k) => !code.includes(k)), "ends by a function of its own").toEqual([]);
  });

  it.each(Object.keys(CASES))("%s", async (kind) => {
    const c = CASES[kind];
    const s = randomUUID();
    const x: Ctx = { ...clinic, s, r: {}, add: add(clinic.t, clinic.b), set };
    await c.make(x);
    await db.query(`delete from notifications where type = $1`, [kind]); // what the row itself told: AU-growth-vendor-8 has its own case below
    const tell = (o: { t: string; b: string }, subject = s) => add(o.t, o.b)("notifications", { type: kind, recipient_role: "manager", subject_kind: "x", subject_id: subject, created_at: AGO(30) });
    const [mine, colleagues, closed, foreign] = [await tell(clinic), await tell(clinic), await tell(clinic), await tell(other)];
    await set("notifications", closed, { acknowledged_at: AGO(5) });
    const step = async (f: Step) => { await db.query("begin"); try { await f(x); await db.query("commit"); } catch (e) { await db.query("rollback"); throw e; } };
    if (c.not) { await step(c.not); expect(await open(mine), "something else happened: it stays").toBe(true); }
    await step(c.step);
    expect(await open(mine), "the step is done").toBe(false);
    expect(await open(colleagues), "for everybody it was sent to").toBe(false);
    expect(await open(closed), "one that somebody closed by hand keeps who and when").toBe(true);
    expect(await open(foreign), "never one of another clinic").toBe(true);
  });

  it("two kinds end in a second way: the permit itself is taken back, the visit is closed", async () => {
    for (const [kind, table, row, change] of [["credential_expiry", "staff_credentials", { state: "verified" }, { state: "revoked" }], ["room_needs_doctor", "visits", {}, { closed_at: new Date() }]] as const) {
      const s = randomUUID();
      const x: Ctx = { ...clinic, s, r: {}, add: add(clinic.t, clinic.b), set };
      await x.add(table, { id: s, ...row });
      await db.query(`delete from notifications where type = $1`, [kind]);
      const id = await x.add("notifications", { type: kind, recipient_role: "manager", subject_kind: "x", subject_id: s, created_at: AGO(30) });
      expect(await open(id), kind).toBe(true);
      await set(table, s, change);
      expect(await open(id), kind).toBe(false);
    }
  });

  it("the time of a drip stays open in the treatment stage and ends with Selesai Infus (0674)", async () => {
    const s = randomUUID();
    const x: Ctx = { ...clinic, s, r: {}, add: add(clinic.t, clinic.b), set };
    const item = await x.add("plan_items", { catalog_version_id: await x.add("catalog_versions", { category: "infusion" }) });
    await x.add("visits", { id: s });
    const e = await x.add("treatment_executions", { visit_id: s, plan_item_id: item, state: "started", stage: "procedure", stage_started_at: AGO(70) });
    await x.add("treatment_observations", { visit_id: s, execution_id: e, kind: "start", recorded_at: AGO(60) });
    const id = await x.add("notifications", { type: "room_time_over", recipient_role: "nurse", subject_kind: "visit", subject_id: s, created_at: AGO(5) });
    await x.add("treatment_marks", { visit_id: s, execution_id: e, kind: "wait_doctor", is_on: true, set_at: new Date() }); // asks again, and it is still waited for
    expect(await open(id)).toBe(true);
    await x.add("treatment_observations", { visit_id: s, execution_id: e, kind: "end", recorded_at: new Date() });
    expect(await open(id)).toBe(false);
  });

  it("notice_done keeps what 0674 and 0675 each put in: the later body holds the drip and the desk", async () => {
    const body = (await h.admin.query(`select pg_get_functiondef('public.notice_done(public.notifications)'::regprocedure) as f`)).rows[0].f as string;
    const line = (kind: string) => body.split(/^ +WHEN '/m).find((x) => x.startsWith(`${kind}'`)) ?? "";
    expect(line("room_time_over")).toContain("treatment_infusion_since(e)");
    expect(line("approval_waiting_now")).toContain("x.state = 'pending'");
  });

  it("a decision that is refused, or a money step that is taken back, asks again", async () => {
    const s = randomUUID();
    const x: Ctx = { ...clinic, s, r: {}, add: add(clinic.t, clinic.b), set };
    x.r.diff = await x.add("depot_transfer_differences", { transfer_id: s, quantity: 3, value: 0, uncosted_qty: 0 });
    const id = await x.add("notifications", { type: "transfer_difference", recipient_role: "manager", subject_kind: "depot_transfer", subject_id: s, created_at: AGO(30) });
    const d = await x.add("depot_transfer_decisions", { transfer_id: s, difference_id: x.r.diff, state: "pending_approval", ...FOUND(3) });
    expect(await open(id)).toBe(false);
    await set("depot_transfer_decisions", d, { state: "declined" });
    expect(await open(id)).toBe(true);
  });

  it("the daily pass ends what the calendar ended and news of a role that is older than 30 days; nothing else", async () => {
    const x: Ctx = { ...clinic, s: randomUUID(), r: {}, add: add(clinic.t, clinic.b), set };
    await db.query(`delete from notifications`);
    await x.add("device_cards", { device_id: x.s, warranty_until: DAY(-1), warranty_told: DAY(-1) });
    const base = { recipient_role: "manager", subject_kind: "x", subject_id: x.s };
    const over = await x.add("notifications", { ...base, type: "device_warranty_ending", created_at: AGO(60 * 24 * 40) });
    const old = await x.add("notifications", { ...base, type: "goods_request_answered", created_at: AGO(60 * 24 * 31) });
    const fresh = await x.add("notifications", { ...base, type: "goods_request_answered", created_at: AGO(60 * 24 * 29) });
    const hand = await x.add("notifications", { ...base, type: "patient_search_abuse", created_at: AGO(60 * 24 * 90) });
    const foreign = await add(other.t, other.b)("notifications", { ...base, type: "goods_request_answered", created_at: AGO(60 * 24 * 31) });
    expect((await db.query(`select notices_end_tenant($1) n`, [clinic.t])).rows[0].n).toBe(2);
    expect(await Array.fromAsync([over, old, fresh, hand, foreign], open)).toEqual([false, false, true, true, true]);
    expect((await db.query(`select notices_end_tenant($1) n`, [clinic.t])).rows[0].n, "a second run").toBe(0);
  });

  it("AU-growth-vendor-8: a proposal tells the owner and Admin Pusat; a text of the site tells who checks it, once, and not the one who saved it", async () => {
    const x: Ctx = { ...clinic, s: randomUUID(), r: {}, add: add(clinic.t, clinic.b), set };
    await db.query(`delete from notifications`);
    const rows = async () => (await db.query(`select type, recipient_role r, count(*)::int n from notifications where settled_at is null and tenant_id = $1 group by 1, 2 order by 1, 2`, [clinic.t])).rows;
    await x.add("automation_scenario_drafts", { state: "pending" });
    expect(await rows()).toEqual([{ type: "automation_proposed", r: "admin_pusat", n: 1 }, { type: "automation_proposed", r: "owner", n: 1 }]);
    await db.query(`delete from notifications`);
    await x.add("catalog_versions", { item_id: x.s, version: 1, state: "active" });
    const text = await x.add("public_web_fields", { item_id: x.s, published: false });
    // The line on the homes of the owner and the facility head counts the same texts (site_texts_waiting).
    const waits = async (role: string, tenant = clinic.t) => {
      await db.query("begin");
      try { return (await db.query(`select site_texts_waiting() n from (select set_config('app.tenant_id', $1, true), set_config('app.roles', $2, true)) x`, [tenant, role])).rows[0].n as number; }
      catch (e) { return (e as { code: string }).code; } finally { await db.query("rollback"); }
    };
    expect(await rows(), "a text that is not meant for the site yet").toEqual([]);
    expect(await waits("owner")).toBe(0);
    const save = async (role: string, row: Row) => { await db.query("begin"); await db.query(`select set_config('app.roles', $1, true)`, [role]); await set("public_web_fields", text, row); await db.query("commit"); };
    await save("marketing", { published: true });
    await save("marketing", { caption: "sekali lagi" });
    expect(await rows()).toEqual([{ type: "site_text_waiting", r: "facility_head", n: 1 }, { type: "site_text_waiting", r: "owner", n: 1 }]);
    expect([await waits("owner"), await waits("facility_head"), await waits("owner", other.t), await waits("marketing"), await waits("admin_pusat")]).toEqual([1, 1, 0, "42501", "42501"]);
    await save("facility_head", { clinical_reviewed_version: 1 });
    expect(await rows()).toEqual([]);
    expect(await waits("facility_head")).toBe(0);
    await db.query("begin"); await db.query(`select set_config('app.roles', 'owner', true)`);
    await db.query(`update catalog_versions set state = 'superseded' where item_id = $1`, [x.s]);
    await x.add("catalog_versions", { item_id: x.s, version: 2, state: "active" }); // a new version of the service: the text is checked again
    await db.query("commit");
    expect(await rows()).toEqual([{ type: "site_text_waiting", r: "facility_head", n: 1 }]);
    await save("marketing", { published: false }); // taken off the site: nothing waits
    expect(await rows()).toEqual([]);
  });
});
