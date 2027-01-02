// What a finished demo seed must hold, seen from the moment of seeding: seed.test.ts asks it of today's seed, round.test.ts of a seed on another weekday or hour.
import type pg from "pg";
import { expect } from "vitest";
import { withTenantContext } from "../../src/db/rls/context";
import { handoverExceptions, report } from "../../src/modules/accounting/ledger/ledger";
import { readRecon } from "../../src/modules/accounting/recon/report";
import { rollforward, type Ledger } from "../../src/modules/accounting/subledgers/subledgers";
import { resolveContext } from "../../src/modules/org/identity";
import { CLOCK_OFFSET } from "../rls/moved-clock";
import type { SeedSummary } from "../../scripts/demo/seed";

/** `started` and `now`: the time the seed had when it began and when it ended. The patients of "today" came on the day it began, also when it passed midnight. */
export type Seeded = { admin: pg.Client; appPool: pg.Pool; summary: SeedSummary; started: Date; now: Date };
const jakartaDay = (at: Date) => new Date(at.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);

const PAIRS: { sub: Ledger; accounts: string[]; side: "debit" | "credit" }[] = [
  { sub: "cash_bank", accounts: ["cash_shift", "petty_cash", "cash_transit", "bank"], side: "debit" },
  { sub: "gateway_clearing", accounts: ["gateway_clearing"], side: "debit" },
  { sub: "receivables", accounts: ["patient_receivable"], side: "debit" },
  { sub: "paid_not_delivered", accounts: ["liability_paid_not_delivered"], side: "credit" },
  { sub: "package_liability", accounts: ["liability_packages"], side: "credit" },
  { sub: "patient_balance", accounts: ["liability_patient_balance"], side: "credit" },
  { sub: "booking_dp", accounts: ["liability_booking_dp"], side: "credit" },
  { sub: "commission_payable", accounts: ["commission_payable"], side: "credit" },
];

function safeInt(s: string): number {
  const n = Number(s);
  if (!Number.isSafeInteger(n) || String(n) !== String(BigInt(s))) {
    throw new Error(`amount outside safe integer range: ${s}`);
  }
  return n;
}

/** Eight weeks of clinic life, a day in progress, the coming two weeks; and the clock of the database is its own again. */
export async function checkLife({ admin, summary, started, now }: Seeded): Promise<void> {
  const t = summary.tenantId;
  const n = async (sql: string) => Number((await admin.query<{ n: string }>(`select count(*) as n from public.${sql}`, [t])).rows[0].n);
  const states = async (table: string, column = "state") =>
    (await admin.query<{ s: string }>(`select distinct ${column} as s from public.${table} where tenant_id = $1 order by 1`, [t])).rows.map((r) => r.s);
  const local = (column: string) => `(${column} at time zone 'Asia/Jakarta')::date`;
  const today = `'${jakartaDay(now)}'::date`;

  // The clock: PostgreSQL's own functions are back, nothing of the seed's is left, nobody reads anything else (scripts/demo/clock.ts).
  const own = await admin.query<{ oid: number; proname: string }>(`select oid::int, proname from pg_catalog.pg_proc where proname in ('clock_timestamp', 'now', 'transaction_timestamp') or proname like 'demo\\_seed\\_%' order by 1`);
  if (CLOCK_OFFSET) expect(own.rows.map((r) => r.proname).sort()).toEqual(["clock_timestamp", "now", "transaction_timestamp"]); // not PostgreSQL's own ones there
  else expect(own.rows).toEqual([{ oid: 1299, proname: "now" }, { oid: 2647, proname: "transaction_timestamp" }, { oid: 2649, proname: "clock_timestamp" }]);
  expect((await admin.query(`select 1 from pg_namespace where nspname = 'demo_clock'`)).rowCount).toBe(0);
  expect(Math.abs(Date.now() - (await admin.query<{ d: Date }>(`select clock_timestamp() as d`)).rows[0].d.getTime())).toBeLessThan(60_000);

  // Eight weeks, every week with work, nothing in the future, no visit left open overnight.
  const span = (await admin.query<{ weeks: number; days: number }>(
    `select count(distinct floor((${today} - ${local("checked_in_at")}) / 7.0))::int as weeks, max(${today} - ${local("checked_in_at")})::int as days from public.visits where tenant_id = $1`, [t])).rows[0];
  expect(span.weeks).toBeGreaterThanOrEqual(8);
  expect(span.days).toBeGreaterThanOrEqual(50);
  expect(await n(`visits where tenant_id = $1 and checked_in_at > '${now.toISOString()}'::timestamptz`)).toBe(0);
  expect(await n(`visits where tenant_id = $1 and closed_at is null and ${local("checked_in_at")} < '${jakartaDay(started)}'::date`)).toBe(0);

  // Today: patients at different steps in both branches; the next two weeks have appointments.
  expect(await n(`visits where tenant_id = $1 and closed_at is null`)).toBeGreaterThanOrEqual(15);
  expect(await n(`examinations where tenant_id = $1 and state = 'draft'`)).toBeGreaterThanOrEqual(2);
  expect(await n(`treatment_executions where tenant_id = $1 and state = 'started'`)).toBe(3); // two of today.ts, the running drip of every-state.ts
  // ENG-03, ENG-05: the laser on the table at Kemang told the doctor about the sun, has no settings yet, and had this laser on this machine before.
  expect(await n(`treatment_executions e join examinations x on x.tenant_id = e.tenant_id and x.visit_id = e.visit_id join visits v on v.id = e.visit_id where e.tenant_id = $1 and e.state = 'started' and x.safety_answers #>> '{sunburn,a}' = 'yes'
    and not exists (select 1 from treatment_device_lines l where l.execution_id = e.id)
    and exists (select 1 from treatment_device_lines l join treatment_executions o on o.id = l.execution_id join visits ov on ov.id = o.visit_id where ov.patient_id = v.patient_id and l.fields ? 'energi')`)).toBe(1);
  expect(await n(`appointments where tenant_id = $1 and ${local("starts_at")} > ${today}`)).toBeGreaterThanOrEqual(30);
  expect(await states("appointments")).toEqual(expect.arrayContaining(["arrived", "booked", "cancelled", "confirmed", "no_show", "rescheduled"]));
  expect(await n(`appointments where tenant_id = $1 and channel = 'online'`)).toBeGreaterThanOrEqual(1);
  expect(await n(`patients where tenant_id = $1 and identity_type = 'online_pending'`)).toBeGreaterThanOrEqual(2);
  expect(await n(`guardians where tenant_id = $1`)).toBeGreaterThanOrEqual(1);
  expect(await n(`waitlist_entries where tenant_id = $1 and state = 'waiting'`)).toBe(7); // three of today.ts, four of more-front.ts
  expect(await n(`intake_verifications where tenant_id = $1 and decision = 'corrected'`)).toBe(2); // one of life.ts, one of more-front.ts

  // The desk: orders, stock, debts, money back, decisions that wait.
  expect(await states("purchase_orders")).toEqual(expect.arrayContaining(["cancelled", "draft", "partially_received", "received", "sent"]));
  expect(await n(`stock_counts where tenant_id = $1 and state = 'pending_approval'`)).toBe(1);
  expect(await n(`opened_vials where tenant_id = $1 and state = 'open'`)).toBe(1);
  expect(await n(`batch_holdings where tenant_id = $1 and quantity < 0`)).toBe(0);
  expect(await n(`receivables where tenant_id = $1 and state = 'open'`)).toBe(2);
  expect(await n(`refunds where tenant_id = $1 and state = 'requested'`)).toBe(1);
  // Prescriptions of eight weeks; one is prepared and one waits, both of today.
  expect((await admin.query(`select state, count(*)::int as n from public.dispensings where tenant_id = $1 and prescription_item_id is not null group by 1 order by 1`, [t])).rows).toEqual([
    { state: "handed", n: expect.any(Number) },
    { state: "prepared", n: 1 },
    { state: "queued", n: 1 },
  ]);
  expect(await n(`dispensings where tenant_id = $1 and prescription_item_id is not null and state = 'handed'`)).toBeGreaterThanOrEqual(10);

  // The rules that count from a moment on count from before the first day (scripts/demo/clock.ts).
  const starts = (await admin.query<{ since: Date; first: Date }>(
    `select public.product_gate_from() as since, (select min(checked_in_at) from public.visits where tenant_id = $1) as first`, [t])).rows[0];
  expect(starts.since.getTime()).toBeLessThan(starts.first.getTime());

  // The lists a clinic of eight weeks has filled: materials, money at the bank, deposits, registers and papers.
  for (const [table, least] of [["material_consumptions", 100], ["gateway_settlements", 10], ["cash_shift_handovers", 100], ["petty_cash_counts", 4], ["stock_disposals", 1], ["stock_samples", 3],
    ["supplier_returns", 1], ["supplier_credit_notes", 1], ["treatment_delegations", 6], ["medical_letters", 2], ["record_copy_requests", 1], ["data_subject_requests", 1], ["processors", 1],
    ["online_checks", 3], ["online_check_answers", 1], ["online_check_calls", 1], ["patient_referrals", 1]] as const)
    expect(await n(`${table} where tenant_id = $1`), table).toBeGreaterThanOrEqual(least);
  expect(await n(`booking_deposits where tenant_id = $1 and state = 'forfeited'`)).toBe(0); // the DP terms have no forfeit (0332): the no-show keeps it as balance
  expect(await n(`booking_deposits where tenant_id = $1 and state = 'moved_to_balance' and decision_code = 'no_show_kept'`)).toBe(1);
  expect(await n(`booking_deposits where tenant_id = $1 and state = 'held'`)).toBe(3); // two of this clinic, one that came over from the old system (moved.ts)
  expect(await n(`clinical_requests where tenant_id = $1 and state = 'pending'`)).toBe(1);
  expect(await n(`cash_shifts where tenant_id = $1 and state = 'open' and opening_float = 500000`)).toBe(2);
  expect(await n(`cash_shifts where tenant_id = $1 and auto_opened`)).toBe(0);
  // A patient has one open care plan at most: the doctor closes the last one at the next examination.
  expect((await admin.query(`select patient_id from public.care_plans where tenant_id = $1 and state = 'active' group by 1 having count(*) > 1`, [t])).rows).toEqual([]);
  expect(await n(`package_extensions where tenant_id = $1`)).toBe(1);
  // The last whole month waits for the owner; a month before it was paid, when the clinic of eight weeks has worked in one (desk.ts, seven days at least).
  const monthEnds = Array.from({ length: 50 }, (_, k) => jakartaDay(new Date(now.getTime() - k * 86_400_000))).filter((d) => d.endsWith("-01")).length;
  expect(new Set(await states("payout_batches"))).toEqual(new Set(["draft", "pending_approval", ...(monthEnds > 1 ? ["paid"] : [])]));
  expect((await admin.query(`select distinct type from public.approvals where tenant_id = $1 and state = 'pending'`, [t])).rowCount).toBeGreaterThanOrEqual(6);
  expect(await states("leads", "stage")).toEqual(["arrived", "booked", "contacted", "converted", "lost", "new"]);
  expect(await n(`conversations where tenant_id = $1 and last_inbound_at is not null`)).toBe(23); // five of desk.ts, eight of fill.ts, ten of more-front.ts
  // Every other one was opened by an automatic message that waits (every-office.ts): nothing leaves a demo.
  expect(await n(`conversations c where tenant_id = $1 and last_inbound_at is null and not exists (select 1 from outbound_messages o where o.tenant_id = c.tenant_id and o.conversation_id = c.id and o.state = 'queued')`)).toBe(0);

  // The owner signed the platform's own text for the public page (fill.ts), so it is open; campaign sending (its own switch, 0333) was never turned on.
  expect(await n(`evidence_items where tenant_id = $1 and obligation_key = 'campaign_rules' and state = 'approved'`)).toBe(0);
  expect((await admin.query(`select state from public.evidence_items where tenant_id = $1 and obligation_key = 'public_site_counsel'`, [t])).rows).toEqual([{ state: "approved" }]);
  expect(await n(`campaigns where tenant_id = $1 and send_state <> 'draft'`)).toBe(0);
  // The goods side (goods.ts): each list has something to show.
  for (const [table, least] of [["supplier_accounts", 2], ["room_levels", 2], ["room_refills", 1], ["goods_requests", 1], ["stock_waits", 1], ["stock_testers", 1], ["device_heads", 1], ["stock_makings", 1]] as const)
    expect(await n(`${table} where tenant_id = $1`), table).toBeGreaterThanOrEqual(least);
  expect(await n(`supplier_payments where tenant_id = $1 and po_id is not null`)).toBe(1);
}

/** The clinical side of the fill, on the patient with the photos. */
export async function checkClinical({ admin, summary: { tenantId } }: Seeded): Promise<void> {
  const novi = (await admin.query<{ id: string }>(`select id from public.patients where tenant_id = $1 and full_name = 'Novi Andriani'`, [tenantId])).rows[0]?.id;
  // The clinical side (scripts/demo/clinical.ts): a new clinic has one of each, nothing was left out for want of a visit or a photo.
  expect((await admin.query(`select (select count(*)::int from point_patterns where tenant_id = $1) as patterns, (select count(*)::int from rx_presets where tenant_id = $1) as presets,
    (select count(*)::int from patient_doctors where tenant_id = $1 and patient_id = $2) as doctor, (select count(*)::int from patient_routines where tenant_id = $1 and patient_id = $2) as routine,
    (select count(*)::int from plan_details where tenant_id = $1) as goal, (select count(*)::int from test_spots where tenant_id = $1) as spot, (select count(*)::int from result_pictures where tenant_id = $1 and patient_id = $2) as picture`, [tenantId, novi])).rows)
    .toEqual([{ patterns: 2, presets: 1, doctor: 1, routine: 1, goal: 3, spot: 2, picture: 1 }]); // the goals of Novi, Nirmala and Raka, the test spots of Novi and Raka (more-front.ts)
}

/** The accounting reconciliation (M8): sub-ledgers and general ledger agree per clinic and per branch, net and gross. */
export async function checkBooks({ admin, appPool, summary, now }: Seeded): Promise<void> {
  const [b1, b2] = summary.branches.map((b) => b.id);
  const tenantId = summary.tenantId;
  const dbToday = jakartaDay(now);
  const monthStart = `${dbToday.slice(0, 7)}-01`;

  const finAcc = summary.accounts.find((a) => a.role === "finance")!;
  const finCtx = await resolveContext(appPool, finAcc.accountId, { tenantId, actingRole: "finance" });
  const auAcc = summary.accounts.find((a) => a.role === "auditor")!;
  const auCtx = await resolveContext(appPool, auAcc.accountId, { tenantId, actingRole: "auditor" });

  const unbalanced = (
    await admin.query(
      `select e.id from journal_entries e left join journal_lines l on l.tenant_id = e.tenant_id and l.entry_id = e.id
        where e.tenant_id = $1 group by e.id
       having coalesce(sum(l.debit), 0) <> coalesce(sum(l.credit), 0) or count(l.entry_id) < 2`,
      [tenantId],
    )
  ).rows;
  expect(unbalanced).toEqual([]);

  const rep = await withTenantContext(appPool, finCtx, (db) => report(db, { from: monthStart, to: dbToday }));
  expect(rep.balanced).toBe(true);
  expect(rep.trial_balance.reduce((s, r) => s + r.closing, 0)).toBe(0);
  expect(rep.trial_balance.length).toBeGreaterThan(0);

  const hx = await withTenantContext(appPool, auCtx, (db) => handoverExceptions(db, { from: monthStart, to: dbToday }));
  expect(hx.unlinked + hx.fractional).toBe(0);

  const recon = await withTenantContext(appPool, finCtx, (db) => readRecon(db, { from: monthStart, to: dbToday }));
  expect(recon.items).toEqual([]);

  const rf = await withTenantContext(appPool, finCtx, (db) => rollforward(db, { from: monthStart, to: dbToday }));
  const rfByBranch = new Map([
    [b1, await withTenantContext(appPool, finCtx, (db) => rollforward(db, { from: monthStart, to: dbToday, branchId: b1 }))],
    [b2, await withTenantContext(appPool, finCtx, (db) => rollforward(db, { from: monthStart, to: dbToday, branchId: b2 }))],
  ]);
  expect(rf.ledgers.inter_branch.closing).toBe(0);
  expect(rf.ledgers.cash_bank.closing - rf.ledgers.cash_bank.opening).toBeGreaterThan(0);
  expect(rf.ledgers.receivables.closing).toBeGreaterThan(0);

  const ledgerMovement = async (accounts: string[], side: "debit" | "credit", from: string, to: string, branch?: string) => {
    const r = await admin.query(
      `select coalesce(sum(case when $5 = 'debit' then l.debit - l.credit else l.credit - l.debit end), 0)::bigint s
         from journal_lines l join journal_entries e on e.id = l.entry_id join ledger_accounts a on a.id = l.account_id
        where a.tenant_id = $1 and a.key = any($2) and e.business_date between $3::date and $4::date and ($6::uuid is null or l.branch_id = $6)`,
      [tenantId, accounts, from, to, side, branch ?? null],
    );
    return safeInt(r.rows[0].s);
  };
  // Money carried from the drawer to the bank or to petty cash stays inside cash_bank: the ledger has both sides, the sub-ledger none.
  const ledgerSides = async (accounts: string[], from: string, to: string, branch?: string) => {
    const r = await admin.query(
      `select coalesce(sum(l.debit), 0)::bigint dr, coalesce(sum(l.credit), 0)::bigint cr
         from journal_lines l join journal_entries e on e.id = l.entry_id join ledger_accounts a on a.id = l.account_id
        where a.tenant_id = $1 and a.key = any($2) and e.business_date between $3::date and $4::date and ($5::uuid is null or l.branch_id = $5)
          and e.source_kind <> 'cash_move'`,
      [tenantId, accounts, from, to, branch ?? null],
    );
    return { dr: safeInt(r.rows[0].dr), cr: safeInt(r.rows[0].cr) };
  };

  // The shelf: what the batches hold is what their movements say, and its value is the inventory of the ledger, per branch.
  expect((await admin.query(
    `select h.id from batch_holdings h where h.tenant_id = $1 and h.quantity <> (select coalesce(sum(m.quantity), 0) from stock_movements m where m.batch_id = h.batch_id and m.depot_id = h.depot_id)`, [tenantId])).rows).toEqual([]);
  // Between the two: a bottle of 110.000 that did not arrive and is not decided yet (Kemang), three jars of 105.000 on their way (Menteng).
  for (const [b, underWay] of [[b1, 110_000], [b2, 315_000]] as const)
    expect(await ledgerMovement(["inventory"], "debit", "2000-01-01", dbToday, b), "stock value").toBe(
      underWay + safeInt((await admin.query(`select sum(value)::bigint as s from stock_costs where tenant_id = $1 and branch_id = $2`, [tenantId, b])).rows[0].s));
  // Nobody owes the drawer or the petty cash: no money place is below zero.
  for (const place of ["cash_shift", "petty_cash", "cash_transit", "bank", "gateway_clearing"])
    for (const b of [b1, b2]) expect(await ledgerMovement([place], "debit", "2000-01-01", dbToday, b), place).toBeGreaterThanOrEqual(0);

  const mismatches: string[] = [];
  for (const p of PAIRS) {
    const sub = rf.ledgers[p.sub];
    expect(sub.opening_complete && sub.closing_complete, `${p.sub} complete`).toBe(true);
    const gl = await ledgerMovement(p.accounts, p.side, monthStart, dbToday);
    if (sub.closing - sub.opening !== gl) mismatches.push(`${p.sub}: sub ${sub.closing - sub.opening} != gl ${gl}`);

    const terms = Object.values(sub.terms);
    const up = terms.filter((t) => t > 0).reduce((s, t) => s + t, 0);
    const down = -terms.filter((t) => t < 0).reduce((s, t) => s + t, 0);
    const g = await ledgerSides(p.accounts, monthStart, dbToday);
    const [gUp, gDown] = p.side === "debit" ? [g.dr, g.cr] : [g.cr, g.dr];
    if (up !== gUp || down !== gDown) mismatches.push(`${p.sub} gross: +${up}/-${down} != +${gUp}/-${gDown}`);

    for (const b of [b1, b2]) {
      const subB = sub.by_branch[b] ?? 0;
      const glB = await ledgerMovement(p.accounts, p.side, "2000-01-01", dbToday, b);
      if (subB !== glB) mismatches.push(`${p.sub}@${b}: sub ${subB} != gl ${glB}`);

      const branchSub = rfByBranch.get(b)!.ledgers[p.sub];
      const bTerms = Object.values(branchSub.terms);
      const bUp = bTerms.filter((t) => t > 0).reduce((s, t) => s + t, 0);
      const bDown = -bTerms.filter((t) => t < 0).reduce((s, t) => s + t, 0);
      const bg = await ledgerSides(p.accounts, monthStart, dbToday, b);
      const [bgUp, bgDown] = p.side === "debit" ? [bg.dr, bg.cr] : [bg.cr, bg.dr];
      if (bUp !== bgUp || bDown !== bgDown) {
        mismatches.push(`${p.sub}@${b} gross: +${bUp}/-${bDown} != +${bgUp}/-${bgDown}`);
      }
    }
  }
  expect(mismatches).toEqual([]);

  expect(await ledgerMovement(["inter_branch_clearing"], "debit", monthStart, dbToday)).toBe(0);
  // Packages of one branch were used in the other. Which of the two owes the other follows the weekday of the seed: some patients go the other way.
  expect((await ledgerSides(["inter_branch_clearing"], monthStart, dbToday, b2)).dr).toBeGreaterThan(0);
}
