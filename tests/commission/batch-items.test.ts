// Per-person commission batch breakdown (row 6, 0669): commission_batch_items lists every earning and adjustment behind a staff
// member's figures in draft, pending_approval, approved and paid states; sums match gross + adjustments and getBatch; patient names
// never appear and auditor sees masked MRN; pagination, role/tenant refusals, and Komisi Saya invariance. Synthetic data (MIG-2).
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import {
  attributeSale, batchPerson, createRule, decideRuleVersion, getBatch, markBatchPaid, myCommission, openBatch, sendBatch,
} from "../../src/modules/commission/commission";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { setPackageContents } from "../../src/modules/packages/packages";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;

type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
type W = { t: string; b1: string; b2: string; own: P; fin: P; aud: P; mgr: P; bc: P; ap: P; fo: P; fh: P; version: string };
const TENANT_WIDE = ["owner", "finance", "auditor", "admin_pusat"];
const key = () => crypto.randomUUID();
const sql = async (q: string, args: unknown[] = []) => (await h.admin.query(q, args)).rows;
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));

async function person(t: string, role: Role, branches: string[]): Promise<P> {
  const acc = (await sql(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`bi${++n}@klinik-sintetis.test`]))[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t, accountId: acc, displayName: `Staf ${role} ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] };
}

async function world(): Promise<W> {
  const t = (await sql(`insert into tenants_registry (lifecycle_state) values ('live') returning id`))[0].id as string;
  await sql(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Rincian Sintetis', 'emkm')`, [t]);
  const br = async (c: string) => (await sql(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [t, c]))[0].id as string;
  const b1 = await br("RC1");
  const b2 = await br("RC2");
  const [own, fin, aud, mgr, bc, ap, fo, fh] = [
    await person(t, "owner", []),
    await person(t, "finance", []),
    await person(t, "auditor", []),
    await person(t, "manager", [b1, b2]),
    await person(t, "bc", [b1, b2]),
    await person(t, "admin_pusat", []),
    await person(t, "fo_cashier", [b1]),
    await person(t, "facility_head", [b1]),
  ];
  const { versionId } = await as(fin, (db) => createRule(db, key(), { contributionType: "performer", name: "Aturan Tetap", kind: "fixed", fixedAmount: 1 }));
  return { t, b1, b2, own, fin, aud, mgr, bc, ap, fo, fh, version: versionId };
}

const AGO = (m: number) => `(date_trunc('month', now() at time zone 'Asia/Jakarta') - make_interval(months => ${m}) + interval '10 days') at time zone 'Asia/Jakarta'`;

async function earn(w: W, amount: number, m: number, branch = w.b1, who = w.bc): Promise<string> {
  const c = (await sql(
    `insert into commission_contributions (tenant_id, branch_id, staff_id, contribution_type, source_kind, source_id, rule_version_id, sale_at)
     values ($1, $2, $3, 'performer', 'treatment_execution', gen_random_uuid(), $4, ${AGO(m)}) returning id`,
    [w.t, branch, who.staffId, w.version],
  ))[0].id as string;
  return (await sql(
    `insert into commission_entitlements (tenant_id, branch_id, contribution_id, staff_id, amount, basis, fact_kind, fact_id, accrued_at)
     values ($1, $2, $3, $4, $5, 0, 'execution', gen_random_uuid(), ${AGO(m)}) returning id`,
    [w.t, branch, c, who.staffId, amount],
  ))[0].id as string;
}

async function takeBack(w: W, ent: string, amount: number, m: number): Promise<boolean> {
  const fact = crypto.randomUUID();
  await sql(`select commission_reduce($1, (select contribution_id from commission_entitlements where id = $2), $3, 'refund', 'refund', $4)`, [w.t, ent, amount, fact]);
  await sql(`alter table commission_adjustments disable trigger commission_adjustments_insert_only`);
  try {
    return (await sql(`update commission_adjustments set adjusted_at = ${AGO(m)} where fact_id = $1 returning after_payout`, [fact]))[0].after_payout as boolean;
  } finally {
    await sql(`alter table commission_adjustments enable always trigger commission_adjustments_insert_only`);
  }
}

const period = async (m: number) => (await sql(`select to_char(date_trunc('month', now() at time zone 'Asia/Jakarta') - make_interval(months => $1), 'YYYY-MM') k`, [m]))[0].k as string;
const open = async (w: W, m: number) => {
  const k = await period(m);
  return (await as(w.fin, (db) => openBatch(db, key(), k))).batchId;
};

beforeAll(async () => {
  h = await createHarness();
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const login = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  app = await openAppPool({ connectionString: login, max: 6 });
}, 300_000);

afterAll(async () => {
  await Promise.allSettled([app?.end(), owner?.end()]);
  await h?.close();
});

describe("commission_batch_items (0669)", () => {
  it("matches getBatch across draft, submitted, approved and paid states; includes bill row without leaking patient name; auditor sees masked MRN; Komisi Saya unchanged", async () => {
    const w = await world();
    const other = await world();

    // Activate 5% closing_bc rule and create a real package sale with an invoice.
    const svc = await as(w.own, (db) => publish(db, { kind: "service", code: "BI-SVC" }, {
      name: "Laser Rincian", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial",
      prep_min: 10, treatment_min: 30, buffer_min: 10, indications: "Indikasi", consent_template: "Templat.", delegation: "Dokter",
      aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Baru"));
    if (svc.approvalId) await as(w.fh, (db) => db.query(`select approval_decide($1, true, null)`, [svc.approvalId]));
    const pk = await as(w.own, (db) => publish(db, { kind: "package", code: "BI-PKG" }, {
      name: "Paket Glow Rincian", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 1_000_000,
    } as never, "Baru"));
    await as(w.own, (db) => setPackageContents(db, key(), pk.versionId, [{ serviceItemId: svc.itemId, count: 2 }]));
    const rule = await as(w.fin, (db) => createRule(db, key(), { contributionType: "closing_bc", name: "Closing 5%", kind: "percent", basisPoints: 500 }));
    await as(w.own, (db) => decideRuleVersion(db, key(), rule.versionId, "activate"));

    const secretName = "Siti Rahasia Rincian";
    const idHex = crypto.randomUUID().replace(/-/g, "");
    const patRow = (await sql(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                             marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-7770019999', $5, '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2, $6, 'fo_cashier') returning id, mrn`,
      [w.t, w.b1, `v1.1.${idHex}.${idHex}.${idHex}`, (idHex + idHex).slice(0, 43), secretName, w.fo.staffId],
    ))[0] as { id: string; mrn: string };

    // Month 3 ago: paid earning of 100,000 so we can create an after-payout take-back (debt) in month 2 ago.
    const oldEnt = await earn(w, 100_000, 3);
    const oldBatch = await open(w, 3);
    const oldDet = await as(w.fin, (db) => getBatch(db, oldBatch));
    const oldApp = await as(w.fin, (db) => sendBatch(db, key(), oldBatch, { payOn: oldDet.window!.suggested, seen: oldDet.seen! }));
    await as(w.own, (db) => decideApproval(db, oldApp, true));
    await as(w.fin, (db) => markBatchPaid(db, key(), oldBatch, "transfer"));

    // Month 2 ago: real sale (5% of 1,000,000 = 50,000) + fixed earning 200,000 lowered by 40,000 + after-payout take-back 60,000 (debt).
    const { invoiceId } = await as(w.fo, (db) => openKasirInvoice(db, key(), { patientId: patRow.id }));
    await as(w.fo, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: pk.itemId, quantity: 1 }]));
    await as(w.fo, (db) => attributeSale(db, key(), invoiceId, { closingBcId: w.bc.staffId }));
    await as(w.fo, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 1_000_000, cashTendered: 1_000_000 }]));
    const invNumber = (await sql(`select number from invoices where id = $1`, [invoiceId]))[0].number as string;
    await sql(`alter table commission_entitlements disable trigger commission_entitlements_insert_only`);
    try {
      await sql(
        `update commission_entitlements set accrued_at = ${AGO(2)}
          where contribution_id in (select c.id from commission_contributions c join invoice_lines l on l.id = c.invoice_line_id where l.invoice_id = $1)`,
        [invoiceId],
      );
    } finally {
      await sql(`alter table commission_entitlements enable always trigger commission_entitlements_insert_only`);
    }

    const fixedEnt = await earn(w, 200_000, 2);
    expect(await takeBack(w, fixedEnt, 40_000, 2)).toBe(false);
    expect(await takeBack(w, oldEnt, 60_000, 2)).toBe(true);

    const month2 = await period(2);
    const mineBefore = await as(w.bc, (db) => myCommission(db, month2));

    const batchId = await open(w, 2);

    const checkState = async (expectedState: string) => {
      const det = await as(w.own, (db) => getBatch(db, batchId));
      const bLine = (det.preview.length ? det.preview : det.lines).find((l) => l.staff_id === w.bc.staffId)!;
      const res = await as(w.own, (db) => batchPerson(db, batchId, w.bc.staffId, 1));
      expect(res.batch.state).toBe(expectedState);
      expect(Number(res.line.gross)).toBe(Number(bLine.gross));
      expect(Number(res.line.adjustments)).toBe(Number(bLine.adjustments));
      expect(Number(res.line.carry_forward_in)).toBe(Number(bLine.carry_forward_in));
      expect(Number(res.line.net_payable)).toBe(Number(bLine.net_payable));
      expect(Number(res.line.carry_forward_out)).toBe(Number(bLine.carry_forward_out));
      expect(Number(res.line.lowered)).toBe(Number(bLine.lowered));
      expect(Number(res.line.recovered)).toBe(Number(bLine.recovered));
      const rowSum = res.rows.reduce((s, r) => s + Number(r.amount), 0);
      expect(rowSum).toBe(Number(res.line.gross) + Number(res.line.adjustments));
      expect(new Set(res.rows.map((r) => r.part))).toEqual(new Set(["earned", "lowered", "debt"]));
      const saleRow = res.rows.find((r) => r.invoice?.id === invoiceId)!;
      expect(saleRow).toMatchObject({
        part: "earned",
        item: "Paket Glow Rincian",
        invoice: { id: invoiceId, number: invNumber },
        basis: 1_000_000,
        mrn: patRow.mrn,
        rule: { kind: "percent", basis_points: 500, fixed_amount: null },
      });
      expect(JSON.stringify(res)).not.toContain(secretName);

      const audRes = await as(w.aud, (db) => batchPerson(db, batchId, w.bc.staffId, 1));
      const audSale = audRes.rows.find((r) => r.invoice?.id === invoiceId)!;
      expect(audSale.mrn).not.toBe(patRow.mrn);
      expect(audSale.mrn).toContain("*");
      expect(JSON.stringify(audRes)).not.toContain(secretName);
      return det;
    };

    const draftDet = await checkState("draft");
    const appId = await as(w.fin, (db) => sendBatch(db, key(), batchId, { payOn: draftDet.window!.suggested, seen: draftDet.seen! }));
    await checkState("pending_approval");
    await as(w.own, (db) => decideApproval(db, appId, true));
    await checkState("approved");
    await as(w.fin, (db) => markBatchPaid(db, key(), batchId, "transfer"));
    await checkState("paid");

    // Refusals: forbidden roles, missing person/batch, other clinic, invalid page.
    for (const p of [w.mgr, w.bc, w.ap]) expect(await code(as(p, (db) => batchPerson(db, batchId, w.bc.staffId, 1))), p.role).toBe("ERR_FORBIDDEN");
    expect(await code(as(w.fin, (db) => batchPerson(db, batchId, w.own.staffId, 1)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(w.fin, (db) => batchPerson(db, crypto.randomUUID(), w.bc.staffId, 1)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(other.fin, (db) => batchPerson(db, batchId, w.bc.staffId, 1)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(w.fin, (db) => batchPerson(db, batchId, w.bc.staffId, 0)))).toBe("ERR_INVALID_INPUT");

    // Komisi Saya is unchanged before and after.
    const mineAfter = await as(w.bc, (db) => myCommission(db, month2));
    expect(mineAfter.rows).toEqual(mineBefore.rows);
  });

  it("paginates 60 earnings cleanly (50 on page 1, 10 on page 2, page 9 clamps to page 2, no duplicate ids)", async () => {
    const w = await world();
    for (let i = 0; i < 60; i++) await earn(w, 10_000, 1);
    const batchId = await open(w, 1);
    const p1 = await as(w.fin, (db) => batchPerson(db, batchId, w.bc.staffId, 1));
    const p2 = await as(w.fin, (db) => batchPerson(db, batchId, w.bc.staffId, 2));
    const p9 = await as(w.fin, (db) => batchPerson(db, batchId, w.bc.staffId, 9));
    expect([p1.total, p1.page, p1.rows.length]).toEqual([60, 1, 50]);
    expect([p2.total, p2.page, p2.rows.length]).toEqual([60, 2, 10]);
    expect([p9.page, p9.rows.map((r) => r.id)]).toEqual([2, p2.rows.map((r) => r.id)]);
    expect(new Set([...p1.rows, ...p2.rows].map((r) => r.id)).size).toBe(60);
  });
});
