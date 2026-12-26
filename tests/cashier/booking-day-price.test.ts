// P09 (rulebook DEPOSIT-13 and BILLING-PRICE-CHANGE; migration 0279): the booked service costs the lower of the booking-day and the visit-day price, from the
// price history and without a discount; a move by the clinic keeps the booking day, a move by the patient does not; the page says the price before a move.
// Bookings and price changes are set back in time by hand. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { formerPrices } from "../../src/modules/cashier/kasir/listed-price";
import { issueKasirInvoice, kasirVisitLines, openKasirInvoice } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { setBranchPrice } from "../../src/modules/catalog/prices/prices";
import { setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { appointmentDetail, reschedule, rescheduleByClinic } from "../../src/modules/scheduling/appointments/appointments";
import { unusual } from "../../src/modules/reporting/review/review";
import { setWeek } from "../../src/modules/scheduling/rosters/rosters";
import { addDays, code, dayAt, key, type P, packageWorld, type PackageWorld, why } from "../packages/package-world";

let w: PackageWorld;
const D = 86_400_000;
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
const FIELDS = (c: string, price: number) => ({
  name: `Layanan ${c}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: price, category: "consultation", prep_min: 0, treatment_min: 30, buffer_min: 0,
  indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
  resources: [{ kind: "room", code: "consultation" }],
}) as never;
async function guardOff(table: string, sql: string, args: unknown[]) {
  await w.h.admin.query(`alter table ${table} disable trigger ${table}_guard`);
  try { return await q(sql, args); } finally { await w.h.admin.query(`alter table ${table} enable always trigger ${table}_guard`); }
}
const since = (version: string, days: number) => guardOff("catalog_versions", `update catalog_versions set created_at = now() - make_interval(days => $2), decided_at = case when decided_at is not null then now() - make_interval(days => $2) end where id = $1`, [version, days]);
/** A service whose price was `then` until 5 days ago and is `now` since. */
async function changed(c: string, then: number, now: number) {
  const put = async (what: { itemId: string } | { kind: "service"; code: string }, price: number) => {
    const v = await w.as(w.OWN, (db) => publish(db, what, FIELDS(c, price), "Harga"));
    if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
    return v;
  };
  const a = await put({ kind: "service", code: c }, then);
  await since(a.versionId, 60);
  const b = await put({ itemId: a.itemId }, now);
  await since(b.versionId, 5);
  offered.push(a.itemId);
  await w.as(w.OWN, (db) => setServices(db, w.A.b1, [...offered]));
  return { itemId: a.itemId, old: a.versionId, versionId: b.versionId };
}
const offered: string[] = [];
const patient = () => w.patient(w.A, w.A.b1, "Pasien Harga");
/** A booking made `ago` days ago. */
const booked = async (pid: string, version: string, ago: number, at = new Date(Math.floor(Date.now() / 60_000) * 60_000 + 3 * D)) =>
  (await guardOff("appointments", `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as, created_at)
     values ($1, $2, $3, $4, $5, $6, $6::timestamptz + interval '30 minutes', 'booked', 'phone', $7, 'fo_cashier', now() - make_interval(days => $8)) returning id`,
  [w.A.tenantId, w.A.b1, pid, version, w.DOC.staffId, at, w.FO.staffId, ago]))[0].id as string;
/** Her visit for that booking, with the booked service chosen; `extra`: another service beside it. */
async function bill(pid: string, apt: string, version: string, item: string, extra?: { itemId: string; versionId: string }) {
  const { v, items } = await w.visitWith(pid, w.A.b1, extra ? [version, extra.versionId] : [version]);
  await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
  await guardOff("visits", `update visits set appointment_id = $2, kind = 'booked' where id = $1`, [v, apt]);
  const lines = (await w.as(w.FO, (db) => kasirVisitLines(db, v))).lines;
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }, ...(extra ? [{ itemId: extra.itemId, quantity: 1 }] : [])]));
  const rows = await q(`select item_id, unit_price::int p, discount::int d, discount_kind k, line_total::int t from invoice_lines where invoice_id = $1`, [invoiceId]);
  return { shown: lines.find((l) => l.item_id === item)!, line: rows.find((r) => r.item_id === item)!, other: rows.find((r) => r.item_id !== item), approvals: (await q(`select count(*)::int n from approvals where subject_kind = 'invoice_line'`))[0].n as number };
}

beforeAll(async () => {
  w = await packageWorld();
  await w.as(w.OWN, (db) => setHours(db, w.A.b1, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "08:00", closes: "20:00" }))));
  await w.as(w.OWN, (db) => upsertRoom(db, w.A.b1, { name: "Konsul", kind: "consultation" }));
  const start = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
  for (const week of new Set([0, 7, 14].map((n) => start(dayAt(n))))) {
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(week, i)).filter((d) => d >= dayAt());
    await w.as(w.OWN, (db) => setWeek(db, w.A.b1, week, [w.DOC.staffId], days.map((d) => ({ staffId: w.DOC.staffId, date: d, starts: "08:00", ends: "20:00", kind: "work" as const }))));
  }
}, 300_000);
afterAll(() => w?.close());
const slot = (days: number, hour: string) => new Date(`${dayAt(days)}T${hour}:00+07:00`);

describe("the booked service on the bill", () => {
  it("price up since the booking: the price of the booking day, no discount and no approval; another service costs what it costs today", async () => {
    const s = await changed("NAIK", 800_000, 900_000), other = await changed("LAIN", 100_000, 150_000);
    const pid = await patient();
    const b = await bill(pid, await booked(pid, s.old, 20), s.versionId, s.itemId, other);
    expect(b.shown).toMatchObject({ price: 800_000, price_today: 900_000 });
    expect(b.line).toMatchObject({ p: 800_000, d: 0, k: null, t: 800_000 });
    expect(b.other).toMatchObject({ p: 150_000 });
    expect(b.approvals).toBe(0);
  });
  it("price down since the booking: today's price; booked after the change: today's price; without a booking: today's price", async () => {
    const down = await changed("TURUN", 800_000, 700_000), up = await changed("NAIK2", 800_000, 900_000);
    const [p1, p2, p3] = [await patient(), await patient(), await patient()];
    expect((await bill(p1, await booked(p1, down.old, 20), down.versionId, down.itemId)).line.p).toBe(700_000);
    expect((await bill(p2, await booked(p2, up.versionId, 2), up.versionId, up.itemId)).line.p).toBe(900_000);
    const { v, items } = await w.visitWith(p3, w.A.b1, [up.versionId]);
    await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: items[0] }] }));
    expect((await w.as(w.FO, (db) => kasirVisitLines(db, v))).lines[0].price).toBe(900_000);
  });
  it("a branch price counts as it stood on the booking day, also after the branch went back to the normal price", async () => {
    const s = await changed("CABANG", 800_000, 900_000);
    const set = async (price: number | null, ago: number) => {
      const { id } = await w.as(w.OWN, (db) => setBranchPrice(db, { branchId: w.A.b1, itemId: s.itemId, price, effectiveFrom: null, reason: "Harga pembukaan" }));
      await guardOff("branch_prices", `update branch_prices set effective_from = now() - make_interval(days => $2) where id = $1`, [id, ago]);
    };
    await set(750_000, 30);
    await set(null, 10);
    const [p1, p2] = [await patient(), await patient()];
    expect((await bill(p1, await booked(p1, s.old, 20), s.versionId, s.itemId)).line.p).toBe(750_000);
    expect((await bill(p2, await booked(p2, s.old, 7), s.versionId, s.itemId)).line.p).toBe(800_000);
  });
});

describe("moving a booking whose price changed", () => {
  it("the page says it before the move; the clinic's move keeps the old price, the patient's does not", async () => {
    const s = await changed("PINDAH", 800_000, 900_000);
    const [p1, p2] = [await patient(), await patient()];
    const a = await booked(p1, s.old, 20, slot(3, "09:00")), b = await booked(p2, s.old, 20, slot(3, "11:00"));
    expect(await w.as(w.FO, (db) => appointmentDetail(db, a))).toMatchObject({ movable: true, moveVersionId: s.versionId, priceNow: 900_000, priceKept: 800_000 });
    expect(await w.as(w.DOC, (db) => appointmentDetail(db, a))).toMatchObject({ priceNow: null, priceKept: null });
    const { appointmentId: own } = await w.as(w.FO, (db) => reschedule(db, key(), a, slot(4, "09:00"), null));
    const { appointmentId: once } = await w.as(w.MGR, (db) => rescheduleByClinic(db, key(), b, slot(4, "11:00"), null, "none", "Dokter berhalangan"));
    const { appointmentId: clinic } = await w.as(w.MGR, (db) => rescheduleByClinic(db, key(), once, slot(5, "11:00"), null, "none", "Ruang diperbaiki"));
    expect(await w.as(w.FO, (db) => appointmentDetail(db, own))).toMatchObject({ versionId: s.versionId, priceKept: 900_000 });
    expect(await w.as(w.FO, (db) => appointmentDetail(db, clinic))).toMatchObject({ versionId: s.versionId, priceKept: 800_000 });
    expect((await bill(p1, own, s.versionId, s.itemId)).line.p).toBe(900_000);
    expect((await bill(p2, clinic, s.versionId, s.itemId)).line.p).toBe(800_000);
  });
});

// Second pass (migration 0284; rulebook BILLING-PRICE-CHANGE, second check): a price list in the clinic that still shows the old price binds the clinic. The old
// price is charged as a correction of the price: no discount, no limit, no approval, always with a note, and the owner sees it.
describe("an old price on a printed list", () => {
  type L = { item: string; quantity?: number; listed?: { price: number; note: string }; discount?: number };
  const issue = async (by: P, l: L, k = key(), pid?: string, branch?: string) => {
    const patientId = pid ?? await patient();
    const { invoiceId } = await w.as(by, (db) => openKasirInvoice(db, `${k}:o`, { patientId, ...(by.branch ? {} : { branchId: branch ?? w.A.b1 }) }));
    const r = await w.as(by, (db) => issueKasirInvoice(db, k, invoiceId, [{ itemId: l.item, quantity: l.quantity ?? 1, ...(l.listed ? { listed: l.listed } : {}), ...(l.discount ? { discount: l.discount, why: { reason: "setia" as const } } : {}) }]));
    return { invoiceId, r };
  };
  const note = "Daftar harga di meja kasir belum diganti";
  const lines = (id: string) => q(`select unit_price::int p, discount::int d, discount_kind k, discount_approval_id ap, line_total::int t from invoice_lines where invoice_id = $1`, [id]);

  it("front office charges the price that was in force until 5 days ago; the bill keeps both prices and the owner's list has it", async () => {
    const s = await changed("DAFTAR", 350_000, 400_000);
    const old = await w.as(w.FO, (db) => formerPrices(db, w.A.b1, [s.itemId, w.facial]));
    expect(old[s.itemId]).toMatchObject([{ price: 350_000 }]);
    expect(Math.abs(new Date(old[s.itemId][0].until).getTime() - (Date.now() - 5 * D))).toBeLessThan(D);
    expect(old[w.facial]).toBeUndefined(); // its price never changed
    const k = key(), pid = await patient();
    const a = await issue(w.FO, { item: s.itemId, quantity: 2, listed: { price: 350_000, note } }, k, pid);
    const again = await issue(w.FO, { item: s.itemId, quantity: 2, listed: { price: 350_000, note } }, k, pid); // double click
    expect(again.r.invoice_id).toBe(a.r.invoice_id);
    expect(await lines(a.invoiceId)).toEqual([{ p: 350_000, d: 0, k: null, ap: null, t: 700_000 }]);
    expect(await q(`select listed_price::int l, system_price::int s, note, created_as by from line_listed_prices where branch_id = $1`, [w.A.b1])).toEqual([{ l: 350_000, s: 400_000, note, by: "fo_cashier" }]);
    const seen = (await w.as(w.OWN, (db) => unusual(db, { from: dayAt(), to: dayAt(), branchId: null, kinds: ["listed_price"] }))).rows;
    expect(seen).toMatchObject([{ kind: "listed_price", amount: 100_000, by: { role: "fo_cashier" }, reason: note, subject: "invoice", subject_id: a.invoiceId }]);
  });

  it("only a price this branch really had, that ended at most 90 days ago and is lower; a note always; never with a discount", async () => {
    const s = await changed("DAFTAR2", 350_000, 400_000), down = await changed("DAFTAR3", 500_000, 400_000);
    const t = (l: L, by: P = w.FO) => why(issue(by, l));
    const at = (price: number, n = note) => ({ item: s.itemId, listed: { price, note: n } });
    for (const price of [340_000, 400_000, 450_000]) expect(await t(at(price)), String(price)).toBe("ERR_INVALID_INPUT:listed_price");
    for (const price of [0, -350_000, 350_000.5, 1e14]) expect(await t(at(price)), String(price)).toBe("ERR_INVALID_INPUT:lines");
    expect(await t(at(350_000, " a "))).toBe("ERR_INVALID_INPUT:lines");
    expect(await t({ ...at(350_000), discount: 10_000 })).toBe("ERR_INVALID_INPUT:listed_price_alone");
    expect(await t({ item: down.itemId, listed: { price: 500_000, note } })).toBe("ERR_INVALID_INPUT:listed_price");
    // the old price ended too long ago
    await since(s.old, 400);
    await since(s.versionId, 91);
    expect(await t(at(350_000))).toBe("ERR_INVALID_INPUT:listed_price");
    expect((await w.as(w.FO, (db) => formerPrices(db, w.A.b1, [s.itemId])))[s.itemId]).toBeUndefined();
    expect(await q(`select 1 from line_listed_prices x join invoice_lines l on l.id = x.invoice_line_id where l.item_id = any($1)`, [[s.itemId, down.itemId]])).toEqual([]);
  });

  it("a branch price of another branch is not this branch's; other roles, branches and clinics read and charge nothing", async () => {
    const s = await changed("DAFTAR4", 400_000, 400_000);
    const { id } = await w.as(w.OWN, (db) => setBranchPrice(db, { branchId: w.A.b2, itemId: s.itemId, price: 300_000, effectiveFrom: null, reason: "Pembukaan cabang" }));
    await guardOff("branch_prices", `update branch_prices set effective_from = now() - interval '20 days' where id = $1`, [id]);
    const back = await w.as(w.OWN, (db) => setBranchPrice(db, { branchId: w.A.b2, itemId: s.itemId, price: null, effectiveFrom: null, reason: "Kembali normal" }));
    await guardOff("branch_prices", `update branch_prices set effective_from = now() - interval '2 days' where id = $1`, [back.id]);
    const l = { item: s.itemId, listed: { price: 300_000, note } };
    expect(await why(issue(w.FO, l))).toBe("ERR_INVALID_INPUT:listed_price");
    expect(await why(issue(w.OWN, l, key(), undefined, w.A.b2))).toBe("ok");
    expect((await w.as(w.OWN, (db) => formerPrices(db, w.A.b2, [s.itemId])))[s.itemId]).toMatchObject([{ price: 300_000 }]);
    for (const by of [w.DOC, w.BC]) expect(await code(w.as(by, (db) => formerPrices(db, w.A.b1, [s.itemId])))).toBe("ERR_FORBIDDEN");
    expect(await code(w.as(w.FO, (db) => formerPrices(db, w.A.b2, [s.itemId])))).toBe("ERR_FORBIDDEN");
    expect(await code(w.as(w.BOWN, (db) => formerPrices(db, w.A.b2, [s.itemId])))).toBe("ERR_NOT_FOUND");
    expect(await w.as(w.BOWN, (db) => formerPrices(db, w.B.b1, [s.itemId]))).toEqual({});
    expect((await w.as(w.BOWN, (db) => db.query(`select 1 from line_listed_prices`))).rowCount).toBe(0);
    expect((await w.as(w.FO, (db) => db.query(`select 1 from line_listed_prices where branch_id = $1`, [w.A.b2]))).rowCount).toBe(0);
    expect((await w.as(w.OWN, (db) => db.query(`select 1 from line_listed_prices where branch_id = $1`, [w.A.b2]))).rowCount).toBe(1);
    await expect(q(`update line_listed_prices set note = 'x'`)).rejects.toThrow();
  });

  it("the next bill of the same connection is not touched by it", async () => {
    const s = await changed("DAFTAR5", 350_000, 400_000);
    const pid = await patient();
    const ids = await w.as(w.FO, async (db) => {
      const one = async (listed?: { price: number; note: string }) => {
        const { invoiceId } = await openKasirInvoice(db, key(), { patientId: pid });
        await issueKasirInvoice(db, key(), invoiceId, [{ itemId: s.itemId, quantity: 1, ...(listed ? { listed } : {}) }]);
        return invoiceId;
      };
      return [await one({ price: 350_000, note }), await one()];
    });
    expect([(await lines(ids[0]))[0].p, (await lines(ids[1]))[0].p]).toEqual([350_000, 400_000]);
  });
});
