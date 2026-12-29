// Closing a billing review (drizzle/0660: vendor_billing_review_events, vendor_console_billing_review_set). Vendor finance closes it with a reason once nothing
// in the data still stands; it opens again by hand or when its matter comes back; no bill, payment, credit or attempt changes; every other vendor
// role, a clinic, no session, an old code and another network are refused. Mock port only; synthetic data only.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { APP_GROUP_ROLE, VENDOR_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { openAppPool } from "../../../src/db/rls/pool";
import { applyApprovedRequests, recover, runBillingDaily, tenantView } from "../../../src/modules/vendor/billing/billing";
import { billingDetail, billingList, decideBilling, decideTransfer, recordTransfer, requestBilling, setReview } from "../../../src/modules/vendor/billing/console";
import { assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { bootstrapVendor, createVendorStaff, type VendorCaller } from "../../../src/modules/vendor/staff/staff";
import { createHarness, type Harness, testPool } from "../../rls/harness";
import { issue } from "./issue";

// The console route itself, with the session and the pool of this file.
const io = vi.hoisted(() => ({ token: "", pool: null as unknown }));
vi.mock("../../../src/app/vendor/_lib/server", () => ({
  ipHeader: () => "x-real-ip",
  vendorOrigin: () => "http://vendor.test",
  vendorAuth: async () => ({ checkSession: async () => ({ gate: "ok", token: io.token }) }),
  vendorPool: async () => io.pool,
}));
const { POST } = await import("../../../src/app/vendor/api/console/[action]/route");

const IP = "203.0.113.10";
const WHY = "AutoLaris memastikan transaksi ini tidak ada";
type Who = { acc: string; tok: string };
let h: Harness;
let vendor: pg.Pool, app: pg.Pool, owner: pg.Pool, exec: pg.Pool;
let PO: Who, FIN: Who, FIN2: Who, AUD: Who, SUP: Who, ONB: Who;
let n = 0;
const c = (w: Who, ip = IP) => ({ token: w.tok, ip });
const caller = (accountId: string): VendorCaller => ({ accountId, ip: IP, mfaAt: new Date() });
const q = async (sql: string, args: unknown[] = []) => (await h.admin.query(sql, args)).rows;
const account = async () => (await q(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`rev${++n}@sintetis.test`]))[0].id as string;
async function session(acc: string, ago = "0 minutes", surface = "vendor") {
  const tok = `rev${++n}${"y".repeat(30)}`;
  await q(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', $3, now() - $4::interval)`, [acc, tok, surface, ago]);
  return tok;
}
const taxEvidence = async (ref: string | null) => {
  await q(`alter table vendor_profile disable trigger user`);
  await q(`update vendor_profile set is_pkp = false, pkp_effective_from = null, tax_evidence_ref = $1 where id = 1`, [ref]);
  await q(`alter table vendor_profile enable trigger user`);
};
async function clinic() {
  const t = (await q(`insert into tenants_registry (lifecycle_state) values ('live') returning id`))[0].id as string;
  await q(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Tinjauan Sintetis', 'emkm')`, [t]);
  await q(`alter table tenant_lifecycle_events disable trigger user`);
  await q(`insert into tenant_lifecycle_events (tenant_id, from_state, to_state, reason, actor_kind, actor, at) values ($1, 'onboarding', 'live', 'Fixture uji tinjauan', 'service', 'review.fixture', now())`, [t]);
  await q(`alter table tenant_lifecycle_events enable trigger user`);
  return t;
}
// A bill with one payment attempt in the given state; the review comes from the function every worker calls.
async function attempt(state = "expired", expires = "-2 days", trx: string | null = `TRX-${n}`, kind = "attempt_unknown") {
  const t = await clinic();
  await issue(owner);
  const inv = (await q(`select id from vendor_invoices where tenant_id = $1`, [t]))[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t, accountId: await account(), displayName: "Pemilik Sintetis" });
  await q(`alter table vendor_payment_attempts disable trigger vendor_payment_attempts_guard`); // the state asked for, without the way to it
  const id = (await q(`insert into vendor_payment_attempts (tenant_id, invoice_id, seq, reff_id, command_key, channel_code, amount_rupiah, state, provider_trx_id, created_by, created_as, expires_at)
    values ($1, $2, 1, $3, $4, 'VABNI', 1000, $5, $6, $7, 'owner', now() + $8::interval) returning id`, [t, inv, `SF${2_000_000_000 + ++n}A1`, `tinjauan-${n}`, state, trx, staffId, expires]))[0].id as string;
  await q(`alter table vendor_payment_attempts enable always trigger vendor_payment_attempts_guard`);
  await owner.query(`select vendor_billing_review($1, $2, $3, null)`, [t, kind, id]);
  return { t, id, inv, staffId, review: (await q(`select id from vendor_billing_reviews where tenant_id = $1`, [t]))[0].id as string };
}
const again = (t: string, id: string) => owner.query(`select vendor_billing_review($1, 'attempt_unknown', $2, null)`, [t, id]);
const events = (r: string) => q(`select step, action, reason, by_staff is not null as person from vendor_billing_review_events where review_id = $1 order by step`, [r]);
const log = (r: string) => q(`select action, outcome, reason_code, acting_role from vendor_actions where object_id = $1 and action like 'billing_review%' order by seq`, [r]);
const money = async (t: string) => (await q(`select
  (select jsonb_agg(to_jsonb(x) order by id) from vendor_invoices x where tenant_id = $1) inv, (select jsonb_agg(to_jsonb(x) order by id) from vendor_payment_attempts x where tenant_id = $1) att,
  (select count(*)::int from vendor_payments where tenant_id = $1) pay, (select count(*)::int from vendor_credit_notes where tenant_id = $1) cred,
  (select jsonb_agg(to_jsonb(x) order by id) from vendor_billing_reviews x where tenant_id = $1) rev`, [t]))[0];
const onList = async (t: string) => { const r = await billingList(vendor, c(FIN)); if (!r.ok) throw new Error("list"); return r.data.tenants.find((x) => x.id === t)!.reviews; };
const onPage = async (t: string, w = FIN) => { const r = await billingDetail(vendor, c(w), t); if (!r.ok) throw new Error("detail"); return r.data.reviews; };

beforeAll(async () => {
  h = await createHarness();
  await q(`update vendor_console_settings set ip_enforced = true where id = 1`);
  vendor = testPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 3 });
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 1 }, APP_GROUP_ROLE);
  owner = testPool({ connectionString: h.ownerUrl(), max: 3 });
  exec = testPool({ connectionString: h.urlAs(await h.createLoginRole("", ["clinic_executor"])), max: 1 });
  const op = await owner.connect();
  try {
    const po = await account();
    await bootstrapVendor(op, po, "Pemilik Platform", "203.0.113.0/24", "Kantor vendor");
    PO = { acc: po, tok: await session(po) };
    const mk = async (role: string, name: string) => { const acc = await account(); await createVendorStaff(op, caller(po), acc, name, [role] as never); return { acc, tok: await session(acc) }; };
    FIN = await mk("vendor_finance", "Rina Keuangan");
    FIN2 = await mk("vendor_finance", "Dewi Keuangan");
    AUD = await mk("vendor_auditor", "Auditor");
    SUP = await mk("support", "Dukungan");
    ONB = await mk("onboarding", "Penyiapan");
  } finally {
    op.release();
  }
  await q(`alter table vendor_billing_policy disable trigger vendor_billing_policy_guard`);
  await q(`update vendor_billing_policy set tax_treatment_ref = 'SURAT-KONSULTAN-PAJAK-UJI'`);
  await q(`alter table vendor_billing_policy enable always trigger vendor_billing_policy_guard`);
  await taxEvidence("SURAT-NON-PKP-UJI");
}, 300_000);
afterAll(async () => {
  for (const p of [vendor, app, owner, exec]) await p?.end();
  await h?.close();
});

describe("0660 a billing review is closed and opened again", () => {
  it("the route: a broken body is refused after the rights and written in the vendor log, as any other refusal (outside review, 28 December)", async () => {
    const { t, review } = await attempt();
    const send = async (w: Who, close: unknown) => {
      Object.assign(io, { token: w.tok, pool: vendor });
      const r = await POST(new Request("http://vendor.test/vendor/api/console/billing-review-set", { method: "POST", headers: { origin: "http://vendor.test", "content-type": "application/json", "x-real-ip": IP }, body: JSON.stringify({ id: review, close, seen: 0, reason: WHY }) }),
        { params: Promise.resolve({ action: "billing-review-set" }) });
      return [r.status, ((await r.json()) as { code?: string }).code];
    };
    expect(await send(SUP, "true")).toEqual([403, "ERR_FORBIDDEN"]);
    expect(await send(FIN, "true")).toEqual([400, "ERR_INVALID_INPUT"]);
    expect(await send(FIN, undefined)).toEqual([400, "ERR_INVALID_INPUT"]);
    // a refused role is logged at the clinic (vendor_guard), a refused body at the review
    expect(await q(`select outcome, reason_code from vendor_actions where object_id = $1 and account_id = $2 and action = 'billing_review_close'`, [t, SUP.acc])).toEqual([{ outcome: "denied", reason_code: "role_not_held" }]);
    expect((await log(review)).map((x) => [x.outcome, x.reason_code])).toEqual([["denied", "invalid_input"], ["denied", "invalid_input"]]);
    expect(await events(review)).toEqual([]);
    expect((await send(FIN, true))[0]).toBe(200);
  });
  it("Keuangan closes it with a reason: it leaves the count, keeps who and why, is in the vendor log, and no money row changes", async () => {
    const { t, review } = await attempt();
    expect(await onList(t)).toBe(1);
    const before = await money(t);
    expect(await setReview(vendor, c(FIN), review, true, 0, `  ${WHY}  `)).toMatchObject({ ok: true, data: { closed: true } });
    expect(await onList(t)).toBe(0);
    expect(await money(t)).toEqual(before);
    for (const w of [FIN, PO, AUD]) expect(await onPage(t, w)).toEqual([expect.objectContaining({ id: review, step: 1, events: [expect.objectContaining({ action: "close", reason: WHY, by: "Rina Keuangan" })] })]);
    expect(await log(review)).toEqual([{ action: "billing_review_close", outcome: "success", reason_code: null, acting_role: "vendor_finance" }]);
    // the matter returned as a person sees it: another member of Keuangan opens it again; the first closing stays readable
    expect(await setReview(vendor, c(FIN2), review, false, 1, "Klinik melaporkan dananya terpotong")).toMatchObject({ ok: true, data: { closed: false } });
    expect(await onList(t)).toBe(1);
    expect((await events(review)).map((e) => [e.step, e.action, e.person])).toEqual([[1, "close", true], [2, "reopen", true]]);
    expect(await setReview(vendor, c(FIN), review, true, 2, WHY)).toMatchObject({ ok: true });
    expect(await money(t)).toEqual(before);
  });

  it("a second press, a page from before a change, a short reason and an unknown review are refused and logged", async () => {
    const { t, id, review } = await attempt();
    for (const [close, seen, why, reason] of [[true, 0, "pendek", "invalid_input"], [true, null, WHY, "invalid_input"], [false, 0, WHY, "review_moved"], [true, 2, WHY, "review_moved"]] as const) {
      expect(await setReview(vendor, c(FIN), review, close, seen, why)).toMatchObject({ ok: false, reason });
    }
    expect(await events(review)).toEqual([]);
    const both = await Promise.all([setReview(vendor, c(FIN), review, true, 0, WHY), setReview(vendor, c(FIN2), review, true, 0, WHY)]);
    expect(both.map((r) => r.ok).sort()).toEqual([false, true]);
    expect(both.find((r) => !r.ok)).toMatchObject({ code: "ERR_VERSION_CONFLICT", reason: "review_moved" });
    await again(t, id); // it came back while the page of a colleague still shows the first state
    expect(await setReview(vendor, c(FIN2), review, true, 0, WHY)).toMatchObject({ ok: false, reason: "review_moved" });
    expect(await onList(t)).toBe(1);
    expect(await setReview(vendor, c(FIN), "0193a000-0000-7000-8000-000000000001", true, 0, WHY)).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect((await log(review)).filter((x) => x.outcome === "denied").map((x) => x.reason_code)).toEqual(["invalid_input", "invalid_input", "review_moved", "review_moved", "review_moved", "review_moved"]);
  });

  it("the matter comes back: another answer of AutoLaris opens a closed review by itself, once, and the log says so; the same answer day after day does not (0661)", async () => {
    const { t, id, review } = await attempt("expired", "-2 days", "TRX-KEMBALI", "advice_unconfirmed");
    const answer = (status = "TIDAK_DIKENAL") => exec.query(`select vendor_billing_advice_record($1, 200, jsonb_build_object('rc', '00', 'data', jsonb_build_object('status', $2::text)), now(), 'billing.advice')`, [id, status]);
    await answer();
    expect(await events(review)).toEqual([]); // open already: nothing to say
    expect(await setReview(vendor, c(FIN), review, true, 0, WHY)).toMatchObject({ ok: true });
    await answer(); // the answer the person judged
    await exec.query(`select vendor_billing_advice_record($1, null, '{}', now(), 'billing.advice')`, [id]);
    await answer();
    expect([(await events(review)).length, await onList(t)]).toEqual([1, 0]);
    await answer("KATA_BARU");
    await answer("KATA_BARU");
    expect(await events(review)).toEqual([{ step: 1, action: "close", reason: WHY, person: true }, { step: 2, action: "reopen", reason: null, person: false }]);
    expect(await onList(t)).toBe(1);
    expect((await log(review)).at(-1)).toMatchObject({ action: "billing_review_reopen", outcome: "success", reason_code: "matter_returned" });
    expect((await q(`select count(*)::int n from vendor_billing_reviews where tenant_id = $1`, [t]))[0].n).toBe(1);
  });

  describe("0661 another amount is another answer, also when it is no whole rupiah", () => {
    const CONFIRMED = "FIXTURE_NOMINAL", OPEN = "PENDING_Q13_PLACEHOLDER";
    // The answer as AutoLaris could write it: text, a JSON number, nothing.
    const say = (id: string, status: string, amount: unknown) => exec.query(`select vendor_billing_advice_record($1, 200, $2::jsonb, now(), 'billing.advice')`, [id, JSON.stringify({ rc: "00", data: { status, amount } })]);
    const step = async (review: string) => (await events(review)).length;
    const amounts = async (t: string, w = FIN) => { const r = await billingDetail(vendor, c(w), t); if (!r.ok) throw new Error("detail"); return r.data.invoices[0].attempts[0].observations.map((o) => o.amount); };

    it.each([["amount_mismatch", CONFIRMED], ["advice_unconfirmed", OPEN]])("%s: each new text opens the closed review again, the same text does not", async (kind, status) => {
      await q(`insert into autolaris_settlement_rules (meaning, status, confirmed, flag, evidence_ref) values ('settled', $1, true, 'pending_q13', 'FIXTURE-Q13') on conflict (meaning, status) do nothing`, [CONFIRMED]);
      const { t, id, review } = await attempt("expired", "-2 days", `TRXNOM${++n}`, kind);
      await say(id, status, undefined);
      let steps = 0;
      for (const amount of ["500000.00", "600000.00", "-500000", "99999999999", "99999999998", 700_000.5, "", "1".repeat(64)]) {
        expect(await setReview(vendor, c(FIN), review, true, steps, WHY), String(amount)).toMatchObject({ ok: true });
        await say(id, status, undefined); // known: no amount at all
        expect(await step(review), String(amount)).toBe(steps + 1);
        await say(id, status, amount);
        steps += 2;
        expect(await step(review), String(amount)).toBe(steps);
        await say(id, status, amount);
        expect(await step(review), String(amount)).toBe(steps);
      }
      expect(await q(`select count(*)::int n from vendor_payments where tenant_id = $1`, [t])).toEqual([{ n: 0 }]);
      // Keuangan and the auditor read what AutoLaris wrote, and nothing that is no amount
      await say(id, status, "bukan angka");
      const shown = async (w: Who) => { const r = await billingDetail(vendor, c(w), t); if (!r.ok) throw new Error("detail"); return r.data.invoices[0].attempts[0].observations.map((o) => o.amount); };
      for (const w of [FIN, AUD]) {
        expect(await shown(w)).toEqual(expect.arrayContaining(["500000.00", "600000.00", "-500000", "700000.5", null]));
        expect(await shown(w)).not.toContain("bukan angka");
      }
      expect((await q(`select raw ->> 'amount_text' a from vendor_advice_observations where attempt_id = $1 order by at desc limit 1`, [id]))[0].a).toBe("bukan angka");
    });

    it("in doubt it is new: an answer kept before 0661 without its text, and a text too long to keep whole", async () => {
      const { t, id, review } = await attempt("expired", "-2 days", `TRXLAMA${++n}`, "amount_mismatch");
      await q(`insert into vendor_advice_observations (tenant_id, attempt_id, source, http_status, rc, status, amount_rupiah, interpreted, raw)
        values ($1, $2, 'advice', 200, '00', $3, null, 'amount_mismatch', jsonb_build_object('rc', '00', 'ket', null, 'status', $3::text, 'amount', null))`, [t, id, CONFIRMED]);
      expect(await setReview(vendor, c(FIN), review, true, 0, WHY)).toMatchObject({ ok: true });
      await say(id, CONFIRMED, undefined); // the old line does not say whether the amount was missing or only unreadable
      expect(await step(review)).toBe(2);
      for (const [k, end] of [[2, "1"], [4, "2"]] as const) {
        expect(await setReview(vendor, c(FIN), review, true, k, WHY)).toMatchObject({ ok: true });
        await say(id, CONFIRMED, "9".repeat(64) + end);
        expect(await step(review)).toBe(k + 2);
      }
      // the exact text that a cut would have left is another answer, once; and nobody reads cut digits as an amount
      expect(await q(`select distinct raw ->> 'cut' cut, raw ->> 'amount_text' a from vendor_advice_observations where attempt_id = $1 and raw ->> 'cut' is not null`, [id])).toEqual([{ cut: "amount", a: null }]);
      expect(await amounts(t)).not.toContain("9".repeat(64));
      for (const steps of [8, 9]) { // new, then known
        expect(await setReview(vendor, c(FIN), review, true, steps === 8 ? 6 : 8, WHY)).toMatchObject({ ok: true });
        await say(id, CONFIRMED, "9".repeat(64));
        expect(await step(review)).toBe(steps);
      }
      expect(await amounts(t)).toContain("9".repeat(64));
      // two words that are the same only in the part that is kept
      const other = await attempt("expired", "-2 days", `TRXKATA${++n}`, "advice_unconfirmed");
      await say(other.id, `${"KATA".repeat(10)}_SATU`, "1000");
      expect(await setReview(vendor, c(FIN), other.review, true, 0, WHY)).toMatchObject({ ok: true });
      await say(other.id, `${"KATA".repeat(10)}_DUA`, "1000");
      expect(await step(other.review)).toBe(2);
      expect(await q(`select distinct raw ->> 'cut' cut from vendor_advice_observations where attempt_id = $1`, [other.id])).toEqual([{ cut: "status" }]);
      expect(await amounts(other.t)).toEqual([null, null]); // of an answer that is not whole, no amount is shown
      for (const steps of [4, 5]) {
        expect(await setReview(vendor, c(FIN), other.review, true, steps === 4 ? 2 : 4, WHY)).toMatchObject({ ok: true });
        await say(other.id, "KATA".repeat(10), "1000");
        expect(await step(other.review)).toBe(steps);
      }
    });

    it("a cut word without an amount does not make the same beginning known either", async () => {
      const { id, review } = await attempt("expired", "-2 days", `TRXPOTONG${++n}`, "advice_unconfirmed");
      await say(id, `${"KATA".repeat(10)}_SATU`, undefined);
      expect(await setReview(vendor, c(FIN), review, true, 0, WHY)).toMatchObject({ ok: true });
      await say(id, "KATA".repeat(10), undefined);
      expect(await step(review)).toBe(2);
    });

    it("a cut status matches no settlement rule: a longer word that begins with a confirmed one books nothing and raises the review", async () => {
      const rule = `LUNAS_${"X".repeat(34)}`; // exactly 40, the longest a rule can be
      await q(`insert into autolaris_settlement_rules (meaning, status, confirmed, flag, evidence_ref) values ('settled', $1, true, 'pending_q13', 'FIXTURE-Q13') on conflict (meaning, status) do nothing`, [rule]);
      const { t, id } = await attempt("expired", "-2 days", `TRXATURAN${++n}`);
      const last = async () => (await q(`select interpreted i, rule_id is not null as ruled, raw ->> 'cut' cut from vendor_advice_observations where attempt_id = $1 order by at desc limit 1`, [id]))[0];
      const kinds = async () => (await q(`select kind from vendor_billing_reviews where tenant_id = $1 order by kind`, [t])).map((x) => x.kind);
      const paid = async () => (await q(`select x.state, (select count(*)::int from vendor_payments p where p.tenant_id = x.tenant_id) pay from vendor_payment_attempts x where x.id = $1`, [id]))[0];
      await say(id, `${rule}_BATAL`, "1000");
      expect(await last()).toEqual({ i: "unrecognized", ruled: false, cut: "status" });
      expect(await paid()).toEqual({ state: "expired", pay: 0 });
      expect(await kinds()).toEqual(["advice_unconfirmed", "attempt_unknown"]);
      await say(id, rule, "9".repeat(65)); // only the status counts: a cut amount stays a mismatch
      expect(await last()).toEqual({ i: "amount_mismatch", ruled: true, cut: "amount" });
      expect(await paid()).toEqual({ state: "expired", pay: 0 });
      await say(id, rule, "1000"); // the rule itself, whole, books
      expect(await paid()).toEqual({ state: "paid", pay: 1 });
    });

    it("the amount text is read by the vendor's billing readers alone: no other vendor role, no page or function of a clinic, no login", async () => {
      const { t, id } = await attempt("expired", "-2 days", `TRXBACA${++n}`, "amount_mismatch");
      await say(id, OPEN, "765432.10");
      for (const w of [FIN, PO, AUD]) expect(await amounts(t, w)).toEqual(["765432.10"]);
      for (const w of [SUP, ONB]) expect(await billingDetail(vendor, c(w), t)).toMatchObject({ ok: false, code: "ERR_FORBIDDEN" });
      // the clinic's own Owner, on its own page
      const acc = await account();
      const { staffId } = await createMembership(owner, { tenantId: t, accountId: acc, displayName: "Pemilik Membaca" });
      await assignRole(h.admin, { tenantId: t, staffId, role: "owner" });
      const view = await withTenantContext(app, await resolveContext(app, acc, { tenantId: t, actingRole: "owner" }), (db) => tenantView(db));
      expect(view.invoices[0].attempts.map((x) => x.id)).toEqual([id]);
      expect(JSON.stringify(view)).not.toMatch(/765432|amount_text|observations/);
      await expect(app.query(`select vendor_console_billing('a', 'b', $1)`, [t])).rejects.toMatchObject({ code: "42501" });
      for (const p of [app, vendor, exec]) await expect(p.query(`select raw from vendor_advice_observations`)).rejects.toMatchObject({ code: "42501" });
      // every function that reads the kept answers, and who may call it (vendor_billing_bayar_finish, which the app may call, only adds one)
      expect(await q(`select p.proname f, coalesce((select array_agg(distinct x.grantee::regrole::text order by x.grantee::regrole::text) filter (where x.grantee <> p.proowner)
          from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x), '{}')::text[] who
        from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosrc ~* '(from|join)\\s+(public\\.)?vendor_advice_observations' order by 1`)).toEqual([
        { f: "vendor_billing_advice_record", who: ["clinic_executor"] }, { f: "vendor_console_billing", who: ["clinic_vendor"] }]);
    });
  });

  it("not while AutoLaris is still asked about the payment; an attempt that ended and nobody asks about any more is for a person to judge", async () => {
    for (const [state, expires, trx, stands] of [["pending", "1 hour", "TRX1", "review_checking"], ["expired", "-23 hours", "TRX2", "review_checking"], ["creating", "1 hour", null, "review_checking"],
      ["failed", "1 hour", "TRX4", "review_checking"], ["failed", "1 hour", null, null], ["expired", "-25 hours", "TRX3", null], ["failed", "-25 hours", "TRX6", null], ["paid", "1 hour", "TRX5", null]] as const) {
      const { t, review } = await attempt(state, expires, trx, "advice_unconfirmed");
      expect((await onPage(t))[0].stands, `${state} ${expires}`).toBe(stands);
      expect(await setReview(vendor, c(FIN), review, true, 0, WHY), `${state} ${expires}`).toMatchObject(stands ? { ok: false, code: "ERR_VERSION_CONFLICT", reason: stands } : { ok: true });
      expect(await onList(t)).toBe(stands ? 1 : 0);
    }
  });

  describe("not while the attempt still holds its bill, whatever its age, with or without a provider id", () => {
    const refused = { ok: false, code: "ERR_VERSION_CONFLICT", reason: "review_holds_bill" };
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
    const close = (review: string) => setReview(vendor, c(FIN), review, true, 0, WHY);
    const owed = async (inv: string) => Number((await q(`select vendor_invoice_outstanding($1) n`, [inv]))[0].n);
    async function transfer(inv: string, amount: number) {
      const key = `transfer-tinjauan-${++n}`;
      const r = await recordTransfer(vendor, c(FIN), { invoiceId: inv, key, receivedOn: today, amount, sender: "PT Klinik", reference: `REF${key}` });
      if (!r.ok) throw new Error(JSON.stringify(r));
      return () => decideTransfer(vendor, c(PO), r.data.id, true, "Ada di mutasi bank");
    }

    it("refused and logged in every state that keeps the clinic from a new online payment", async () => {
      for (const [state, expires, trx] of [["unknown", "1 hour", null], ["unknown", "-2 years", null], ["unknown", "-2 days", "TRXA"], ["pending", "-25 hours", "TRXB"], ["pending", "-2 years", "TRXC"]] as const) {
        const { t, review } = await attempt(state, expires, trx);
        expect((await onPage(t))[0].stands, `${state} ${expires}`).toBe("review_holds_bill");
        expect(await close(review), `${state} ${expires}`).toMatchObject(refused);
        expect(await log(review)).toEqual([{ action: "billing_review_close", outcome: "denied", reason_code: "review_holds_bill", acting_role: "vendor_finance" }]);
        expect([await events(review), await onList(t)]).toEqual([[], 1]);
      }
    });

    it("a bank transfer: not when recorded, not when it covers a part, only when the bill is settled; the attempt itself does not change", async () => {
      const { t, id, inv, review } = await attempt("unknown", "-2 days", null);
      const total = await owed(inv);
      expect(await (await transfer(inv, total - 1))()).toMatchObject({ ok: true });
      expect(await close(review)).toMatchObject(refused);
      const confirm = await transfer(inv, 1);
      expect(await close(review)).toMatchObject(refused);
      expect(await confirm()).toMatchObject({ ok: true });
      expect((await onPage(t))[0].stands).toBeNull();
      expect(await close(review)).toMatchObject({ ok: true });
      expect((await q(`select state from vendor_payment_attempts where id = $1`, [id]))[0].state).toBe("unknown");
    });

    it("a waiver: not when asked or approved, only when it is applied", async () => {
      const { t, inv, review } = await attempt("unknown", "-2 days", null);
      const r = await requestBilling(vendor, c(FIN), t, { kind: "invoice_waiver", invoiceId: inv, amountRupiah: await owed(inv) }, "Pembebasan karena gangguan pembayaran");
      if (!r.ok) throw new Error(JSON.stringify(r));
      expect(await decideBilling(vendor, c(PO), r.data.id, true, "Disetujui")).toMatchObject({ ok: true });
      expect(await close(review)).toMatchObject(refused);
      expect((await applyApprovedRequests(exec)).applied).toBe(1);
      expect(await close(review)).toMatchObject({ ok: true });
    });

    it("a bill paid but for the part that waits for its PPh 23 slip still holds: without the slip that part is asked again", async () => {
      const { t, inv, staffId, review } = await attempt("unknown", "-2 days", null);
      await q(`set session_replication_role = replica`); // no decision row behind it
      await q(`insert into vendor_withholdings (tenant_id, invoice_id, command_key, decision_id, rate_bp, basis_rupiah, amount_rupiah, source_text, chosen_by, chosen_as) values ($1, $2, 'potongan-uji-1', gen_random_uuid(), 200, 1000, 20, 'Uji', $3, 'owner')`, [t, inv, staffId]);
      await q(`set session_replication_role = origin`);
      expect(await (await transfer(inv, (await owed(inv)) - 20))()).toMatchObject({ ok: true });
      expect((await q(`select vendor_invoice_payable($1, $2::date) n`, [inv, today]))[0].n).toBe(0);
      expect(await close(review)).toMatchObject(refused);
    });
  });

  describe("0661 still open a day after the expiry: the daily job raises one review", () => {
    const overdue = async (t: string) => (await onPage(t)).filter((x) => x.kind === "attempt_overdue").map((x) => [x.step, x.stands]);
    const HOLDS = [[0, "review_holds_bill"]];

    it("pending or unknown, with or without a provider id, once however often it runs and by two at once; not before, and not for one that ended", async () => {
      const rows = [];
      for (const [state, expires, trx, want] of [["pending", "-25 hours", "TRXH1", HOLDS], ["unknown", "-25 hours", null, HOLDS], ["pending", "-40 days", "TRXH2", HOLDS], ["pending", "-23 hours", "TRXH3", []],
        ["unknown", "-23 hours", null, []], ["expired", "-25 hours", "TRXH4", []], ["failed", "-25 hours", "TRXH5", []], ["paid", "-25 hours", "TRXH6", []]] as const) {
        rows.push({ t: (await attempt(state, expires, trx, "advice_unconfirmed")).t, want, what: `${state} ${expires}` });
      }
      await Promise.all([recover(owner), recover(owner)]);
      await runBillingDaily(exec);
      await recover(exec, new Date(Date.now() + 60_000));
      for (const { t, want, what } of rows) {
        expect(await overdue(t), what).toEqual(want);
        expect((await q(`select count(*)::int n from vendor_billing_reviews where tenant_id = $1 and kind = 'attempt_overdue'`, [t]))[0].n, what).toBe(want.length);
      }
    });

    it("the way on is a transfer: then Keuangan closes it, no daily run opens it again, and money that comes after all is a credit", async () => {
      const { t, id, inv } = await attempt("pending", "-3 days", "TRXJALAN");
      await recover(exec);
      const v = (await onPage(t)).find((x) => x.kind === "attempt_overdue")!;
      expect(await setReview(vendor, c(FIN), v.id, true, 0, WHY)).toMatchObject({ ok: false, reason: "review_holds_bill" });
      const total = Number((await q(`select vendor_invoice_outstanding($1) n`, [inv]))[0].n);
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
      const r = await recordTransfer(vendor, c(FIN), { invoiceId: inv, key: `transfer-lewat-${++n}`, receivedOn: today, amount: total, sender: "PT Klinik", reference: `REFLEWAT${n}` });
      if (!r.ok) throw new Error(JSON.stringify(r));
      expect(await decideTransfer(vendor, c(PO), r.data.id, true, "Ada di mutasi bank")).toMatchObject({ ok: true });
      expect(await setReview(vendor, c(FIN), v.id, true, 0, WHY)).toMatchObject({ ok: true }); // though it is still asked once a day
      expect((await exec.query(`select 1 from vendor_billing_advice_due(now(), 500) where attempt_id = $1`, [id])).rowCount).toBe(1);
      for (const day of [1, 2]) await recover(exec, new Date(Date.now() + day * 86_400_000));
      expect(await overdue(t)).toEqual([[1, null]]);
      await q(`insert into autolaris_settlement_rules (meaning, status, confirmed, flag, evidence_ref) values ('settled', 'FIXTURE_LEWAT', true, 'pending_q13', 'FIXTURE-Q13') on conflict (meaning, status) do nothing`);
      expect((await exec.query(`select vendor_billing_advice_record($1, 200, '{"rc":"00","data":{"status":"FIXTURE_LEWAT","amount":"1000"}}', now(), 'billing.advice') r`, [id])).rows[0].r).toBe("settled");
      expect((await q(`select amount_rupiah::int a from vendor_credit_notes where tenant_id = $1 and kind = 'overpayment'`, [t]))).toEqual([{ a: 1000 }]);
    });
  });

  it("a month held for the tax decision: only after the decision, and open again when the month is held again", async () => {
    await taxEvidence(null);
    try {
      const t = await clinic();
      await issue(owner);
      const [v] = await onPage(t);
      expect(v).toMatchObject({ kind: "tax_status_unknown", stands: "review_held" });
      expect(await setReview(vendor, c(FIN), v.id, true, 0, "Status PKP sudah disetujui")).toMatchObject({ ok: false, reason: "review_held" });
      await taxEvidence("SURAT-NON-PKP-UJI");
      expect(await setReview(vendor, c(FIN), v.id, true, 0, "Status PKP sudah disetujui")).toMatchObject({ ok: true });
      await taxEvidence(null);
      await issue(owner);
      expect((await onPage(t)).map((x) => [x.step, x.stands])).toEqual([[2, "review_held"]]);
    } finally {
      await taxEvidence("SURAT-NON-PKP-UJI");
    }
  });
});

describe("0660 who may not", () => {
  it("other vendor roles, a clinic session, no session, an old code and another network change nothing, closing and opening", async () => {
    const [a, b] = [await attempt(), await attempt()];
    await setReview(vendor, c(FIN), b.review, true, 0, WHY);
    const kept = [await events(a.review), await events(b.review)];
    const cases: [string, { token: string; ip: string }, string][] = [
      ...([["po", PO], ["auditor", AUD], ["support", SUP], ["onboarding", ONB]] as const).map(([k, w]) => [k, c(w), "role_not_held"] as [string, { token: string; ip: string }, string]),
      ["old code", { token: await session(FIN.acc, "11 minutes"), ip: IP }, "totp_not_verified"], ["network", c(FIN, "198.51.100.9"), "ip_not_allowed"],
      ["clinic session", { token: await session(await account(), "0 minutes", "app"), ip: IP }, "no_session"], ["no session", { token: "tidak-ada", ip: IP }, "no_session"],
    ];
    for (const [who, call, reason] of cases) {
      expect(await setReview(vendor, call, a.review, true, 0, WHY), who).toMatchObject({ ok: false, code: "ERR_FORBIDDEN", reason });
      expect(await setReview(vendor, call, b.review, false, 1, WHY), who).toMatchObject({ ok: false, code: "ERR_FORBIDDEN", reason });
    }
    expect([await events(a.review), await events(b.review)]).toEqual(kept);
  });

  it("the clinic app may not call it, no login reads or writes the history, and nobody changes or deletes a line", async () => {
    const { review } = await attempt();
    await setReview(vendor, c(FIN), review, true, 0, WHY);
    await expect(app.query(`select vendor_console_billing_review_set('a', 'b', $1, true, 0, 'x')`, [review])).rejects.toMatchObject({ code: "42501" });
    for (const p of [vendor, app]) {
      await expect(p.query(`select 1 from vendor_billing_review_events`)).rejects.toMatchObject({ code: "42501" });
      for (const f of ["vendor_billing_review_step", "vendor_billing_review_stands"]) await expect(p.query(`select ${f}($1)`, [review])).rejects.toMatchObject({ code: "42501" });
    }
    for (const sql of [`update vendor_billing_review_events set reason = 'Alasan lain yang diganti'`, `delete from vendor_billing_review_events`, `truncate vendor_billing_review_events`,
      `delete from vendor_billing_reviews`]) await expect(h.admin.query(sql), sql).rejects.toMatchObject({ code: "42501" });
    await expect(h.admin.query(`insert into vendor_billing_review_events (tenant_id, review_id, step, action, reason, by_staff) select tenant_id, review_id, 2, 'close', reason, by_staff from vendor_billing_review_events where review_id = $1`, [review])).rejects.toMatchObject({ code: "23514" });
  });
});
