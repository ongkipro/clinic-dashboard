// "Dioles atau diminum?" (0557, AU-clinical-1): a cosmetic is always for external use, every other product is answered by the doctor or, where the doctor did not, by
// the pharmacist; without an answer nothing is signed and no label is printed. MIG-2: synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { labelBlocks, labelText } from "../../src/app/(app)/apotek/label-text";
import { addPrescriptionItem, createPrescription, getDispensing, getPrescription, handOver, prepareDispensing, printLabel, rxUses, setDispensingUse, setPrescriptionItemUse, signPrescription } from "../../src/modules/pharmacy/pharmacy";
import { prescriptionCopy } from "../../src/modules/pharmacy/copy";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { setProfile } from "../../src/modules/inventory/groups";
import { fillPrescription, rxPresets } from "../../src/modules/pharmacy/presets";
import { queuedBeforeGate } from "../support/product-gate";
import { stepUpForTests } from "../support/step-up";
import { type Clinic, clinic, key, type Person, type Product, why } from "./clinic";

let c: Clinic; let o: Clinic; let DOC2: Person; let PH2: Person; let tretinoin: Product; let tablet: Product; let sun: Product; let toner: Product;
const HEAD = { clinic: "PT Uji", branch: "WH1", address: null, timezone: "Asia/Jakarta", pharmacist: "Apt. Uji" };
const BOX = "OBAT LUAR, TIDAK UNTUK DIMINUM";
const label = async (id: string, p = c.PH) => labelBlocks(labelText(await c.as(p, (db) => getDispensing(db, id)), HEAD), "76").body.map((b) => b.text);
const rxOn = async (v: string) => (await c.as(c.DOC, (db) => createPrescription(db, key(), v))).prescriptionId;
const add = (rx: string, p: Product, more: object) => c.as(c.DOC, (db) => addPrescriptionItem(db, key(), rx, { catalogVersionId: p.version, quantity: "1", signa: "Tipis, malam hari", ...more }));
const sign = (rx: string) => c.as(c.DOC, (db) => signPrescription(db, key(), rx, stepUpForTests()));
const waiting = async (v: string, p: Product) => (await c.q(`select id from dispensings where visit_id = $1 and stock_item_id = $2`, [v, p.stock]))[0].id as string;
/** A line as it was written before 0557: the box was empty, nobody asked. */
const old = (rx: string) => c.q(`alter table prescription_items disable trigger all; alter table dispensings disable trigger all;
  update prescription_items set external_use = false, use_answered = false where prescription_id = '${rx}';
  update dispensings set external_use = false, use_answered = false where prescription_item_id in (select id from prescription_items where prescription_id = '${rx}');
  alter table prescription_items enable always trigger prescription_items_guard; alter table dispensings enable always trigger dispensings_guard;
  alter table prescription_items enable trigger all; alter table dispensings enable trigger all`);

beforeAll(async () => {
  c = await clinic("PT Obat Luar"); o = await clinic("PT Lain", c);
  DOC2 = await c.person("doctor"); PH2 = await c.person("pharmacist", c.t.b2);
  tretinoin = await c.product("Krim Tretinoin", 90_000, "DKL1234567890A1"); tablet = await c.product("Tablet Uji", 20_000, "DKL1234567891A1");
  sun = await c.product("Tabir Surya", 60_000, "BPOM NA18210100021"); toner = await c.product("Toner Racik", 30_000);
  await c.as(c.PH, (db) => setProfile(db, key(), toner.stock, { group: "cosmetic" }));
}, 300_000);
afterAll(async () => { await c?.close(); });

describe("on the prescription", () => {
  it("a line without an answer is refused; a cosmetic needs none and cannot be made one to swallow", async () => {
    const { v } = await c.visit();
    const rx = await rxOn(v);
    expect(await why(add(rx, tretinoin, {}))).toBe("ERR_INVALID_INPUT:use_required");
    await add(rx, sun, {}); await add(rx, toner, { externalUse: false }); await add(rx, tablet, { externalUse: false });
    const items = (await c.as(c.DOC, (db) => getPrescription(db, rx))).items;
    expect(items.map((i) => [i.item.name, i.external_use, i.use_open])).toEqual([["Tabir Surya", true, false], ["Toner Racik", true, false], ["Tablet Uji", false, false]]);
    expect(await why(c.as(c.DOC, (db) => setPrescriptionItemUse(db, key(), rx, items[0].id, false)))).toBe("ERR_INVALID_INPUT:use_cosmetic");
    await sign(rx);
    expect(await label(await waiting(v, sun))).toContain(BOX);
    expect(await label(await waiting(v, toner))).toContain(BOX);
    expect(await label(await waiting(v, tablet))).not.toContain(BOX);
    expect((await c.as(c.PH, async (db) => printLabel(db, key(), await waiting(v, sun)))).kind).toBe("external_use");
  });

  it("a cream answered as applied has the box on its label; the last answer is only a proposal", async () => {
    expect((await c.as(c.DOC, rxUses))[tretinoin.version]).toEqual({ cosmetic: false, last: null });
    const { v } = await c.visit();
    const rx = await rxOn(v);
    await add(rx, tretinoin, { externalUse: true }); await sign(rx);
    expect(await label(await waiting(v, tretinoin))).toContain(BOX);
    const uses = await c.as(c.DOC, rxUses);
    expect([uses[tretinoin.version], uses[tablet.version], uses[sun.version].cosmetic, uses[toner.version].cosmetic]).toEqual([{ cosmetic: false, last: true }, { cosmetic: false, last: false }, true, true]);
    for (const p of [c.PH, c.FO, c.OWN]) expect(await why(c.as(p, rxUses))).toMatch(/^ERR_FORBIDDEN/);
    expect(Object.keys(await c.as(o.DOC, rxUses))).toEqual([]);
  });

  it("a copied line is answered again before signing: by the prescriber only, and a repeated press writes once", async () => {
    const x = await c.visit("Pasien Salin");
    const first = await rxOn(x.v);
    await add(first, tretinoin, { externalUse: true }); await add(first, sun, {}); await sign(first);
    await c.q(`alter table visits disable trigger user; update visits set closed_at = clock_timestamp(), closed_by = '${c.FO.staffId}' where id = '${x.v}'; alter table visits enable trigger user`);
    const v2 = (await c.q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [c.t.tenantId, c.t.b1, x.pid, c.FO.staffId]))[0].id as string;
    const { openExam } = await import("../../src/modules/clinical/exam/exam");
    await c.as(c.DOC, (db) => openExam(db, key(), v2));
    const rx = await rxOn(v2);
    const last = (await c.as(c.DOC, (db) => rxPresets(db, v2))).last!;
    expect(await c.as(c.DOC, (db) => fillPrescription(db, key(), rx, { last: last.id }))).toMatchObject({ added: ["Krim Tretinoin", "Tabir Surya"], open: 1 });
    const [cream, block] = (await c.as(c.DOC, (db) => getPrescription(db, rx))).items;
    expect([cream.external_use, cream.use_open, block.external_use, block.use_open]).toEqual([false, true, true, false]);
    expect(await why(sign(rx))).toBe("ERR_INVALID_INPUT:use_required");
    expect(await why(c.as(DOC2, (db) => setPrescriptionItemUse(db, key(), rx, cream.id, true)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(c.as(c.PH, (db) => setPrescriptionItemUse(db, key(), rx, cream.id, true)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(c.as(o.DOC, (db) => setPrescriptionItemUse(db, key(), rx, cream.id, true)))).toMatch(/^ERR_NOT_FOUND/);
    const k = key();
    expect((await c.as(c.DOC, (db) => setPrescriptionItemUse(db, k, rx, cream.id, true))).replayed).toBe(false);
    expect((await c.as(c.DOC, (db) => setPrescriptionItemUse(db, k, rx, cream.id, true))).replayed).toBe(true);
    await sign(rx);
    expect(await label(await waiting(v2, tretinoin))).toContain(BOX);
    expect(await why(c.as(c.DOC, (db) => setPrescriptionItemUse(db, key(), rx, cream.id, false)))).toMatch(/^ERR_VERSION_CONFLICT/);
    expect(await why(c.as(c.PH, async (db) => setDispensingUse(db, key(), await waiting(v2, tretinoin), false)))).toBe("ERR_FORBIDDEN:use_by_doctor");
    expect(await why(c.q(`update prescription_items set external_use = false where id = $1`, [cream.id]))).toMatch(/^raw:42501/);
  });
});

describe("in the pharmacy", () => {
  it("signed before the question: a cosmetic gets the right label at once, the signed line stays; a medicine waits for the pharmacist", async () => {
    const { v } = await c.visit();
    const rx = await rxOn(v);
    await add(rx, sun, {}); await add(rx, tretinoin, { externalUse: true }); await sign(rx); await old(rx);
    const [block, cream] = [await waiting(v, sun), await waiting(v, tretinoin)];
    expect(await label(block)).toContain(BOX);
    expect((await c.as(c.PH, (db) => prescriptionCopy(db, block))).items.map((i) => [i.external_use, i.cosmetic])).toEqual([[false, true], [false, false]]);
    // no preset and no old empty box as "diminum"
    expect(await c.as(c.PH, (db) => getDispensing(db, cream))).toMatchObject({ external_use: false, use_open: true, use_own: false });
    expect(await why(c.as(c.PH, (db) => printLabel(db, key(), cream)))).toBe("ERR_INVALID_INPUT:use_required");
    for (const p of [c.DOC, c.FO, c.OWN]) expect(await why(c.as(p, (db) => setDispensingUse(db, key(), cream, true)))).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [PH2, o.PH]) expect(await why(c.as(p, (db) => setDispensingUse(db, key(), cream, true)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(c.as(c.PH, (db) => setDispensingUse(db, key(), block, false)))).toBe("ERR_INVALID_INPUT:use_cosmetic");
    // a wrong press is corrected, and the label printed in between is known to be the old one
    await c.as(c.PH, (db) => setDispensingUse(db, key(), cream, false));
    expect((await c.as(c.PH, (db) => printLabel(db, key(), cream))).kind).toBe("internal");
    const k = key();
    expect((await c.as(c.PH, (db) => setDispensingUse(db, k, cream, true))).replayed).toBe(false);
    expect((await c.as(c.PH, (db) => setDispensingUse(db, k, cream, true))).replayed).toBe(true);
    expect(await c.as(c.PH, (db) => getDispensing(db, cream))).toMatchObject({ external_use: true, use_open: false, use_own: true, label: { kind: "internal" } });
    expect((await c.as(c.PH, (db) => printLabel(db, key(), cream))).kind).toBe("external_use");
    expect(await label(cream)).toContain(BOX);
    expect(await c.q(`select kind, print_count from labels where dispensing_id = $1`, [cream])).toEqual([{ kind: "external_use", print_count: 2 }]);
    expect((await c.q(`select external_use, use_answered from prescription_items where prescription_id = $1`, [rx])).every((x) => !x.external_use && !x.use_answered)).toBe(true);
    expect((await c.q(`select reason_code from audit_events where object_id = $1 and reason_code like 'dispensing_use%' order by reason_code`, [cream])).map((x) => x.reason_code)).toEqual(["dispensing_use_external", "dispensing_use_swallowed"]);
  });

  it("Etiket benar dan sudah ditempel (0598): only with an answer and a printed label of that same kind; without the tick the reason is written", async () => {
    const ALL = { identity: true, validity: true, dose: true, allergy: true, clarification: true, label: true, counselling: true };
    const lines = async (...what: [Product, object][]) => {
      const x = await c.visit();
      const rx = await rxOn(x.v);
      for (const [p, more] of what) await add(rx, p, more);
      await sign(rx);
      const ids = await Array.fromAsync(what, ([p]) => waiting(x.v, p));
      await queuedBeforeGate(c.h.admin, ids);
      return { rx, ids };
    };
    const give = (id: string, more: object = {}) => why(c.as(c.PH, (db) => handOver(db, key(), id, { checks: ALL, ...more })));
    const print = (id: string) => c.as(c.PH, (db) => printLabel(db, key(), id));
    const out = async (id: string) => (await c.q(`select count(*)::int n from stock_movements where source_id = $1`, [id]))[0].n;
    // signed before the question: no answer, no label, no tick; and a cosmetic whose box was empty then
    const { rx, ids: [cream, block] } = await lines([tretinoin, { externalUse: true }], [sun, {}]);
    await print(block);
    await old(rx);
    await c.q(`alter table labels disable trigger user; update labels set kind = 'internal' where dispensing_id = '${block}'; alter table labels enable trigger user`);
    for (const id of [cream, block]) await c.as(c.PH, (db) => prepareDispensing(db, key(), id));
    expect(await give(cream)).toBe("ERR_INVALID_INPUT:use_required");
    expect(await give(block)).toBe("ERR_VERSION_CONFLICT:label_other_kind"); // the label from before says nothing about OBAT LUAR
    await c.as(c.PH, (db) => setDispensingUse(db, key(), cream, false));
    expect(await give(cream)).toBe("ERR_VERSION_CONFLICT:label_not_printed");
    await print(cream);
    await c.as(c.PH, (db) => setDispensingUse(db, key(), cream, true)); // the answer is corrected after printing
    expect(await give(cream)).toBe("ERR_VERSION_CONFLICT:label_other_kind");
    expect([await out(cream), await out(block)]).toEqual([0, 0]);
    for (const id of [cream, block]) {
      await print(id);
      expect(await give(id)).toBe("ok");
      expect(await out(id)).toBe(1);
      expect(await give(id)).toMatch(/^ERR_VERSION_CONFLICT/); // pressed again: gone once
    }
    // a medicine to swallow asks for its label too; the exception with a reason stands, also without an answer
    const { rx: rx2, ids: [tab, open] } = await lines([tablet, { externalUse: false }], [tretinoin, { externalUse: true }]);
    await c.q(`alter table dispensings disable trigger all; alter table prescription_items disable trigger all; update prescription_items set external_use = false, use_answered = false where prescription_id = '${rx2}' and stock_item_id = '${tretinoin.stock}';
      update dispensings set external_use = false, use_answered = false where id = '${open}'; alter table dispensings enable trigger all; alter table prescription_items enable trigger all; alter table prescription_items enable always trigger prescription_items_guard; alter table dispensings enable always trigger dispensings_guard`);
    for (const id of [tab, open]) await c.as(c.PH, (db) => prepareDispensing(db, key(), id));
    expect(await give(tab)).toBe("ERR_VERSION_CONFLICT:label_not_printed");
    for (const id of [tab, open]) expect(await give(id, { checks: { ...ALL, label: false }, exceptionNote: "Printer rusak, etiket ditulis tangan" })).toBe("ok");
  });

  it("an older draft with a cosmetic is written down as external at signing", async () => {
    const { v } = await c.visit();
    const rx = await rxOn(v);
    await add(rx, sun, {}); await old(rx);
    expect((await c.as(c.DOC, (db) => getPrescription(db, rx))).items[0]).toMatchObject({ external_use: true, use_open: false });
    await sign(rx);
    expect(await c.q(`select external_use, use_answered from prescription_items where prescription_id = $1`, [rx])).toEqual([{ external_use: true, use_answered: true }]);
  });

  it("a sale handed over in parts: the rest keeps the answer, swallowed or applied (0570)", async () => {
    const vitamin = await c.product("Vitamin Uji", 10_000, "SD181234567");
    for (const external of [false, true]) {
      const { invoiceId } = await c.as(c.FO, (db) => openKasirInvoice(db, key(), { counter: true }));
      await c.as(c.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: vitamin.item, quantity: 4 }]));
      const due = Number((await c.q(`select sum(line_total) s from invoice_lines where invoice_id = $1`, [invoiceId]))[0].s);
      await c.as(c.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: due, cashTendered: due }]));
      const parts = () => c.q(`select d.id, d.external_use, d.use_answered from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1 order by d.part`, [invoiceId]);
      const [first] = await parts();
      await c.as(c.PH, (db) => setDispensingUse(db, key(), first.id, external));
      await c.as(c.PH, (db) => db.query(`select dispensing_split($1, $2, 1)`, [key(), first.id]));
      expect((await parts()).map((x) => [x.external_use, x.use_answered])).toEqual([[external, true], [external, true]]);
    }
  });
});
