// q-market-5 and q-market-7 (0342): the voucher of one patient (limits when given and when used, family, one use, no medicine, no other discount) and "Diajak oleh"
// (one level, the tick, a thank-you only after the friend paid a visit). Refusals of role, branch and clinic, double submit. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { createLead } from "../../src/modules/crm/leads/leads";
import { recordReferral, referralCounts, referralOf } from "../../src/modules/crm/referrals/referrals";
import { saveItem } from "../../src/modules/inventory/stock";
import { promoOffers, takeOffPromo } from "../../src/modules/promo/offers";
import { createPromoCode, listPromoCodes, setPromoCode, versionPromoCode } from "../../src/modules/promo/promo";
import { giveVoucher, type NewVoucher, patientVouchers, voucherTerms, voucherText, withdrawVoucher } from "../../src/modules/promo/vouchers";
import { dayAt, key, type P, packageWorld, why } from "../packages/package-world";

let w: Awaited<ReturnType<typeof packageWorld>>;
let MK: P, CS: P, RO: P;
let serum: string, drug: string;

async function product(c: string, name: string, price: number) {
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "product", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: price } as never, "Produk"));
  await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: v.itemId, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  return v.itemId;
}
const patient = () => w.patient(w.A, w.A.b1);
const give = (by: P, pid: string, o: Partial<NewVoucher> = {}, k = key()) => w.as(by, (db) => giveVoucher(db, k, pid, { amount: 100_000, reason: "maaf", validTo: dayAt(30), ...o }));
const list = (by: P, pid: string) => w.as(by, (db) => patientVouchers(db, pid)).then((d) => d!);
async function bill(pid: string | null, code?: string, o: { item?: string; by?: P; extra?: object } = {}) {
  const by = o.by ?? w.FO;
  const { invoiceId } = await w.as(by, (db) => openKasirInvoice(db, key(), pid ? { patientId: pid } : { counter: true }));
  await w.as(by, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: o.item ?? serum, quantity: 1, ...(code ? { promoCode: code } : {}), ...o.extra }] as never));
  return invoiceId;
}
const lineOf = async (inv: string) => (await w.h.admin.query(`select * from invoice_lines where invoice_id = $1`, [inv])).rows[0];
const pay = (inv: string, amount: number) => w.as(w.FO, (db) => receivePayment(db, key(), inv, [{ method: "cash", amount, cashTendered: amount }]));
const refer = (by: P, pid: string, inviter: string | null, mayKnow = false, k = key()) => w.as(by, (db) => recordReferral(db, k, { patientId: pid }, { inviterId: inviter, mayKnow }));
const V = "ERR_VERSION_CONFLICT:";
const merge = async (survivor: string, twin: string) => w.as(RO, (db) => mergePatients(db, key(), survivor, twin, "Dua catatan orang yang sama"));
/** The patient came and paid for a visit. */
async function paidVisit(pid: string) {
  const v = await w.visit(pid, w.A.b1);
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum, quantity: 1 }]));
  await pay(invoiceId, 1_000_000);
}

beforeAll(async () => {
  w = await packageWorld();
  MK = await w.person(w.A, "marketing");
  CS = await w.person(w.A, "central_cs");
  RO = await w.person(w.A, "records_officer", w.A.b1);
  serum = await product("VCR-SRM", "Serum Voucher", 1_000_000);
  drug = await product("VCR-OBT", "Krim Resep Voucher", 700_000);
  await w.h.admin.query(`update stock_items set registration_no = 'DBL1234567890A1' where catalog_item_id = $1`, [drug]);
}, 300_000);
afterAll(() => w?.close());

describe("Beri Voucher", () => {
  it("the cashier sees it by itself; it takes its amount off once and comes back when the code is taken off", async () => {
    const pid = await patient(), other = await patient();
    const v = await give(w.OWN, pid, { amount: 150_000 });
    expect(v.code).toMatch(/^VCR-[0-9A-F]{8}$/);
    const offer = (await w.as(w.FO, (db) => promoOffers(db, w.A.b1, pid))).find((o) => o.code === v.code)!;
    expect(offer).toMatchObject({ voucher: true, left: 1, refusal: null });
    expect(offer.item_ids).toContain(serum);
    expect(offer.item_ids).not.toContain(drug);
    for (const p of [other, null]) expect((await w.as(w.FO, (db) => promoOffers(db, w.A.b1, p))).some((o) => o.voucher)).toBe(false);
    const inv = await bill(pid, v.code);
    expect(await lineOf(inv)).toMatchObject({ discount: "150000", discount_kind: "promo", line_total: "850000" });
    expect((await list(w.FO, pid)).vouchers[0].state).toBe("used");
    expect(await why(bill(pid, v.code))).toBe(`${V}promo_exhausted`);
    await w.as(w.FO, async (db) => takeOffPromo(db, key(), (await lineOf(inv)).id));
    expect((await list(w.FO, pid)).vouchers[0].state).toBe("active");
  });
  it("nothing is booked when it is given", async () => {
    const count = async () => (await w.h.admin.query(`select (select count(*) from journal_entries)::int + (select count(*) from balance_entries)::int as n`)).rows[0].n;
    const before = await count();
    await give(w.OWN, await patient());
    expect(await count()).toBe(before);
  });
  it("only this patient, or the guardian and child already written down", async () => {
    const parent = await patient(), child = await patient(), stranger = await patient();
    await w.h.admin.query(`insert into guardians (tenant_id, patient_id, guardian_name, relation, guardian_patient_id) values ($1, $2, 'Ibu Uji', 'ibu', $3)`, [w.A.tenantId, child, parent]);
    const v = await give(w.OWN, parent);
    expect(await why(bill(stranger, v.code))).toBe(`${V}voucher_patient`);
    expect(await why(bill(null, v.code))).toBe(`${V}voucher_patient`);
    expect((await w.as(w.FO, (db) => promoOffers(db, w.A.b1, child))).some((o) => o.code === v.code)).toBe(true);
    expect(Number((await lineOf(await bill(child, v.code))).discount)).toBe(100_000);
  });
  it("not on a medicine, not with a manual discount, not below its minimum, not after its last day", async () => {
    const pid = await patient();
    const v = await give(w.OWN, pid, { minSpend: 2_000_000 });
    expect(await why(bill(pid, v.code, { item: drug }))).toBe(`${V}voucher_medicine`);
    expect(await why(bill(pid, v.code, { extra: { discount: 1_000, discountReason: "lain", discountNote: "Uji saja" } }))).not.toBe("ok");
    expect(await why(bill(pid, v.code))).toBe(`${V}promo_min_spend`);
    const last = await give(w.OWN, pid, { validTo: dayAt() });
    await w.h.admin.query(`alter table promo_code_versions disable trigger promo_code_versions_guard`);
    await w.h.admin.query(`update promo_code_versions set valid_from = valid_from - 9, valid_to = valid_to - 1 where promo_id = $1`, [last.voucher_id]);
    await w.h.admin.query(`alter table promo_code_versions enable always trigger promo_code_versions_guard`);
    expect(await why(bill(pid, last.code))).toBe(`${V}promo_outside_period`);
    expect((await list(w.OWN, pid)).vouchers.find((x) => x.code === last.code)!.state).toBe("expired");
  });
  it("a manager gives within SET-12, at the own branch, and it never takes off more than 10% of the line", async () => {
    const pid = await patient();
    expect((await list(w.MGR, pid)).limit).toEqual({ rupiah: 500_000, percent: 10 });
    expect(await why(give(w.MGR, pid, { amount: 500_001 }))).toBe("ERR_FORBIDDEN:voucher_limit");
    const v = await give(w.MGR, pid, { amount: 500_000, branchIds: [w.A.b2] });
    expect(Number((await lineOf(await bill(pid, v.code))).discount)).toBe(100_000);
    const x = (await list(w.MGR, pid)).vouchers[0];
    expect(x.branches).toHaveLength(1);
    expect(voucherTerms(x)[0]).toBe("Potongan Rp500.000, paling banyak 10% dari harga");
    expect(voucherText("Klinik Uji", x)).toContain(`Kode: ${v.code}`);
    const o = await give(w.MGR, pid);
    expect(await why(bill(pid, o.code, { by: w.FO2 }))).toBe(`${V}promo_branch`);
    // the owner is not held by the limit
    expect(Number((await lineOf(await bill(pid, (await give(w.OWN, pid, { amount: 600_000 })).code))).discount)).toBe(600_000);
  });
  it("the same press twice gives one; the fields are checked", async () => {
    const pid = await patient(), k = key();
    const a = await give(w.OWN, pid, {}, k);
    expect((await give(w.OWN, pid, {}, k)).voucher_id).toBe(a.voucher_id);
    expect((await list(w.OWN, pid)).vouchers).toHaveLength(1);
    for (const o of [{ amount: 0 }, { validTo: dayAt(-1) }, { validTo: dayAt(400) }, { reason: "lain" as const }, { reason: "ajak_teman" as const }, { validTo: "2026-02-31" }])
      expect(await why(give(w.OWN, pid, o)), JSON.stringify(o)).toMatch(/^ERR_INVALID_INPUT/);
  });
  it("taken back while unused; a manager does not take back the owner's", async () => {
    const pid = await patient();
    const v = await give(w.OWN, pid), m = await give(w.MGR, pid);
    const back = (by: P, id: string) => w.as(by, (db) => withdrawVoucher(db, id));
    expect(await why(back(w.MGR, v.voucher_id))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    expect(await why(back(w.FO, m.voucher_id))).toMatch(/^ERR_FORBIDDEN/);
    await back(w.MGR, m.voucher_id);
    await back(w.MGR, m.voucher_id);
    expect(await why(bill(pid, m.code))).toBe(`${V}promo_inactive`);
    await bill(pid, v.code);
    expect(await why(back(w.OWN, v.voucher_id))).toBe(`${V}voucher_used`);
  });
  it("who may give and read; another clinic finds nothing", async () => {
    const pid = await patient();
    const v = await give(w.OWN, pid);
    for (const p of [w.FO, w.FIN, w.AU, w.BC, w.DOC, MK, CS]) expect(await why(give(p, pid)), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [w.BC, w.DOC, MK, CS]) expect(await why(list(p, pid)), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [w.FO, w.FIN, w.AU]) expect((await list(p, pid)).can_give).toBe(false);
    expect(await why(give(w.BOWN, pid))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(list(w.BOWN, pid))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(w.as(w.BOWN, (db) => withdrawVoucher(db, v.voucher_id)))).toMatch(/^ERR_NOT_FOUND/);
  });
  it("marketing neither sees nor changes it, and nobody makes a shared code that looks like one", async () => {
    const v = await give(w.OWN, await patient());
    expect(JSON.stringify(await w.as(MK, (db) => listPromoCodes(db)))).not.toContain(v.code);
    expect((await w.as(MK, (db) => db.query(`select 1 from promo_codes where id = $1`, [v.voucher_id]))).rowCount).toBe(0);
    expect(await why(w.as(MK, (db) => setPromoCode(db, key(), v.voucher_id, { quota: 5 })))).toMatch(/^ERR_/);
    const terms = { validFrom: dayAt(), validTo: dayAt(5), discountKind: "percent" as const, discountValue: 10, itemIds: [serum] };
    expect(await why(w.as(MK, (db) => versionPromoCode(db, key(), v.voucher_id, terms)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(w.as(MK, (db) => createPromoCode(db, key(), "VCR-LEBARAN", 5, terms)))).toBe("ERR_INVALID_INPUT:promo_code_reserved");
  });
});

describe("Diajak oleh", () => {
  it("written down once, changed before the first paid visit, taken off; never oneself", async () => {
    const a = await patient(), b = await patient(), c = await patient(), k = key();
    const r = await refer(w.FO, c, a, false, k);
    expect((await refer(w.FO, c, a, false, k)).referralId).toBe(r.referralId);
    expect(await w.as(CS, (db) => referralOf(db, { patientId: c }))).toMatchObject({ inviter_id: a, may_know: false });
    expect(await why(refer(w.FO, c, c))).toBe("ERR_INVALID_INPUT:referral_self");
    await refer(w.MGR, c, b);
    expect((await w.as(w.FO, (db) => referralOf(db, { patientId: c })))!.inviter_id).toBe(b);
    expect((await w.h.admin.query(`select count(*)::int n from patient_referrals where patient_id = $1`, [c])).rows[0].n).toBe(2);
    await refer(w.FO, c, null);
    expect(await w.as(w.FO, (db) => referralOf(db, { patientId: c }))).toBeNull();
    await paidVisit(c);
    expect(await why(refer(w.FO, c, a))).toBe(`${V}referral_not_new`);
  });
  it("a thank-you only with the tick and after a paid visit, once", async () => {
    const inviter = await patient(), friend = await patient();
    const { referralId } = await refer(w.FO, friend, inviter, false);
    const thank = (id = referralId!) => give(w.MGR, inviter, { reason: "ajak_teman", referralId: id });
    await paidVisit(friend);
    expect((await list(w.MGR, inviter)).friends).toEqual([]);
    expect(await why(thank())).toBe(`${V}referral_not_ready`);
    const again = await refer(w.FO, friend, inviter, true); // the friend agreed at the visit
    expect((await list(w.MGR, inviter)).friends).toEqual([expect.objectContaining({ referral_id: again.referralId })]);
    expect((await list(w.FO, inviter)).friends).toEqual([]);
    expect(await why(give(w.OWN, friend, { reason: "ajak_teman", referralId: again.referralId! }))).toMatch(/^ERR_NOT_FOUND/); // not the inviter
    await thank(again.referralId!);
    expect(await why(thank(again.referralId!))).toBe(`${V}referral_thanked`);
    expect((await list(w.MGR, inviter)).friends).toEqual([]);
    expect(await why(refer(w.FO, friend, inviter, false))).toBe(`${V}referral_thanked`);
  });
  it("one friend, one thank-you: written on the lead and on the patient, and after two records became one", async () => {
    const inviter = await patient(), friend = await patient(), twin = await patient();
    const { leadId } = await w.as(CS, (db) => createLead(db, key(), { source: "referral", contactPhone: `+62813${String(Date.now()).slice(-8)}` }));
    await w.h.admin.query(`alter table leads disable trigger user`);
    await w.h.admin.query(`update leads set patient_id = $2 where id = $1`, [leadId, friend]);
    await w.h.admin.query(`alter table leads enable always trigger all`).catch(() => w.h.admin.query(`alter table leads enable trigger user`));
    await refer(w.FO, friend, inviter, true);
    expect((await w.as(CS, (db) => referralOf(db, { leadId })))!.inviter_id).toBe(inviter); // the lead says it too
    await w.as(CS, (db) => recordReferral(db, key(), { leadId }, { inviterId: inviter, mayKnow: true }));
    const active = async () => (await w.h.admin.query(`select id from patient_referrals where inviter_id = $1 and state = 'active' order by id`, [inviter])).rows.map((r) => r.id as string);
    expect(await active()).toHaveLength(1);
    await refer(w.FO, twin, inviter, true);
    const ids = await active();
    expect(ids).toHaveLength(2);
    await merge(friend, twin);
    await paidVisit(friend);
    expect((await list(w.MGR, inviter)).friends).toHaveLength(1);
    await give(w.MGR, inviter, { reason: "ajak_teman", referralId: ids[0] });
    expect(await why(give(w.OWN, inviter, { reason: "ajak_teman", referralId: ids[1] }))).toBe(`${V}referral_thanked`);
    expect((await list(w.MGR, inviter)).friends).toEqual([]);
    expect(await why(refer(w.FO, friend, null))).toBe(`${V}referral_thanked`);
  });
  it("inviter and friend turn out to be one person: no thank-you, no count", async () => {
    const a = await patient(), b = await patient();
    const before = (await w.as(MK, (db) => referralCounts(db, { from: dayAt(), to: dayAt(), branchId: null })))!;
    const { referralId } = await refer(w.FO, b, a, true);
    await merge(a, b);
    await paidVisit(a);
    expect((await list(w.MGR, a)).friends).toEqual([]);
    expect(await why(give(w.OWN, a, { reason: "ajak_teman", referralId: referralId! }))).toMatch(/^ERR_NOT_FOUND/);
    expect(await w.as(MK, (db) => referralCounts(db, { from: dayAt(), to: dayAt(), branchId: null }))).toEqual(before);
  });
  it("on a lead with the source Rujukan only, for those who work it", async () => {
    const inviter = await patient();
    const lead = (source: "referral" | "instagram") => w.as(CS, (db) => createLead(db, key(), { source, contactPhone: `+62812${String(Date.now()).slice(-8)}` })).then((x) => x.leadId);
    const l = await lead("referral");
    const on = (p: P, leadId: string) => w.as(p, (db) => recordReferral(db, key(), { leadId }, { inviterId: inviter, mayKnow: true }));
    await on(CS, l);
    expect((await w.as(CS, (db) => referralOf(db, { leadId: l })))!.inviter_id).toBe(inviter);
    expect(await why(on(CS, await lead("instagram")))).toBe("ERR_INVALID_INPUT:referral_source");
    expect(await why(on(w.FO, l))).toMatch(/^ERR_NOT_FOUND/);
  });
  it("the report counts without names; other roles and clinics get nothing", async () => {
    const f = { from: dayAt(), to: dayAt(), branchId: null };
    const r = (await w.as(MK, (db) => referralCounts(db, f)))!;
    expect(Object.keys(r).sort()).toEqual(["brought", "paid"]);
    expect(r).toEqual({ brought: 2, paid: 1 }); // the friend, and the lead without a patient
    expect(await w.as(w.BOWN, (db) => referralCounts(db, f))).toEqual({ brought: 0, paid: 0 });
    for (const p of [w.FO, w.BC, w.DOC]) expect(await why(w.as(p, (db) => referralCounts(db, f)))).toMatch(/^ERR_FORBIDDEN/);
    const c = await patient();
    for (const p of [w.BC, w.DOC, MK, w.FIN]) expect(await why(refer(p, c, null))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(refer(w.BOWN, c, null))).toMatch(/^ERR_NOT_FOUND/);
    const theirs = await w.patient(w.B, w.B.b1);
    expect(await why(refer(w.FO, c, theirs))).toMatch(/^ERR_NOT_FOUND/);
  });
});
