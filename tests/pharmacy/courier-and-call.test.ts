// GW-6 (0489): a paid product leaves with a courier, and the pharmacist calls the patient's number to the pharmacy room only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parcelText } from "../../src/app/(app)/apotek/labels";
import { callToPharmacy, confirmSelection, getDispensing, pharmacyCallList, prepareDispensing, recallTrace } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "../support/hand-over";
import { queuedBeforeGate } from "../support/product-gate";
import { type GoodsWorld, goodsWorld, type Item, key, why } from "../support/goods-world";

let w: GoodsWorld;
let serum: Item;
beforeAll(async () => {
  w = await goodsWorld("PT Kurir");
  serum = await w.item("product", "GW6-SERUM");
  await w.stock(serum, "50");
}, 180_000);
afterAll(() => w?.close());

const FOUR = { identity: true, allergy: true, label: true, counselling: true };
async function ready(patient = w.patients[0], pay = true): Promise<string> {
  const bill = await w.sell(serum, 1, patient);
  if (pay) await w.pay(bill);
  const d = (await w.h.admin.query(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [bill.invoiceId])).rows[0].id as string;
  await w.as(w.PH, (db) => prepareDispensing(db, key(), d));
  return d;
}
const give = (d: string, receiver: unknown, k = key()) => w.as(w.PH, (db) => handOver(db, k, d, { checks: FOUR, receiver: receiver as never }));

describe("by courier", () => {
  it("keeps the courier and the parcel number, once, and fills them in for the next item of the same patient", async () => {
    const [a, b, other] = [await ready(), await ready(), await ready(w.patients[1])];
    const k = key();
    await give(a, { name: "JNE, Budi", relation: "kurir", reference: "JNE0012345" }, k);
    expect((await give(a, { name: "JNE, Budi", relation: "kurir", reference: "JNE0012345" }, k)).replayed).toBe(true);
    const seen = await w.as(w.PH, (db) => getDispensing(db, a));
    expect(seen).toMatchObject({ state: "handed", receiver: { name: "JNE, Budi", relation: "kurir", reference: "JNE0012345" } });
    expect((await w.as(w.PH, (db) => getDispensing(db, b))).parcel).toEqual({ name: "JNE, Budi", relation: "kurir", reference: "JNE0012345" });
    expect((await w.as(w.PH, (db) => getDispensing(db, other))).parcel).toBeNull();
    // the recall still finds the patient, not the courier
    const trace = await w.as(w.PH, (db) => recallTrace(db, seen.batches[0].batch_id));
    expect(trace.dispensed.find((x) => x.dispensing_id === a)?.patient.name).toBe("Rina Satu");
  });
  it("is refused before it is paid, and a parcel number belongs to a courier", async () => {
    expect(await why(ready(w.patients[2], false))).toMatch(/^ERR_VERSION_CONFLICT/); // it is not even prepared
    // let out before it is paid, for safety: at the counter, never by courier
    const free = await ready(w.patients[2]);
    await w.h.admin.query(`alter table dispensing_releases disable trigger user`);
    await w.h.admin.query(`insert into dispensing_releases (tenant_id, branch_id, dispensing_id, kind, reason, command_key, released_by, released_as) values ($1, $2, $3, 'safety', 'Uji lepas', $4, $5, 'pharmacist')`, [w.tenantId, w.b1, free, key(), w.PH.staffId]);
    await w.h.admin.query(`alter table dispensing_releases enable trigger user`);
    expect(await why(give(free, { name: "JNE, Budi", relation: "kurir" }))).toBe("ERR_VERSION_CONFLICT:courier_unpaid");
    await give(free, { name: "Ani", relation: "anak" });
    const d = await ready();
    expect(await why(give(d, { name: "Ani", relation: "anak", reference: "JNE0012345" }))).toBe("ERR_INVALID_INPUT:receiver");
    expect(await why(give(d, { name: "JNE", relation: "kurir", reference: "12" }))).toBe("ERR_INVALID_INPUT:receiver");
    await give(d, { name: "Kurir klinik", relation: "kurir" });
    expect((await w.as(w.PH, (db) => getDispensing(db, d))).receiver).toEqual({ name: "Kurir klinik", relation: "kurir", reference: null });
  });
  it("the news for the patient never names the product", () => {
    const text = parcelText({ patient: "Rina", branch: "Klinik Satu", courier: "JNE, Budi", reference: "JNE1" });
    expect(text).toContain("JNE1");
    expect(text).not.toMatch(/serum|obat|krim/i);
  });
});

describe("Panggil ke Apotek", () => {
  it("only with something ready, a number of today and a pharmacy room of the own branch", async () => {
    const q = async (sql: string, a: unknown[]) => (await w.h.admin.query(sql, a)).rows[0]?.id as string;
    const room = (branch: string, name: string, kind: string) => q(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, $3, $4) returning id`, [w.tenantId, branch, name, kind]);
    const [apotek, konsul, away] = [await room(w.b1, "Apotek Depan", "pharmacy"), await room(w.b1, "Konsultasi 1", "consultation"), await room(w.b2, "Apotek Dua", "pharmacy")];
    const visit = await q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [w.tenantId, w.b1, w.patients[0], w.FO.staffId]);
    const call = (p = w.PH, r = apotek, k = key()) => w.as(p, (db) => callToPharmacy(db, k, visit, r));
    expect(await why(call())).toBe("ERR_NOT_FOUND:no_ticket_today");
    const ticket = await q(`insert into queue_tickets (tenant_id, branch_id, queue_date, seq, prefix, visit_id) values ($1, $2, stock_local_date($1, $2, now()), 7, 'A', $3) returning id`, [w.tenantId, w.b1, visit]);
    expect(await why(call())).toBe("ERR_VERSION_CONFLICT:nothing_ready");
    expect((await w.as(w.PH, (db) => pharmacyCallList(db))).tickets).toEqual([]);
    // a product of the visit, prepared (its bill is not what this test is about)
    await w.as(w.FO, (db) => confirmSelection(db, key(), visit, { items: [{ catalogVersionId: serum.version, quantity: "1" }] }));
    const d = (await w.h.admin.query(`select id from dispensings where visit_id = $1`, [visit])).rows[0].id as string;
    await queuedBeforeGate(w.h.admin, [d]);
    await w.as(w.PH, (db) => prepareDispensing(db, key(), d));
    expect(await w.as(w.PH, (db) => pharmacyCallList(db))).toEqual({ rooms: [{ id: apotek, name: "Apotek Depan" }], tickets: [{ visit_id: visit, number: "A-007", called_at: null }] });
    for (const r of [konsul, away]) expect(await why(call(w.PH, r))).toBe("ERR_FORBIDDEN:pharmacy_room_only");
    expect(await why(call(w.PH2))).toBe("ERR_NOT_FOUND:no_ticket_today");
    expect(await why(call(w.other.PH))).toBe("ERR_NOT_FOUND:no_ticket_today");
    for (const p of [w.NUR, w.BC, w.FO]) expect(await why(call(p))).toMatch(/^ERR_FORBIDDEN/);
    const k = key();
    await call(w.PH, apotek, k);
    expect((await call(w.PH, apotek, k)).replayed).toBe(true);
    expect((await w.h.admin.query(`select state, room_id, called_by from queue_tickets where id = $1`, [ticket])).rows[0]).toEqual({ state: "called", room_id: apotek, called_by: w.PH.staffId });
    expect((await w.as(w.PH, (db) => pharmacyCallList(db))).tickets[0].called_at).not.toBeNull();
    expect((await w.h.admin.query(`select count(*)::int n from audit_events where object_id = $1`, [ticket])).rows[0].n).toBe(1);
  });
});
