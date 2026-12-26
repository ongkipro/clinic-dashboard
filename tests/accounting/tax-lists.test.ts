// 0352 (DECIDED-q-tax.md T5, T6, T10, T14, questions 49 and 53): the words of a PKP on a receipt, what was given away in a month, turnover of last year,
// how old the balances are, the debts written off in a year, and the written agreement for a deduction.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FreeGiven } from "../../src/app/(app)/keuangan/pajak/lists";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { balanceAge } from "../../src/modules/balance/age";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { deductionOf, setDeduction, setEmployment, withoutAgreement } from "../../src/modules/commission/employment";
import { getTemplate, saveTemplate } from "../../src/modules/documents/documents";
import { setPackageContents, topUpBalance } from "../../src/modules/packages/packages";
import { badDebts, freeClass, freeIn, freeList, missingOf } from "../../src/modules/tax/lists";
import { joinBasis, splitBasis, taxSuggestion } from "../../src/modules/tax/start";
import { getTaxProfile, setTaxProfile } from "../../src/modules/tax/tax";
import { code, dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";
import { signGate } from "../support/gate";

let w: PackageWorld;
let AUD: P; let ADM: P; let BOWN: P;
const ADDRESS = "Jl. Kantor Pusat No. 1, Jakarta Selatan";
const cash = (n: number) => ({ method: "cash", amount: n, cashTendered: n });
const body = async (receipt: string) => (await w.h.admin.query(`select body from receipts where id = $1`, [receipt])).rows[0].body as string;
type Line = { itemId: string; quantity: number; discount?: number; why?: object };
async function bill(lines: Line[], pay: number) {
  const pid = await w.patient(w.A, w.A.b1);
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, lines as never));
  for (const a of (await w.h.admin.query(`select discount_approval_id a from invoice_lines where invoice_id = $1 and discount_approval_id is not null`, [invoiceId])).rows) await w.as(w.OWN, (db) => decideApproval(db, a.a, true, "Boleh"));
  const r = pay > 0 ? await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [cash(pay)] as never)) : null;
  return { invoiceId, pid, text: r ? await body(r.receipt_id) : "" };
}
const item = async (kind: string, c: string, tax: string, price: number) => {
  const v = await w.as(w.OWN, (db) => publish(db, { kind: kind as never, code: c }, { name: `Item ${c}`, tax_category: tax, tax_basis: "Dasar uji", normal_price: price } as never, "Item baru"));
  if (kind === "package") await w.as(w.OWN, (db) => setPackageContents(db, key(), v.versionId, [{ serviceItemId: w.facial, count: 1 }]));
  return v.itemId;
};
// rows the cashier would write over weeks: past dates are put in place directly, with the guards of these tables off for that one transaction
const GUARDED = ["invoices", "balance_entries", "receivables", "write_offs", "line_discount_reasons", "consultation_fees", "stock_items", "stock_samples"];
async function direct(f: (q: (s: string, v?: unknown[]) => Promise<{ rows: { id: string }[] }>) => Promise<void>) {
  await w.h.admin.query("begin");
  try {
    for (const t of GUARDED) await w.h.admin.query(`alter table ${t} disable trigger all`);
    await f((s, v) => w.h.admin.query(s, v));
    for (const t of GUARDED) await w.h.admin.query(`alter table ${t} enable trigger all`);
    await w.h.admin.query("commit");
  } catch (e) {
    await w.h.admin.query("rollback");
    throw e;
  }
}
let pack: string; let cream: string; let medical: string;

beforeAll(async () => {
  w = await packageWorld();
  AUD = await w.person(w.A, "auditor"); ADM = await w.person(w.A, "admin_pusat"); BOWN = await w.person(w.B, "owner");
  pack = await item("package", "TL-PK", "taxable_service", 1_110_000);
  cream = await item("product", "TL-CR", "taxable_goods", 222_000);
  medical = await item("package", "TL-MD", "exempt_medical", 500_000);
}, 300_000);
afterAll(() => w?.close());

describe("T6: words on the bill", () => {
  it("a clinic that is not a PKP never prints the word PPN, also not from its own template", async () => {
    const a = await bill([{ itemId: cream, quantity: 1 }], 222_000);
    expect(a.text).not.toMatch(/PPN|Pembayaran di muka|Alamat PT/);
    expect(a.text).not.toMatch(/\{\{|\n\n\n/);
    await w.as(w.OWN, (db) => saveTemplate(db, key(), null, { kind: "receipt", name: "Struk klinik", paper: "80mm",
      body: "{{klinik.nama}}\n{{cabang.alamat}}\nNPWP {{klinik.npwp}}\nStruk {{struk.nomor}} {{tanggal}}\n{{struk.baris}}\nTotal {{struk.total}}\nPPN: {{struk.ppn}}\nTerima kasih" }));
    const b = await bill([{ itemId: cream, quantity: 1 }], 222_000);
    expect(b.text).not.toContain("PPN");
    expect(b.text.endsWith("Terima kasih")).toBe(true);
    // 0407: the word before the field goes too when the line holds another field, and the preview is the receipt this clinic gets
    const { templateId } = await w.as(w.OWN, (db) => saveTemplate(db, key(), null, { kind: "receipt", name: "Struk sebaris", paper: "80mm",
      body: "{{klinik.nama}}\n{{cabang.alamat}}\nNPWP {{klinik.npwp}} · Alamat PT {{klinik.alamat_pajak}}\nStruk {{struk.nomor}} {{tanggal}}\n{{struk.baris}}\nTotal {{struk.total}} · PPN {{struk.ppn}}\nTerima kasih" }));
    const c = await bill([{ itemId: cream, quantity: 1 }], 222_000);
    expect(c.text).not.toMatch(/PPN|Alamat PT/);
    expect(c.text).toMatch(/\nTotal Rp222\.000\nTerima kasih$/);
    expect((await w.as(w.OWN, (db) => getTemplate(db, templateId))).versions[0].preview).not.toMatch(/PPN|Alamat PT/);
    await w.h.admin.query(`update document_templates set state = 'retired', retired_at = now(), retired_by = $2, retired_as = 'owner' where id = $1`, [templateId, w.OWN.staffId]);
  });

  it("the profile keeps the registered address of the PT with every change; too short an address is refused", async () => {
    expect(await why(w.as(w.OWN, (db) => setTaxProfile(db, key(), { isPkp: false, npwp: "012345678901234", taxAddress: "Jl. A", reason: "Uji" })))).toMatch(/^ERR_INVALID_INPUT/);
    expect(await why(w.as(w.OWN, (db) => setTaxProfile(db, key(), { isPkp: false, npwp: "012345678901234", taxAddress: "Jl.          1", reason: "Uji" })))).toMatch(/^ERR_INVALID_INPUT/); // short once the spaces are one
    expect(await code(w.as(w.FIN, (db) => setTaxProfile(db, key(), { isPkp: false, taxAddress: ADDRESS, reason: "Uji" })))).toBe("ERR_FORBIDDEN");
    const k = key();
    const input = { isPkp: false, npwp: "012345678901234", taxAddress: `  ${ADDRESS}\n`, reason: "Pengisian awal" };
    const one = await w.as(w.OWN, (db) => setTaxProfile(db, k, input));
    expect(await w.as(w.OWN, (db) => setTaxProfile(db, k, input))).toEqual({ changeId: one.changeId, replayed: true });
    expect((await w.as(w.FIN, getTaxProfile)).tax_address).toBe(ADDRESS);
    await w.as(w.OWN, (db) => setTaxProfile(db, key(), { isPkp: false, npwp: "012345678901234", reason: "Tanpa alamat di isian" }));
    expect((await w.as(w.FIN, getTaxProfile)).tax_address).toBe(ADDRESS); // left out: it stays
    expect((await w.as(BOWN, getTaxProfile)).tax_address).toBeNull();
    // a bill before PKP stays without tax words, whatever the profile holds
    expect((await bill([{ itemId: cream, quantity: 1 }], 222_000)).text).not.toMatch(/PPN|Alamat PT/);
  });

  it("a PKP prints name, address and NPWP of the PT, the VAT in the price, the exempt note and an advance payment as such", async () => {
    await signGate(w.as, "tax_advice", w.FIN, w.OWN, "2026-12-01");
    await w.h.admin.query("alter table tax_profile_changes disable trigger tax_profile_changes_guard");
    await w.h.admin.query("alter table tenants disable trigger tenants_tax_guard");
    await w.as(w.OWN, (db) => setTaxProfile(db, key(), { isPkp: true, pkpEffectiveFrom: dayAt(1), npwp: "012345678901234", reason: "PKP" }));
    await w.h.admin.query(`update tax_profile_changes set pkp_effective_from = $2::date, changed_at = now() - interval '1 minute' where tenant_id = $1 and is_pkp`, [w.A.tenantId, dayAt()]);
    await w.h.admin.query(`update tax_profile_changes set changed_at = now() - interval '1 day' where tenant_id = $1 and not is_pkp`, [w.A.tenantId]);
    await w.h.admin.query(`update tenants set pkp_effective_from = $2::date where id = $1`, [w.A.tenantId, dayAt()]);
    await w.h.admin.query("alter table tax_profile_changes enable always trigger tax_profile_changes_guard");
    await w.h.admin.query("alter table tenants enable always trigger tenants_tax_guard");
    // the clinic's own template from before: the address goes under the NPWP by itself
    const taxed = (await bill([{ itemId: pack, quantity: 1 }], 1_110_000)).text;
    expect(taxed).toContain(`NPWP 012345678901234\nAlamat PT ${ADDRESS}`);
    expect(taxed).toContain("Pembayaran di muka untuk Item TL-PK × 1  Rp1.110.000");
    expect(taxed).toContain("PPN: Harga termasuk PPN Rp110.000");
    const goods = (await bill([{ itemId: cream, quantity: 1 }], 222_000)).text;
    expect(goods).toContain("\nItem TL-CR × 1  Rp222.000");
    expect(goods).toContain("PPN: Harga termasuk PPN Rp22.000");
    // a bill with nothing but an exempt line has no VAT line
    const only = (await bill([{ itemId: medical, quantity: 1 }], 500_000)).text;
    expect(only).toContain("Pembayaran di muka untuk Item TL-MD × 1  Rp500.000\nPPN dibebaskan (PP 49/2022)");
    expect(only).not.toMatch(/Harga termasuk|Tanpa PPN/);
    await w.h.admin.query(`update document_templates set state = 'retired', retired_at = now(), retired_by = $2, retired_as = 'owner' where tenant_id = $1 and state <> 'retired'`, [w.A.tenantId, w.OWN.staffId]);
    const standard = (await bill([{ itemId: cream, quantity: 1 }], 222_000)).text;
    expect(standard).toContain(`Alamat PT ${ADDRESS}`);
    expect(standard).toContain("\nHarga termasuk PPN Rp22.000\n");
  });
});

describe("T14: given away by a PKP", () => {
  it("lists a line given for nothing with its price, reason and unknown cost, and posts nothing", async () => {
    const events = async () => Number((await w.h.admin.query(`select count(*) n from vat_events where tenant_id = $1`, [w.A.tenantId])).rows[0].n);
    const before = await events();
    const { invoiceId } = await bill([{ itemId: cream, quantity: 1, discount: 222_000, why: { reason: "hadiah", note: "Ulang tahun" } }], 0);
    const rows = await w.as(w.FIN, (db) => freeList(db, dayAt().slice(0, 7)));
    expect(rows).toMatchObject([{ item: "Item TL-CR", kind: "product", reason: "hadiah", price: 222_000, cost: null, invoice_id: invoiceId }]);
    expect(freeClass(rows[0].reason)).toBe("gift");
    expect([freeClass("touch_up"), freeClass("perawatan"), freeClass("layanan"), freeClass("sesuatu")]).toEqual(["sale", "sale", "error", "gift"]);
    expect(await events()).toBe(before);
    expect(await w.as(w.FIN, (db) => freeList(db, "2020-01"))).toEqual([]);
  });
  it("is read by the owner, finance and the auditor; another clinic sees none of it; a wrong month is refused", async () => {
    const m = dayAt().slice(0, 7);
    expect((await w.as(w.OWN, (db) => freeList(db, m))).length).toBe(1);
    expect((await w.as(AUD, (db) => freeList(db, m))).length).toBe(1);
    expect(await w.as(BOWN, (db) => freeList(db, m))).toEqual([]);
    for (const p of [w.FO, w.MGR, ADM]) expect(await code(w.as(p, (db) => freeList(db, m)))).toBe("ERR_FORBIDDEN");
    expect(await code(w.as(w.FIN, (db) => freeList(db, "2026-13")))).toBe("ERR_INVALID_INPUT");
  });
  it("0363: a tester used, and a consultation fee given away with a gift, stand in the list; a fee free because of a purchase does not", async () => {
    const m = dayAt().slice(0, 7);
    const before = await w.as(w.FIN, (db) => freeList(db, m));
    const visit = async (waiver: string, waives: boolean) => {
      const { invoiceId, pid } = await bill([{ itemId: cream, quantity: 1, discount: 222_000, why: { reason: "hadiah", note: "Undangan" } }], 0);
      let id = "";
      await direct(async (q) => { // the visit itself is not needed
        const v = (await q(`update invoices set visit_id = uuid_generate_v7() where id = $1 returning visit_id id, tenant_id, branch_id`, [invoiceId])).rows[0] as { id: string; tenant_id?: string; branch_id?: string };
        await q(`update line_discount_reasons set waives_fee = $2 where invoice_line_id in (select id from invoice_lines where invoice_id = $1)`, [invoiceId, waives]);
        id = (await q(`insert into consultation_fees (tenant_id, branch_id, visit_id, patient_id, state, waiver, fee_amount, decided_by, decided_as, command_key)
          values ($1, $2, $3, $4, 'waived', $5, $6, $7, 'fo_cashier', $8) returning id`, [v.tenant_id, v.branch_id, v.id, pid, waiver, waiver === "purchase" ? 150_000 : null, w.FO.staffId, key()])).rows[0].id;
      });
      return { id, invoiceId };
    };
    const gift = await visit("free_work", true);
    const bought = await visit("purchase", false);
    let tester = "";
    await direct(async (q) => {
      const stock = (await q(`insert into stock_items (tenant_id, catalog_item_id, unit, created_by, updated_by) values ($1, $2, 'ml', $3, $3) returning id`, [w.A.tenantId, cream, w.OWN.staffId])).rows[0].id;
      tester = (await q(`insert into stock_samples (tenant_id, branch_id, item_id, batch_id, depot_id, quantity, used_by, command_key, recorded_by, recorded_as)
        values ($1, $2, $3, uuid_generate_v7(), uuid_generate_v7(), 0.5, $4, $5, $4, 'pharmacist') returning id`, [w.A.tenantId, w.A.b1, stock, w.FO.staffId, key()])).rows[0].id;
    });
    const rows = await w.as(w.FIN, (db) => freeList(db, m));
    expect(rows.length).toBe(before.length + 4); // the two gifts themselves, the fee and the tester
    expect(rows.find((r) => r.id === gift.id)).toMatchObject({ item: "Biaya konsultasi", reason: "hadiah", quantity: 1, invoice_id: gift.invoiceId, cost: null });
    expect(rows.some((r) => r.id === bought.id)).toBe(false);
    expect(rows.find((r) => r.id === tester)).toMatchObject({ item: "Item TL-CR", reason: "sampel", quantity: 0.5, unit: "ml", price: null, invoice_id: null });
    expect(freeClass("sampel")).toBe("gift");
    const page = renderToStaticMarkup(createElement(FreeGiven, { rows, period: m }));
    expect(page).toContain("Item TL-CR 0,5 ml");
    expect(page).toContain("Tester atau sampel");
    expect(await w.as(BOWN, (db) => freeList(db, m))).toEqual([]);
  });
  it("stays on the page of a month under PKP after the clinic left, and is not there for a month without", async () => {
    const m = dayAt().slice(0, 7), rows = await w.as(w.FIN, (db) => freeList(db, m));
    const page = (p: string) => w.as(w.FIN, (db) => freeIn(db, p));
    expect(await page(m)).toEqual(rows);
    // the clinic left just now: the profile says no PKP, the history says it was one
    for (const [t, g] of [["tenants", "tenants_tax_guard"], ["tax_profile_changes", "tax_profile_changes_guard"]]) await w.h.admin.query(`alter table ${t} disable trigger ${g}`);
    const left = (await w.h.admin.query(`insert into tax_profile_changes (tenant_id, npwp, is_pkp, reason, command_key, changed_by, changed_as) values ($1, '012345678901234', false, 'Berhenti PKP', $2, $3, 'owner') returning id`,
      [w.A.tenantId, key(), w.OWN.staffId])).rows[0].id;
    const was = (await w.h.admin.query(`select pkp_effective_from::text f from tenants where id = $1`, [w.A.tenantId])).rows[0].f;
    await w.h.admin.query(`update tenants set is_pkp = false, pkp_effective_from = null where id = $1`, [w.A.tenantId]);
    try {
      expect(await page(m)).toEqual(rows);
      expect(await page("2020-01")).toBeNull();
    } finally {
      await w.h.admin.query(`delete from tax_profile_changes where id = $1`, [left]);
      await w.h.admin.query("alter table tax_profile_changes enable always trigger tax_profile_changes_guard");
      await w.h.admin.query(`update tenants set is_pkp = true, pkp_effective_from = $2 where id = $1`, [w.A.tenantId, was]);
      await w.h.admin.query("alter table tenants enable always trigger tenants_tax_guard");
    }
  });
});

describe("T5: turnover of last year", () => {
  it("adds the bills of last year, apart from this year", async () => {
    const { invoiceId } = await bill([{ itemId: cream, quantity: 1 }], 222_000);
    const now = await w.as(w.FIN, getTaxProfile);
    await direct(async (q) => { await q(`update invoices set issued_at = issued_at - interval '1 year' where id = $1`, [invoiceId]); });
    const then = await w.as(w.FIN, getTaxProfile);
    expect([Number(now.turnover_last_year), Number(then.turnover_last_year)]).toEqual([0, 222_000]);
    expect(Number(now.turnover_year) - Number(then.turnover_year)).toBe(222_000);
    expect(Number((await w.as(BOWN, getTaxProfile)).turnover_last_year)).toBe(0);
  });
});

describe("T10: age of the balances", () => {
  it("splits what is left by the day it came in, the oldest used first; only the owner gets names", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Saldo Lama");
    for (const [n, back] of [[300_000, "3 years"], [200_000, "18 months"], [100_000, "0 days"]] as const) {
      await w.as(w.FO, (db) => topUpBalance(db, key(), pid, w.A.b1, cash(n) as never));
      await direct(async (q) => { await q(`update balance_entries set created_at = created_at - $2::interval where seq = (select max(seq) from balance_entries where tenant_id = $1)`, [w.A.tenantId, back]); });
    }
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: cream, quantity: 1 }]));
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "balance", amount: 222_000 }] as never));
    const a = await w.as(w.OWN, balanceAge);
    expect(a.ages.map((x) => [x.age, Number(x.amount), Number(x.patients)])).toEqual([["y0", 100_000, 1], ["y1", 200_000, 1], ["y2", 78_000, 1]]);
    expect(Number(a.total)).toBe(378_000);
    expect(a.old_patients).toMatchObject([{ patient_id: pid, name: "Pasien Saldo Lama", amount: 278_000 }]);
    expect((await w.as(w.FIN, balanceAge)).old_patients).toBeNull();
    expect(await w.as(BOWN, balanceAge)).toMatchObject({ total: 0, old_patients: [] });
    expect(await code(w.as(w.FO, balanceAge))).toBe("ERR_FORBIDDEN");
  });
});

describe("question 53: debts written off in a year", () => {
  it("names debtor, address, limit and unpaid amount, says what is missing, and hides a patient from the auditor", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Menunggak");
    const visit = await w.visit(pid, w.A.b1);
    await direct(async (q) => {
      const { rows: [r] } = await q(`insert into receivables (tenant_id, branch_id, patient_id, visit_id, amount, written_off_amount, state, command_key, created_by, created_as)
        values ($1, $2, $3, $5, 60000000, 60000000, 'written_off', 'uji-piutang-1', $4, 'fo_cashier') returning id`, [w.A.tenantId, w.A.b1, pid, w.FO.staffId, visit]);
      await q(`insert into write_offs (tenant_id, branch_id, receivable_id, amount, reason, approval_id, owner_self, requested_by, approved_by, command_key)
        values ($1, $2, $3, 60000000, 'Tidak dapat dihubungi', gen_random_uuid(), true, $4, $4, 'uji-hapus-0001')`, [w.A.tenantId, w.A.b1, r.id, w.OWN.staffId]);
    });
    const year = Number(dayAt().slice(0, 4));
    const [d] = await w.as(w.FIN, (db) => badDebts(db, year));
    expect(d).toMatchObject({ kind: "patient", name: "Pasien Menunggak", address: null, npwp: null, limit: 60_000_000, unpaid: 60_000_000 });
    expect(missingOf(d)).toEqual(["alamat", "NPWP"]);
    expect(missingOf({ ...d, unpaid: 50_000_000, address: "Jl. A" })).toEqual([]);
    const [x] = await w.as(AUD, (db) => badDebts(db, year));
    expect(x).toMatchObject({ name: null, address: null, unpaid: 60_000_000 });
    expect(missingOf(x, true)).toEqual(["NPWP"]);
    expect(await w.as(w.FIN, (db) => badDebts(db, year - 1))).toEqual([]);
    expect(await w.as(BOWN, (db) => badDebts(db, year))).toEqual([]);
    for (const p of [w.FO, w.MGR, ADM]) expect(await code(w.as(p, (db) => badDebts(db, year)))).toBe("ERR_FORBIDDEN");
  });
});

describe("question 49: the written agreement for a deduction", () => {
  it("is recorded once by who manages the person, can be withdrawn, and history stays", async () => {
    const nurse = (await w.person(w.A, "nurse", w.A.b1)).staffId;
    await w.as(w.OWN, (db) => setEmployment(db, key(), nurse, "permanent", dayAt(-30)));
    expect(await w.as(w.FIN, (db) => withoutAgreement(db, [nurse, w.FO.staffId], dayAt()))).toEqual({ employees: [nurse], missing: [nurse] });
    const k = key();
    const id = await w.as(ADM, (db) => setDeduction(db, k, nurse, "agreed", dayAt(-10)));
    expect(await w.as(ADM, (db) => setDeduction(db, k, nurse, "agreed", dayAt(-10)))).toBe(id);
    expect(await code(w.as(ADM, (db) => setDeduction(db, k, nurse, "withdrawn", dayAt(-10))))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    expect(await w.as(w.FIN, (db) => withoutAgreement(db, [nurse], dayAt()))).toEqual({ employees: [nurse], missing: [] });
    await w.as(w.OWN, (db) => setDeduction(db, key(), nurse, "withdrawn", dayAt()));
    expect((await w.as(w.OWN, (db) => deductionOf(db, nurse))).map((x) => x.state)).toEqual(["withdrawn", "agreed"]);
    expect((await w.as(w.FIN, (db) => withoutAgreement(db, [nurse], dayAt()))).missing).toEqual([nurse]);
    await expect(w.h.admin.query(`delete from staff_deduction_agreements`)).rejects.toThrow(/insert-only/);
  });
  it("refuses other roles, a later date, a person above the writer and another clinic", async () => {
    const set = (p: P, staff: string, on = dayAt()) => code(w.as(p, (db) => setDeduction(db, key(), staff, "agreed", on)));
    for (const p of [w.FIN, w.MGR, w.FO, AUD]) expect(await set(p, w.FO.staffId)).toBe("ERR_FORBIDDEN");
    expect(await set(ADM, w.OWN.staffId)).toBe("ERR_FORBIDDEN");
    expect(await set(w.OWN, w.FO.staffId, dayAt(2))).toBe("ERR_INVALID_INPUT");
    expect(await set(BOWN, w.FO.staffId)).toBe("ERR_NOT_FOUND");
    expect(await w.as(BOWN, (db) => deductionOf(db, w.FO.staffId))).toEqual([]);
  });
});

describe("T2: the proposal for a tax category", () => {
  it("proposes taxable for all but leaves a package to its contents; both views only where a doctor or a nurse works", () => {
    expect([taxSuggestion("product").category, taxSuggestion("service", "facial").category, taxSuggestion("service", "toxin").category, taxSuggestion("package").category]).toEqual(["taxable_goods", "taxable_service", "taxable_service", null]);
    expect(["facial", "body_treatment", ""].map((c) => taxSuggestion("service", c).views)).toEqual([undefined, undefined, undefined]);
    expect(["toxin", "laser_ablative", "consultation"].every((c) => taxSuggestion("service", c).views?.length === 2)).toBe(true);
  });
  it("keeps who answers for an exempt item behind its basis", () => {
    const b = joinBasis("Pelayanan medis oleh tenaga kesehatan, PP 49/2022 Pasal 11.", " Rina, Finance ");
    expect(b).toBe("Pelayanan medis oleh tenaga kesehatan, PP 49/2022 Pasal 11. Penanggung jawab: Rina, Finance");
    expect(splitBasis(b)).toEqual({ text: "Pelayanan medis oleh tenaga kesehatan, PP 49/2022 Pasal 11", by: "Rina, Finance" });
    expect(splitBasis("Jasa medis")).toEqual({ text: "Jasa medis", by: "" });
    expect(joinBasis("Jasa medis", "")).toBe("Jasa medis");
  });
});
