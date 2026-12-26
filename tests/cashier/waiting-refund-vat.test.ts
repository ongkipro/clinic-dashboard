// 0634 in a clinic with VAT: refunds, second bills and moves to Saldo leave no rupiah of VAT, revenue or liability without its unit. Synthetic data (MIG-2).
import { beforeAll, describe, expect, it } from "vitest";
import { interruptedToBalance } from "../../src/modules/packages/packages";
import { readRecon } from "../../src/modules/accounting/recon/report";
import { blockersOf } from "../../src/modules/treatment/treatment";
import { publish } from "../../src/modules/catalog/catalog";
import { decideEvidence, uploadEvidence } from "../../src/modules/compliance/compliance";
import { setTaxProfile } from "../../src/modules/tax/tax";
import { CommandError } from "../../src/lib/command";
import { key } from "../packages/package-world";
import { ask, cash, complaint, decide, drain, give, patientWith, refundWorld, secondBill, sql, start, stop, voided, w, why } from "./refund-world";

refundWorld();

describe("a clinic with VAT", () => {
  // a price whose VAT does not divide: 99.099 of 1.000.003. Rounded per refund, one rupiah of VAT stayed payable for good on a line that went back in two parts
  const PRICE = 1_000_003;
  const today = (n = 0) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  beforeAll(async () => {
    const { fileId } = await w.as(w.FIN, (db) => uploadEvidence(db, { obligationKey: "tax_advice", fileName: "saran.pdf", content: Buffer.from("%PDF-1.7\nsaran pajak\n%%EOF\n"), expertName: "Konsultan Pajak Sintetis", documentDate: "2026-10-01" }));
    const item = (await sql(`select item_id from evidence_files where id = $1`, [fileId]))[0].item_id;
    await w.as(w.OWN, (db) => decideEvidence(db, item, fileId, "approved"));
    // in force from yesterday: the writer refuses a past date (as tests/cashier/later-visit.test.ts); 2: after 22.00 WIB it is tomorrow already on the bills of the branch in WIT
    const guards = async (on: boolean) => { for (const [a, g] of [["tax_profile_changes", "tax_profile_changes_guard"], ["tenants", "tenants_tax_guard"]]) await sql(`alter table ${a} ${on ? "enable always" : "disable"} trigger ${g}`); };
    await guards(false);
    await w.as(w.OWN, (db) => setTaxProfile(db, key(), { isPkp: true, pkpEffectiveFrom: today(2), npwp: "012345678901234", reason: "PKP" }));
    await sql(`update tax_profile_changes set pkp_effective_from = $2::date - 1, changed_at = now() - interval '2 days' where tenant_id = $1`, [w.A.tenantId, today()]);
    await sql(`update tenants set pkp_effective_from = $2::date - 1 where id = $1`, [w.A.tenantId, today()]);
    await guards(true);
    const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "WR-PPN" }, {
      name: "Facial Kena PPN", tax_category: "taxable_service", tax_basis: "Jasa kena pajak", normal_price: PRICE, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: "Templat persetujuan Facial Kena PPN.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Layanan baru"));
    if (v.approvalId) await w.as(w.FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    Object.assign(w, { facial: v.itemId, facialV: v.versionId }); // the helpers above bill and plan this one from here on
  });
  const accounts = async () => { await drain(); return Object.fromEntries((await sql(`select a.key k, sum(l.credit - l.debit)::int s from journal_lines l join ledger_accounts a on a.id = l.account_id where l.tenant_id = $1 group by 1`, [w.A.tenantId])).map((r) => [r.k, r.s])) as Record<string, number>; };
  const four = async (t0: Record<string, number>) => { const b = await accounts(); const d = (k: string) => (b[k] ?? 0) - (t0[k] ?? 0);
    return { vat: d("vat_payable"), revenue: d("revenue_treatment"), liability: d("liability_paid_not_delivered"), saldo: d("liability_patient_balance"), cash: -d("cash_shift") }; };
  const back = async (line: string, amount: number) => { const r = await ask(line, amount, w.MGR, "balance"); if (r.approval_id) await decide(r, true); };

  // one unit of bill one is given, its other line went back; G: money back on the unit given, U: on the line of bill two, P: paid on bill two, V: bill two voided, S: its unit given,
  // !G: refused while bill two is open (rule B)
  it.each([
    ["!G333334 V G333334 G666669", 0], ["!G333334 P1000003 G666669 U333334 G333334 U666669", 0], ["P1000003 G333334 U666669 G666669 U333334", 0], ["P500000 !G333334 P500003 G333334 U333334 G666669 U666669", 0],
    ["P500000 !G500000 P500003 U500003 U500000 G500003 G500000", 0], ["P1000003 S U333334 G333334 U666669 G666669", 0], ["P1000003 G333334 U333334 S U666669 G666669", 0], ["P1000003 U333334 U666669", 1], ["!G1000003 V", 1],
    ["P1000003 U500003 G500003 U500000 G500000", 0],
  ])("two bills, %s: no rupiah of VAT, revenue or liability is left without its unit", async (plan, kept) => {
    const t0 = await accounts();
    const c = await patientWith(3, [[1, 0], [1, 0]]); await give(c, 0); await back(c.lines[1], PRICE);
    const bill = await secondBill(c); let cashIn = 2 * PRICE;
    for (const s of plan.split(" ")) {
      if (s[0] === "!") { expect(await why(back(c.lines[0], Number(s.slice(2))))).toBe("refund_bill_open"); continue; }
      const n = Number(s.slice(1));
      if (s[0] === "P") { await cash(bill, n); cashIn += n; }
      if (s === "V") await voided(bill);
      if (s === "S") await give(c, 1);
      if (s[0] === "G" || s[0] === "U") await back(c.lines[s[0] === "G" ? 0 : 2], n);
      const x = await four(t0);
      expect([s, x.vat + x.revenue + x.liability + x.saldo, x.cash]).toEqual([s, cashIn, cashIn]);
    }
    expect(await four(t0)).toEqual({ vat: kept * 99_099, revenue: kept * 900_904, liability: 0, saldo: cashIn - kept * PRICE, cash: cashIn });
    expect((await w.as(w.OWN, (db) => readRecon(db, { from: today(), to: today() }))).verdict).toBe("bersih");
  });

  it.each([2, 3, 5])("a line of several units with VAT that does not divide: given in full nothing is left, refunded or moved at any point neither (%i units)", async (n) => {
    for (const off of [0, 100_001]) for (const end of ["give", "refund", "move"] as const) {
      const t0 = await accounts(); const c = await patientWith(n, [[n, off]]); const total = n * PRICE - off; const { vat } = (await sql(`select vat_amount::int vat from invoice_lines where id = $1`, [c.lines[0]]))[0];
      const given = end === "give" ? n : n - 1; for (let i = 0; i < given; i++) await give(c, i);
      if (end !== "give") {
        const held = (await sql(`select gross_left::int g from line_group_state($1, $2, null, null, 'infinity')`, [w.A.tenantId, c.lines[0]]))[0].g;
        if (end === "refund") await back(c.lines[0], held); else { const e = await start(c, n - 1); await stop(e); await w.as(w.OWN, (db) => interruptedToBalance(db, key(), e)); }
      }
      const x = await four(t0); const at = [n, off, end];
      expect([at, x.liability, x.revenue + x.vat + x.saldo]).toEqual([at, 0, total]);
      if (end === "give") expect([at, x.vat]).toEqual([at, vat]);
      expect([at, (await w.as(w.OWN, (db) => readRecon(db, { from: today(), to: today() }))).verdict]).toEqual([at, "bersih"]);
    }
  });

  it("after a complaint the revenue and the VAT of the unit given go back, and those of the unit she still has stay", async () => {
    for (const [first, vat] of [[PRICE, 99_099], [400_000, 39_639]]) {
      const t0 = await accounts(); const c = await patientWith(2, [[2, 0]]); await give(c, 0); const id = await complaint(c);
      const r = await ask(c.lines[0], first, w.FO, "balance", id); await decide(r, true);
      let x = await four(t0);
      expect([x.liability + x.revenue + x.vat + x.saldo, Math.abs(x.vat - (2 * 99_099 - vat)) <= 1]).toEqual([2 * PRICE, true]); // the VAT of the line is rounded once, for both units
      expect(Math.abs(x.liability - (PRICE - 99_099)), JSON.stringify(x)).toBeLessThanOrEqual(1);
      await give(c, 1); x = await four(t0);
      expect(Math.abs(x.liability), JSON.stringify(x)).toBeLessThanOrEqual(1);
      expect((await w.as(w.OWN, (db) => readRecon(db, { from: today(), to: today() }))).verdict).toBe("bersih");
    }
  });

  it.each([1, 2])("any order of treatments, bills, payments and refunds: with no money held the liability is zero, and with all money back so is everything (seed %i)", async (seed) => {
    const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const n = (k: number) => Math.floor(rnd() * k);
    for (let p = 0; p < 8; p++) {
      const t0 = await accounts(); const c = await patientWith(5, [[1, 0], [1, n(2) * 300_001]]); const log: string[] = [];
      let given = 0, bill: string | null = null, owed = 0;
      for (let s = 0; s < 18; s++) {
        const lines = await sql(`select l.id, (kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance)::int room, l.line_total::int total, (l.vat_recognised_amount - l.vat_reversed_amount)::int vat
          from invoice_lines l join invoices i on i.id = l.invoice_id where l.id = any($1) and i.state = 'issued' order by l.created_at, l.id`, [c.lines]);
        const open = lines.filter((x) => x.room > 0);
        if (s === 12 && bill) { if (owed === PRICE && n(2)) await voided(bill); else await cash(bill, owed); bill = null; continue; } // the open bill first
        const op = s > 11 ? "back" : ["give", "back", "back", "bill", "pay", "void"][n(6)];
        try {
          if (op === "give") { await give(c, given); given++; log.push("give"); }
          else if (op === "bill" && !bill) { bill = await secondBill(c); owed = PRICE; log.push("bill"); }
          else if (op === "pay" && bill) { const a = n(2) ? owed : 1 + n(owed); await cash(bill, a); owed -= a; log.push(`pay ${a}`); if (!owed) bill = null; }
          else if (op === "void" && bill && owed === PRICE) { await voided(bill); bill = null; log.push("void"); }
          else if (op === "back" && open.length) { const x = open[n(open.length)]; const a = s > 11 || n(2) ? x.room : 1 + n(x.room); await back(x.id, a); log.push(`back ${c.lines.indexOf(x.id)} ${a}`); }
          else continue;
        } catch (e) { if (e instanceof CommandError || blockersOf(e).length) continue; throw e; }
        const at = `patient ${p}: ${log.join(", ")}`; const x = await four(t0);
        const q = (await sql(`select sum(l.vat_recognised_amount - l.vat_reversed_amount)::int vat, sum(kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance)::int room, bool_or(l.moved_to_balance >= l.line_total and l.vat_recognised_amount <> l.vat_reversed_amount) stuck,
          ((select gross_left from line_group_state($2, (array_agg(l.id))[1], null, null, 'infinity')) - line_group_unpaid($2, array_agg(l.id)))::int held from invoice_lines l join invoices i on i.id = l.invoice_id where l.id = any($1) and i.state = 'issued'`, [c.lines, w.A.tenantId]))[0];
        expect([at, x.vat, q.stuck]).toEqual([at, q.vat, false]);
        if (q.held === 0) expect([at, x.liability]).toEqual([at, 0]);
        if (q.room === 0) { expect([at, x.vat, x.revenue]).toEqual([at, 0, 0]); break; }
      }
    }
  });
});
