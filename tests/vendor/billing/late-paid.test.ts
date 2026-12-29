// 0661 (DEC-383): AutoLaris says "paid" after an attempt of a vendor bill ended. A failed attempt with a provider id takes the money as an expired one does;
// another amount or an unconfirmed rule books nothing and raises a review; an answer repeated or concurrent books once; attempts are asked hourly until
// expiry + 24 hours and daily until expiry + 30 days. Mock port only, synthetic data only. The reviews and their closing: review-close.test.ts.
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { APP_GROUP_ROLE, VENDOR_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { bayar, runAdvice, tenantView } from "../../../src/modules/vendor/billing/billing";
import { adviceExpired, advicePending, adviceSettled, createRc07, createSurcharged, EXPIRED_STATUS, SETTLED_STATUS, timeout } from "../../../src/modules/vendor/billing/fixtures";
import { mockAutolarisPort } from "../../../src/modules/vendor/billing/mock";
import { createHarness, type Harness, testPool } from "../../rls/harness";
import { issue } from "./issue";

const FAILED_STATUS = "FIXTURE_FAILED_Q13";
const adviceFailed = () => ({ http: 200, body: { rc: "00", ket: "Sukses", data: { status: FAILED_STATUS } } });
const HOUR = 3_600_000, DAY = 24 * HOUR;
const T0 = new Date("2026-10-06T09:00:00+07:00"); // the attempt; it expires 24 hours later
const at = (ms: number) => new Date(T0.getTime() + ms);
const EXPIRY = DAY;

let h: Harness;
let app: pg.Pool, exec: pg.Pool, owner: pg.Pool, vendor: pg.Pool;
let n = 0;
const q = async (sql: string, args: unknown[] = []) => (await h.admin.query(sql, args)).rows;
type Clinic = { t: string; acc: string; inv: string; total: number };
async function clinic(): Promise<Clinic> {
  const t = (await q(`insert into tenants_registry (lifecycle_state) values ('live') returning id`))[0].id as string;
  await q(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Terlambat Sintetis', 'emkm')`, [t]);
  await q(`alter table tenant_lifecycle_events disable trigger user`);
  await q(`insert into tenant_lifecycle_events (tenant_id, from_state, to_state, reason, actor_kind, actor, at) values ($1, 'onboarding', 'live', 'Fixture uji terlambat', 'service', 'late.fixture', $2)`, [t, at(-DAY)]);
  await q(`alter table tenant_lifecycle_events enable trigger user`);
  const acc = (await q(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`late${++n}@sintetis.test`]))[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t, accountId: acc, displayName: "Pemilik Sintetis" });
  await assignRole(h.admin, { tenantId: t, staffId, role: "owner" });
  await issue(owner, at(-DAY));
  const i = (await q(`select id, total_rupiah from vendor_invoices where tenant_id = $1`, [t]))[0];
  return { t, acc, inv: i.id, total: i.total_rupiah };
}
const ctx = (c: Clinic) => resolveContext(app, c.acc, { tenantId: c.t, actingRole: "owner" });
const pay = async (c: Clinic, port: ReturnType<typeof mockAutolarisPort>, now = T0) =>
  bayar(app, exec, await ctx(c), port, { key: crypto.randomUUID(), invoiceId: c.inv, channel: "VABNI", payer: { id: "T1", name: "PT Sintetis", phone: "081200000000", email: "a@sintetis.test" }, now });
const attempts = (c: Clinic) => q(`select id, state, closed_by, provider_trx_id from vendor_payment_attempts where invoice_id = $1 order by seq`, [c.inv]);
const reviews = async (c: Clinic) => (await q(`select kind from vendor_billing_reviews where tenant_id = $1 order by created_at`, [c.t])).map((r) => r.kind);
const record = async (id: string, x: { http: number | null; body: unknown }, now: Date, db: pg.Pool = exec) =>
  (await db.query(`select vendor_billing_advice_record($1, $2, $3::jsonb, $4, 'billing.advice') r`, [id, x.http, JSON.stringify(x.body ?? {}), now])).rows[0].r as string;
const due = async (id: string, now: Date) => (await exec.query(`select attempt_id from vendor_billing_advice_due($1, 500)`, [now])).rows.some((r) => r.attempt_id === id);
const money = async (c: Clinic) => (await q(`select (select state from vendor_invoices where id = $2) bill, (select count(*)::int from vendor_payments where tenant_id = $1) payments,
  (select coalesce(sum(settled_rupiah), 0)::int from vendor_payments where tenant_id = $1) settled, (select coalesce(sum(amount_rupiah), 0)::int from vendor_payment_allocations where tenant_id = $1) used,
  (select coalesce(sum(remaining_rupiah), 0)::int from vendor_credit_notes where tenant_id = $1 and kind = 'overpayment') credit`, [c.t, c.inv]))[0];
// An attempt of this clinic that ended or stayed open by the way the worker takes.
async function ended(state: "failed" | "expired" | "pending") {
  const c = await clinic(), port = mockAutolarisPort();
  const id = (await pay(c, port)).attemptId;
  await record(id, state === "failed" ? adviceFailed() : state === "expired" ? adviceExpired() : advicePending(), at(2 * 60_000));
  expect((await attempts(c))[0].state).toBe(state);
  return { c, id, port };
}
const rule = (meaning: string, status: string) => q(`insert into autolaris_settlement_rules (meaning, status, confirmed, flag, evidence_ref) values ($1, $2, true, 'pending_q13', 'FIXTURE-Q13') on conflict (meaning, status) do nothing`, [meaning, status]);
const NOTHING = { bill: "issued", payments: 0, settled: 0, used: 0, credit: 0 };

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 3 }, APP_GROUP_ROLE);
  exec = testPool({ connectionString: h.urlAs(await h.createLoginRole("", ["clinic_executor"])), max: 3 });
  vendor = testPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 1 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  await q(`alter table vendor_billing_policy disable trigger vendor_billing_policy_guard`);
  await q(`update vendor_billing_policy set channel_fee_bearer = 'vendor', fee_bearer_ref = 'UJI-Q16', tax_treatment_ref = 'SURAT-KONSULTAN-PAJAK-UJI'`);
  await q(`alter table vendor_billing_policy enable always trigger vendor_billing_policy_guard`);
  await q(`alter table vendor_profile disable trigger user`);
  await q(`update vendor_profile set is_pkp = false, pkp_effective_from = null, tax_evidence_ref = 'SURAT-NON-PKP-UJI' where id = 1`);
  await q(`alter table vendor_profile enable trigger user`);
}, 300_000);
beforeEach(async () => {
  for (const [m, s] of [["settled", SETTLED_STATUS], ["expired", EXPIRED_STATUS], ["failed", FAILED_STATUS]]) await rule(m, s);
});
afterAll(async () => {
  for (const p of [app, exec, vendor, owner]) await p?.end();
  await h?.close();
});

describe("0661 paid after the attempt failed", () => {
  it("the worker asks again and the confirmed answer of the same amount pays the bill; the same answer again books nothing more", async () => {
    const { c, id } = await ended("failed");
    expect(await due(id, at(3 * HOUR))).toBe(true);
    expect(await record(id, adviceSettled(c.total), at(3 * HOUR))).toBe("settled");
    const paid = { bill: "paid", payments: 1, settled: c.total, used: c.total, credit: 0 };
    expect(await money(c)).toEqual(paid);
    expect((await attempts(c))[0]).toMatchObject({ state: "paid", closed_by: "advice" });
    expect(await record(id, adviceSettled(c.total), at(4 * HOUR))).toBe("settled"); // paid already: true, and no second payment
    expect(await money(c)).toEqual(paid);
    expect(await due(id, at(5 * HOUR))).toBe(false);
    expect(await reviews(c)).toEqual([]);
    expect((await q(`select count(*)::int n from vendor_advice_observations where attempt_id = $1`, [id]))[0].n).toBe(3); // every answer is kept
    expect((await withTenantContext(app, await ctx(c), (db) => tenantView(db))).invoices[0].payments).toEqual([expect.objectContaining({ amount: c.total, method: "provider" })]);
  });
  it("runAdvice counts it as settled only when it is booked", async () => {
    const { c, port } = await ended("failed");
    const trx = (await attempts(c))[0].provider_trx_id;
    port.next("advice", adviceSettled(c.total));
    const only = { ...port, advice: (x: string) => (x === trx ? port.advice(x) : Promise.resolve(advicePending())) };
    expect(await runAdvice(exec, only, { now: at(3 * HOUR), limit: 500 })).toMatchObject({ settled: 1, errors: 0 });
    expect(await money(c)).toMatchObject({ bill: "paid", payments: 1 });
  });
  it("two workers with the same answer at once: one payment", async () => {
    const { c, id } = await ended("failed");
    expect(await Promise.all([1, 2, 3].map(() => record(id, adviceSettled(c.total), at(3 * HOUR))))).toEqual(["settled", "settled", "settled"]);
    expect(await money(c)).toEqual({ bill: "paid", payments: 1, settled: c.total, used: c.total, credit: 0 });
  });
  it("the clinic paid again meanwhile: what the bill does not need is its credit, and another clinic gets nothing", async () => {
    const other = await clinic();
    const { c, id, port } = await ended("failed");
    const again = await pay(c, port, at(HOUR));
    expect(again.state).toBe("pending");
    expect(await record(again.attemptId, adviceSettled(c.total), at(2 * HOUR))).toBe("settled");
    expect(await record(id, adviceSettled(c.total), at(3 * HOUR))).toBe("settled");
    expect(await money(c)).toEqual({ bill: "paid", payments: 2, settled: 2 * c.total, used: c.total, credit: c.total });
    expect(await money(other)).toEqual(NOTHING);
    expect((await withTenantContext(app, await ctx(other), (db) => tenantView(db)))).toMatchObject({ credit_balance: 0, invoices: [{ state: "issued", payments: [], attempts: [] }] });
  });
  it("another amount, an unknown word and an unconfirmed rule book no money and raise a review", async () => {
    const { c, id } = await ended("failed");
    expect(await record(id, adviceSettled(c.total - 1), at(3 * HOUR))).toBe("amount_mismatch");
    expect(await reviews(c)).toEqual(["amount_mismatch"]);
    expect(await record(id, { http: 200, body: { rc: "00", data: { status: "PENDING_Q13_PLACEHOLDER", amount: String(c.total) } } }, at(4 * HOUR))).toBe("settled_unconfirmed");
    expect(await reviews(c)).toEqual(["amount_mismatch", "advice_unconfirmed"]);
    expect(await record(id, { http: 200, body: { rc: "02", data: { status: SETTLED_STATUS, amount: String(c.total) } } }, at(5 * HOUR))).toBe("pending");
    expect(await money(c)).toEqual(NOTHING);
    expect((await attempts(c))[0].state).toBe("failed");
  });
  it("closed because AutoLaris asked another total: it is asked too, only the amount of the bill is booked", async () => {
    const c = await clinic(), port = mockAutolarisPort();
    port.next("create", createSurcharged(`66100${++n}`, c.total));
    const a = await pay(c, port);
    expect((await attempts(c))[0]).toMatchObject({ state: "failed", closed_by: "total_mismatch" });
    expect(await due(a.attemptId, new Date())).toBe(false); // far past the last read
    await q(`update vendor_payment_attempts set advice_next_at = $2 where id = $1`, [a.attemptId, at(60_000)]); // the clock of this file is behind creating_since
    expect(await due(a.attemptId, at(HOUR))).toBe(true);
    expect(await record(a.attemptId, adviceSettled(c.total + 3000), at(HOUR))).toBe("amount_mismatch");
    expect(await money(c)).toEqual(NOTHING);
    expect(await reviews(c)).toEqual(["total_mismatch", "amount_mismatch"]);
    expect(await record(a.attemptId, adviceSettled(c.total), at(2 * HOUR))).toBe("settled");
    expect(await money(c)).toMatchObject({ bill: "paid", payments: 1, settled: c.total });
  });
  it("closed because of another total, on the real clock: due from its creation, without a next read written", async () => {
    const c = await clinic(), port = mockAutolarisPort(), now = new Date();
    port.next("create", createSurcharged(`66200${++n}`, c.total));
    const a = await pay(c, port, now);
    expect(await due(a.attemptId, new Date(now.getTime() + HOUR))).toBe(true);
  });
  it("an attempt without a provider id is never asked, and an answer for it is never called settled: a person looks", async () => {
    for (const x of [createRc07(), timeout()]) {
      const c = await clinic(), port = mockAutolarisPort();
      port.next("create", x);
      const a = await pay(c, port);
      expect(await due(a.attemptId, at(HOUR))).toBe(false);
      expect(await record(a.attemptId, adviceSettled(c.total), at(HOUR)), a.state).toBe("unbooked");
      expect(await money(c)).toEqual(NOTHING);
      expect(await reviews(c)).toEqual(["attempt_unknown"]);
      expect((await attempts(c))[0].state).toBe(a.state);
    }
  });
  it("the guard: a failed attempt becomes paid and nothing else, and not without a provider id", async () => {
    const { id } = await ended("failed");
    for (const s of ["pending", "unknown", "expired", "creating"]) await expect(h.admin.query(`update vendor_payment_attempts set state = $2 where id = $1`, [id, s]), s).rejects.toMatchObject({ code: "40001" });
    const c = await clinic(), port = mockAutolarisPort();
    port.next("create", createRc07());
    const a = await pay(c, port);
    await expect(h.admin.query(`update vendor_payment_attempts set state = 'paid' where id = $1`, [a.attemptId])).rejects.toMatchObject({ code: "23514" });
  });
});

describe("0661 how long AutoLaris is asked", () => {
  it.each(["pending", "expired", "failed"] as const)("%s: hourly until expiry + 24 hours, then once a day until expiry + 30 days, then no more", async (state) => {
    const { c, id } = await ended(state);
    // the rhythm of the last hours: an answer that decides nothing
    for (const k of [30, 31, 32, 33]) await record(id, advicePending(), at(k * HOUR));
    expect([await due(id, at(33.9 * HOUR)), await due(id, at(34 * HOUR))]).toEqual([false, true]);
    const end = EXPIRY + DAY;
    await record(id, advicePending(), at(end));
    expect([await due(id, at(end + 0.9 * HOUR)), await due(id, at(end + HOUR))]).toEqual([false, true]);
    await record(id, advicePending(), at(end + HOUR));
    expect([await due(id, at(end + 24 * HOUR)), await due(id, at(end + 25 * HOUR))]).toEqual([false, true]);
    // no answer at all waits a day too
    await record(id, timeout(), at(end + 25 * HOUR));
    expect([await due(id, at(end + 48 * HOUR)), await due(id, at(end + 49 * HOUR))]).toEqual([false, true]);
    expect([await due(id, at(EXPIRY + 30 * DAY)), await due(id, at(EXPIRY + 30 * DAY + 60_000))]).toEqual([true, false]);
    // day 20 after the expiry: the money is booked
    expect(await record(id, adviceSettled(c.total), at(EXPIRY + 20 * DAY))).toBe("settled");
    expect(await money(c)).toEqual({ bill: "paid", payments: 1, settled: c.total, used: c.total, credit: 0 });
  });
  it.each([["pending", 4], ["expired", 60], ["failed", 60]] as const)("%s after its first answer: read again after %i minutes; the quick first reads are for an attempt that is open", async (state, minutes) => {
    const { id } = await ended(state); // its first answer, 2 minutes after the start
    const first = 2 + minutes, next = first + (state === "pending" ? 10 : 60), M = 60_000;
    expect([await due(id, at((first - 1) * M)), await due(id, at(first * M))]).toEqual([false, true]);
    await record(id, advicePending(), at(first * M));
    expect([await due(id, at((next - 1) * M)), await due(id, at(next * M))]).toEqual([false, true]);
  });
  it("without a time nothing is asked, recorded or raised", async () => {
    const { c, id } = await ended("pending");
    const before = [await attempts(c), await money(c), await reviews(c)];
    await expect(exec.query(`select vendor_billing_recover(null, 'billing.recover')`)).rejects.toMatchObject({ code: "22023" });
    await expect(exec.query(`select vendor_billing_advice_record($1, 200, '{"rc":"02"}', null, 'billing.advice')`, [id])).rejects.toMatchObject({ code: "22023" });
    expect((await exec.query(`select 1 from vendor_billing_advice_due(null, 500)`)).rows).toEqual([]);
    expect([await attempts(c), await money(c), await reviews(c)]).toEqual(before);
    expect((await q(`select count(*)::int n from vendor_billing_reviews where kind = 'attempt_overdue'`))[0].n).toBe(0);
  });
  it("an attempt that ends in the days of the daily reads is asked again a day later, not an hour later", async () => {
    const { c, id } = await ended("pending");
    expect(await record(id, adviceExpired(), at(EXPIRY + 3 * DAY))).toBe("expired");
    expect([await due(id, at(EXPIRY + 3 * DAY + 23 * HOUR)), await due(id, at(EXPIRY + 4 * DAY))]).toEqual([false, true]);
    expect((await pay(c, mockAutolarisPort(), at(EXPIRY + 3 * DAY))).state).toBe("pending"); // the confirmed expiry lets the clinic pay online again
  });
  it("only the executor may ask, record and run the daily step; the app and the console may not, and read no attempt", async () => {
    const { id } = await ended("failed");
    for (const p of [app, vendor]) for (const sql of [`select * from vendor_billing_advice_due(now(), 1)`, `select vendor_billing_advice_record('${id}', 200, '{}', now(), 'billing.advice')`,
      `select vendor_billing_recover(now(), 'billing.recover')`, `select vendor_billing_advice_step(now(), now())`, `select 1 from vendor_payment_attempts`, `select 1 from vendor_billing_reviews`]) {
      await expect(p.query(sql), sql).rejects.toMatchObject({ code: "42501" });
    }
    await expect(exec.query(`select vendor_billing_advice_step(now(), now())`)).rejects.toMatchObject({ code: "42501" });
  });
});
