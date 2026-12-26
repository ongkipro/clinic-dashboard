// Aktivitas Mencurigakan, three kinds of 0550 (PF-9): each with a hit and a near miss, and "Biasanya" per person: the 90 days before, nothing for somebody new. The clock of the
// database moves (scripts/demo/clock.ts); visits, sessions and materials run through the real commands. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installDemoClock } from "../../scripts/demo/clock";
import { CommandError } from "../../src/lib/command";
import { createDepot } from "../../src/modules/inventory/depots/depots";
import { consumeMaterials, issueMaterials, requestMaterials, setItemClass, wasteMaterials } from "../../src/modules/inventory/materials/materials";
import { recordNoPurchase } from "../../src/modules/pharmacy/choices";
import { aboveUsual, unusual, type UnusualKind } from "../../src/modules/reporting/review/review";
import { cancelAppointment } from "../../src/modules/scheduling/appointments/appointments";
import { closeVisit } from "../../src/modules/visits/visits";
import { key, type P, type PackageWorld, packageWorld } from "../packages/package-world";
import { goodsWorld, type GoodsWorld, type Item } from "../support/goods-world";

process.env.DEPLOY_ENV = "local";
const DAY = 86_400_000;
const local = (at: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(at));
const start = Date.parse(`${local(Date.now() - 100 * DAY)}T12:00:00+07:00`); // the clock never passes the real one; noon, so that a booking five minutes ahead is on the same day at any hour of the run
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : String(e)));

describe("visits and sessions", () => {
  let w: PackageWorld; let clock: Awaited<ReturnType<typeof installDemoClock>>; let AUD: P; let NEW: P; let item: string; let unusualBranch: (string | null)[];
  const list = (p: P = w.OWN, kinds?: UnusualKind[], branchId: string | null = null) => w.as(p, (db) => unusual(db, { from: local(clock.now() - 29 * DAY), to: local(clock.now()), branchId, kinds }));
  const subjects = async (kind: UnusualKind) => (await list(w.OWN, [kind])).rows.map((r) => r.subject_id).sort();
  const pid = (name = "Pasien Tanda") => w.patient(w.A, w.A.b1, name);
  const shut = (v: string) => w.as(w.FO, (db) => closeVisit(db, key(), v));
  const settled = (v: string) => w.h.admin.query(`update visits set payment = 'done', dispensing = case when dispensing in ('in_progress','blocked') then 'done' else dispensing end, treatment = 'done' where id = $1`, [v]);
  const book = (patient: string, channel: string, state = "booked") => w.h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
    values ($1, $2, $3, $4, $5, now() + interval '5 minutes', now() + interval '35 minutes', $6, $7, $8, 'fo_cashier') returning id`, [w.A.tenantId, w.A.b1, patient, w.facialV, w.DOC.staffId, state, channel, w.FO.staffId]);
  const session = async (p: string, by = w.DOC) => { const { pkg } = await w.sell(w.FO, p, item, 600_000); const d = await w.perform(p, pkg, w.FO, by); await settled(d.visit); await shut(d.visit); return d; };

  beforeAll(async () => {
    w = await packageWorld(async (owner) => {
      clock = await installDemoClock(owner, local(start - DAY));
      await clock.to(start - DAY / 4);
    });
    AUD = w.AU;
    item = await w.packageItem("TANDA", 600_000, [{ serviceItemId: w.facial, count: 1 }]);
    // the days before: two sessions without an appointment by the doctor, one visit closed by the cashier
    await clock.to(start + 45 * DAY);
    await session(await pid()); await session(await pid());
    unusualBranch = await subjects("session_no_booking"); // nothing is booked here yet: a session without an appointment is how this branch works
    for (let i = 0; i < 14; i++) { const p = await pid(); await book(p, "phone"); await session(p); } // from now on two of three sessions are booked (0595)
    await shut(await w.visit(await pid(), w.A.b1));
    await clock.to(start + 90 * DAY);
    NEW = await w.person(w.A, "fo_cashier");
  }, 300_000);
  afterAll(async () => { await clock?.remove(); await w?.close(); });

  it("a visit closed without a bill is shown; a bill that day, a noted reason, a session or a control is not", async () => {
    const hit = await w.visit(await pid(), w.A.b1);
    await shut(hit);
    const paid = await pid("Pasien Bayar"), v1 = await w.visit(paid, w.A.b1); // the bill stands on the patient, not on the visit
    await w.sell(w.FO, paid, item, 600_000); await settled(v1); await shut(v1);
    const v2 = await w.visit(await pid(), w.A.b1);
    await w.h.admin.query(`update visits set doctor = 'done' where id = $1`, [v2]);
    expect(await w.as(w.BC, (db) => recordNoPurchase(db, key(), v2, "price")).then(() => "ok", (e) => `${e.code}:${e.reason ?? e.message}`)).toBe("ok"); await settled(v2); await shut(v2);
    const v3 = await w.visit(await pid(), w.A.b1);
    await w.h.admin.query(`update visits set purpose = 'kontrol' where id = $1`, [v3]);
    await shut(v3);
    expect(await subjects("visit_no_bill")).toEqual([hit]);
    const [row] = (await list(w.OWN, ["visit_no_bill"])).rows;
    expect(row).toMatchObject({ amount: null, by: { role: null }, subject: "visit" });
  });
  it("a package session without an appointment is shown, one made at the door too; a booked day is not", async () => {
    const [a, b, c, d] = [await pid(), await pid(), await pid(), await pid()];
    await book(b, "phone"); await book(c, "walk_in");
    const off = (await book(d, "phone")).rows[0].id as string;
    await w.as(w.FO, (db) => cancelAppointment(db, key(), off, "Pasien batal"));
    const [walked, booked, door, cancelled] = [await session(a), await session(b), await session(c), await session(d)];
    const seen = await subjects("session_no_booking");
    expect(unusualBranch).toEqual([]);
    expect(seen).toEqual([walked.visit, door.visit, cancelled.visit].sort());
    expect(seen).not.toContain(booked.visit);
    expect((await list(w.OWN, ["session_no_booking"])).rows[0]).toMatchObject({ amount: 600_000, by: { name: expect.any(String) } });
  });
  it("Biasanya: the average of 30 days before; nothing for somebody new; the word only from three on and twice the usual", async () => {
    await session(await pid());
    const newVisit = await w.visit(await pid(), w.A.b1);
    await w.as(NEW, (db) => closeVisit(db, key(), newVisit));
    const people = (await list()).people.filter((p) => p.side === "by");
    const doc = people.find((p) => p.staff_id === w.DOC.staffId)!, fresh = people.find((p) => p.staff_id === NEW.staffId)!;
    const days = Math.min(90, 90 - 29); // the clinic's staff started a day before the first of the days shown minus 60
    expect(doc.n).toBe(4); // walked, at the door, cancelled, and this one
    expect(Math.abs(doc.usual_n! - (2 * 30) / days)).toBeLessThan(0.11);
    expect(doc.usual_amount).toBeGreaterThan(500_000);
    expect(aboveUsual(doc)).toBe(true);
    expect(fresh).toMatchObject({ n: 1, usual_n: null, usual_amount: null });
    expect(aboveUsual(fresh)).toBe(false);
    expect([aboveUsual({ n: 2, usual_n: 0 }), aboveUsual({ n: 3, usual_n: 2 }), aboveUsual({ n: 3, usual_n: 0 })]).toEqual([false, false, true]);
  });
  it("only owner and auditor read it; another clinic sees nothing of it", async () => {
    expect((await list(AUD)).counts.visit_no_bill).toBeGreaterThan(0);
    for (const p of [w.MGR, w.FO, w.DOC, w.BC, w.FIN]) expect(await why(list(p)), p.role).toBe("ERR_FORBIDDEN");
    expect((await list(w.BOWN)).rows).toEqual([]);
    expect(await why(list(w.BOWN, undefined, w.A.b1))).toBe("ERR_NOT_FOUND");
  });
});

describe("material above the recipe", () => {
  let w: GoodsWorld; let gauze: Item; let laser: Item; let room: string; let store: string;
  async function treated(use: string, waste?: string) {
    const { visit, planItem } = await w.performed(laser.version);
    const { requestId } = await w.as(w.NUR, (db) => requestMaterials(db, key(), { visitId: visit, roomDepotId: room, lines: [{ itemId: gauze.id, quantity: "10" }] })) as { requestId: string };
    await w.raw(`update material_requests set plan_item_id = $2 where id = $1`, [requestId, planItem]);
    await w.as(w.PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: store }));
    await w.as(w.NUR, (db) => consumeMaterials(db, key(), requestId, [{ itemId: gauze.id, quantity: use }]));
    if (waste) await w.as(w.NUR, (db) => wasteMaterials(db, key(), requestId, { reason: "Jatuh ke lantai", lines: [{ itemId: gauze.id, quantity: waste }] }));
    return visit;
  }
  beforeAll(async () => {
    w = await goodsWorld("Tanda Bocor");
    gauze = await w.item("material", "TB-KASA"); laser = await w.item("material", "TB-LASER");
    await w.buy(gauze, "200", 1_000);
    await w.as(w.PH, (db) => setItemClass(db, key(), gauze.id, "standard"));
    room = (await w.as(w.PH, (db) => createDepot(db, key(), { branchId: null, name: "Ruang Laser", kind: "ruang" }))).depotId;
    store = await w.depot(w.b1);
    await w.raw(`update catalog_versions set material_formula = '[{"material":"Kasa","qty":4,"unit":"lembar"}]' where id = $1`, [laser.version]);
    await w.raw(`insert into pharmacy_recipe_items (tenant_id, catalog_version_id, row_index, stock_item_id, quantity, set_by) values ($1, $2, 0, $3, 4, $4)`, [w.tenantId, laser.version, gauze.id, w.PH.staffId]);
  }, 300_000);
  afterAll(() => w?.close());

  it("6 of 4 is shown with the performer, the quantities and the value above; 5 of 4 and goods thrown away are not", async () => {
    const day = local(Date.now());
    const hit = await treated("6", "2");
    await treated("5"); await treated("4", "3");
    const { rows, counts } = await w.as(w.OWN, (db) => unusual(db, { from: day, to: local(Date.now()), branchId: w.b1 }));
    expect(counts.material_over).toBe(1);
    const [row] = rows.filter((r) => r.kind === "material_over");
    expect(row).toMatchObject({ subject: "visit", subject_id: hit, amount: 2_000, by: { name: expect.stringContaining("nurse") } });
    expect(row.reason).toMatch(/: terpakai 6 \S+, standar 4 /);
    expect(JSON.stringify(row)).not.toContain("Pasien");
  });
});
