// Second look at which treatment of a visit a package session pays (P18): an item another visit's bill pays and an item that replaced an addition leave the
// session to the chosen one; a refused item takes no place; units that went off the bill count no more. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { takeOffLine } from "../../src/modules/cashier/refunds/refunds";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { refusalParts, refuseTreatment } from "../../src/modules/clinical/consent/refusal";
import { refusalText } from "../../src/modules/clinical/consent/refusal-text";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests";
import { requestSubstitution, reserveSession } from "../../src/modules/packages/packages";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { key, type PackageWorld, packageWorld, why } from "./package-world";
import { png } from "../support/png";

let w: PackageWorld;
let item: string;
beforeAll(async () => {
  w = await packageWorld();
  item = await w.packageItem("P18S", 3_000_000, [{ serviceItemId: w.facial, count: 5 }]);
}, 300_000);
afterAll(() => w?.close());

const FACIAL = 600_000;
const bought = async () => { const pid = await w.patient(w.A, w.A.b1, "Pasien Uji"); return { pid, ...(await w.sell(w.FO, pid, item, 3_000_000)) }; };
const choose = (v: string, items: string[]) => w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
const reserve = async (pkg: string, v: string) => (await w.as(w.FO, (db) => reserveSession(db, key(), pkg, v))).sessionId;
const bill = async (pid: string, visitId: string, lines: Record<string, unknown>[], pay: number) => {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId, patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, lines as never));
  if (pay) await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: pay, cashTendered: pay }]));
  return (await w.h.admin.query(`select id, item_id from invoice_lines where invoice_id = $1 order by created_at, id`, [invoiceId])).rows as { id: string; item_id: string }[];
};
const planOf = async (id: string) => (await w.h.admin.query(`select plan_id from plan_items where id = $1`, [id])).rows[0].plan_id as string;
const add = async (v: string, planId: string, target?: string, version = w.facialV) => {
  const from = target && (await w.h.admin.query(`select catalog_version_id v from plan_items where id = $1`, [target])).rows[0].v;
  const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), v, { kind: !target ? "addition" : version === from ? "plan_change" : "substitution", planId, catalogVersionId: version, stage: target ? 2 : 1, qty: 1, reason: "Pasien ingin sekalian", ...(target ? { targetItemId: target } : {}) }));
  const d = await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null));
  if (d.state !== "approved") throw new Error("not approved");
  return d.item_id;
};
// What the start of the item would do now: the session it takes and what stands in the way of its payment.
const at = async (v: string, id: string) => (await w.h.admin.query(`select (package_covering_session(v.tenant_id, v.id, $2)).id s, treatment_payment_blocker(v, $2) b from visits v where v.id = $1`, [v, id])).rows[0];
const cover = async (v: string) => (await w.h.admin.query(`select plan_item_id p, session_id s from visit_session_cover($1, $2)`, [w.A.tenantId, v])).rows;

describe("the session stays with the chosen treatment", () => {
  it("an item paid on an earlier visit and given now does not take it", async () => {
    const s = await bought();
    const first = await w.visitWith(s.pid, w.A.b1, [w.facialV]);
    await choose(first.v, first.items);
    await bill(s.pid, first.v, [{ itemId: w.facial, quantity: 1 }], FACIAL);
    const now = await w.visitWith(s.pid, w.A.b1, [w.facialV]);
    await choose(now.v, now.items);
    const session = await reserve(s.pkg, now.v);
    expect(await at(now.v, now.items[0])).toEqual({ s: session, b: null });
    expect(await at(now.v, first.items[0])).toEqual({ s: null, b: null });
  });
  it("an item that replaced a billed addition does not take it; the item that replaced the chosen one does", async () => {
    const s = await bought();
    const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV]);
    await choose(v, items);
    const session = await reserve(s.pkg, v);
    const plan = await planOf(items[0]);
    const added = await add(v, plan);
    await bill(s.pid, v, [{ itemId: w.facial, quantity: 1, planItemId: added }], FACIAL);
    const instead = await add(v, plan, added);
    expect(await at(v, instead)).toEqual({ s: null, b: null }); // its own line pays it
    const chosenNow = await add(v, plan, items[0]);
    expect(await at(v, chosenNow)).toEqual({ s: session, b: null });
  });
  it("two chosen, one refused in writing: the other one is covered, whichever it is", async () => {
    for (const no of [0, 1]) {
      const s = await bought();
      const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV, w.facialV]);
      await choose(v, items);
      const planId = await planOf(items[0]);
      const parts = await w.as(w.DOC, (db) => refusalParts(db, v, planId));
      await w.as(w.DOC, (db) => refuseTreatment(db, key(), { visitId: v, planId, items: [items[no]], reason: "Tidak jadi", signer: "patient", shown: refusalText(parts, [items[no]], "Tidak jadi"), signature: png() }));
      const session = await reserve(s.pkg, v);
      expect(await cover(v)).toEqual([{ p: items[1 - no], s: session }]);
    }
  });
});

describe("second round of the outside review", () => {
  const refuse = async (v: string, id: string) => {
    const planId = await planOf(id);
    const parts = await w.as(w.DOC, (db) => refusalParts(db, v, planId));
    await w.as(w.DOC, (db) => refuseTreatment(db, key(), { visitId: v, planId, items: [id], reason: "Tidak jadi", signer: "patient", shown: refusalText(parts, [id], "Tidak jadi"), signature: png() }));
  };
  it("an added item the patient refused in writing takes no place: the other added one is covered, and a session for nobody is refused", async () => {
    for (const no of [0, 1]) {
      const s = await bought();
      const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV]);
      await choose(v, items);
      await bill(s.pid, v, [{ itemId: w.facial, quantity: 1 }], FACIAL);
      const plan = await planOf(items[0]);
      const added = [await add(v, plan), await add(v, plan)].sort();
      await refuse(v, added[no]);
      const session = await reserve(s.pkg, v);
      expect((await cover(v)).filter((x) => x.s)).toEqual([{ p: added[1 - no], s: session }]);
      expect(await why(reserve(s.pkg, v))).toBe("ERR_VERSION_CONFLICT:service_billed");
    }
  });
  it("two chosen, the one that replaced a chosen item was given on the bill: the session is the other one's", async () => {
    for (const no of [0, 1]) {
      const s = await bought();
      const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV, w.facialV]);
      await choose(v, items);
      await bill(s.pid, v, [{ itemId: w.facial, quantity: 1 }], FACIAL);
      const instead = await add(v, await planOf(items[no]), items[no]);
      const planId = await planOf(instead);
      const t = await w.as(w.DOC, (db) => consentText(db, v, planId));
      await w.as(w.DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
      const e = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: instead, performerId: w.DOC.staffId, identityConfirmed: true }));
      await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
      const session = await reserve(s.pkg, v);
      expect(await cover(v), String(no)).toEqual([{ p: items[1 - no], s: session }]);
    }
  });
  it("a billed item changed to the service of another chosen one leaves that one its session", async () => {
    const s = await bought();
    const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.laserV, w.facialV]);
    await choose(v, items);
    await bill(s.pid, v, [{ itemId: w.laser, quantity: 1 }], 1_200_000);
    const session = await reserve(s.pkg, v);
    const changed = await add(v, await planOf(items[0]), items[0]);
    expect(await at(v, items[1])).toEqual({ s: session, b: null });
    expect((await at(v, changed)).s).toBeNull();
  });
  it("two chosen, one billed, one changed to another service with a session of its own: the session pays the changed one, whichever it is", async () => {
    const laser = await w.packageItem("P18Q", 1_200_000, [{ serviceItemId: w.laser, count: 1 }]);
    for (const no of [0, 1]) {
      const pid = await w.patient(w.A, w.A.b1, "Pasien Uji");
      const { pkg } = await w.sell(w.FO, pid, laser, 1_200_000);
      const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
      items.sort();
      await choose(v, items);
      await bill(pid, v, [{ itemId: w.facial, quantity: 1 }], FACIAL);
      const changed = await add(v, await planOf(items[no]), items[no], w.laserV);
      const session = await reserve(pkg, v);
      expect(await at(v, changed), `item ${no}`).toEqual({ s: session, b: null });
      expect(await at(v, items[1 - no]), `item ${no}`).toEqual({ s: null, b: null });
    }
  });
});

describe("third round of the outside review", () => {
  const run = async (v: string, id: string, outcome: "completed" | "medical_stop") => {
    const planId = await planOf(id);
    const t = await w.as(w.DOC, (db) => consentText(db, v, planId));
    await w.as(w.DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
    const e = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: id, performerId: w.DOC.staffId, identityConfirmed: true }));
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome, ...(outcome === "completed" ? {} : { reason: "Tekanan darah tinggi" }) }));
  };
  it("a chosen item the doctor changed to another service is paid by a session of the new service, and is not billed", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Uji");
    const { pkg } = await w.sell(w.FO, pid, await w.packageItem("P18L", 1_200_000, [{ serviceItemId: w.laser, count: 1 }]), 1_200_000);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    await choose(v, items);
    const changed = await add(v, await planOf(items[0]), items[0], w.laserV);
    const session = await reserve(pkg, v);
    expect(await cover(v)).toEqual([{ p: items[0], s: session }]); // the chosen line: the cashier shows it as paid by the package
    expect(await why(bill(pid, v, [{ itemId: w.facial, quantity: 1 }], 0))).toBe("ERR_VERSION_CONFLICT:session_reserved");
    expect(await at(v, changed)).toEqual({ s: session, b: null });
    await run(v, changed, "completed");
    expect(await cover(v)).toEqual([{ p: items[0], s: session }]);
  });
  it("an added item paid on an earlier visit and chosen now does not take the session", async () => {
    const s = await bought();
    const first = await w.visitWith(s.pid, w.A.b1, [w.laserV]);
    await choose(first.v, first.items);
    const added = await add(first.v, await planOf(first.items[0]));
    await bill(s.pid, first.v, [{ itemId: w.facial, quantity: 1, planItemId: added }], FACIAL);
    const now = await w.visitWith(s.pid, w.A.b1, [w.facialV]);
    // paid already: chosen once more only as Beli Lagi (0455)
    expect(await why(choose(now.v, [added, now.items[0]]))).toBe("ERR_VERSION_CONFLICT:item_bought");
    await w.as(w.BC, (db) => confirmSelection(db, key(), now.v, { items: [{ planItemId: added, again: true }, { planItemId: now.items[0] }] }));
    const session = await reserve(s.pkg, now.v);
    expect(await cover(now.v)).toEqual([{ p: now.items[0], s: session }]);
    expect(await at(now.v, added)).toEqual({ s: null, b: null });
  });
  it("the bill of a refused item does not stand in the way of a session for an added one", async () => {
    const s = await bought();
    const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV]);
    await choose(v, items);
    await bill(s.pid, v, [{ itemId: w.facial, quantity: 1 }], FACIAL);
    const planId = await planOf(items[0]);
    const parts = await w.as(w.DOC, (db) => refusalParts(db, v, planId));
    await w.as(w.DOC, (db) => refuseTreatment(db, key(), { visitId: v, planId, items: [items[0]], reason: "Tidak jadi", signer: "patient", shown: refusalText(parts, [items[0]], "Tidak jadi"), signature: png() }));
    const added = await add(v, planId);
    const session = await reserve(s.pkg, v);
    expect(await at(v, added)).toEqual({ s: session, b: null });
  });
  it("an item stopped without a session takes none afterwards: it cannot be started again on this visit", async () => {
    for (const no of [0, 1]) {
      const s = await bought();
      const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV, w.facialV]);
      await choose(v, items);
      await bill(s.pid, v, [{ itemId: w.facial, quantity: 1 }], FACIAL);
      await run(v, items[no], "medical_stop");
      const session = await reserve(s.pkg, v);
      expect(await cover(v), String(no)).toEqual([{ p: items[1 - no], s: session }]);
    }
  });
});

describe("a session for a service the bill holds", () => {
  it("one of two chosen is refused, the other billed and paid: no session is set aside", async () => {
    const s = await bought();
    const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV, w.facialV]);
    await choose(v, items);
    const planId = await planOf(items[0]);
    const parts = await w.as(w.DOC, (db) => refusalParts(db, v, planId));
    await w.as(w.DOC, (db) => refuseTreatment(db, key(), { visitId: v, planId, items: [items[0]], reason: "Tidak jadi", signer: "patient", shown: refusalText(parts, [items[0]], "Tidak jadi"), signature: png() }));
    await bill(s.pid, v, [{ itemId: w.facial, quantity: 1 }], FACIAL);
    expect(await why(reserve(s.pkg, v))).toBe("ERR_VERSION_CONFLICT:service_billed");
  });
  it("the line of an addition that was replaced does not count for the chosen one", async () => {
    const s = await bought();
    const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV]);
    await choose(v, items);
    const plan = await planOf(items[0]);
    const added = await add(v, plan);
    await bill(s.pid, v, [{ itemId: w.facial, quantity: 1, planItemId: added }], FACIAL);
    await add(v, plan, added);
    const session = await reserve(s.pkg, v);
    expect(await at(v, items[0])).toEqual({ s: session, b: null });
  });
  it("taken off the part-paid bill whole: a session can pay it", async () => {
    const s = await bought();
    const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV, w.laserV]);
    await choose(v, items);
    const lines = await bill(s.pid, v, [{ itemId: w.laser, quantity: 1 }, { itemId: w.facial, quantity: 1 }], 100_000); // nothing paid of the facial
    await w.as(w.FO, (db) => takeOffLine(db, key(), lines.find((l) => l.item_id === w.facial)!.id, { quantity: 1, cause: "patient", reason: "Pasien pakai sesi" } as never));
    const session = await reserve(s.pkg, v);
    expect(await cover(v)).toEqual([{ p: items[0], s: session }]);
  });
  it("one of two units taken off: a session can pay that one, a second one not", async () => {
    const s = await bought();
    const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV, w.facialV]);
    await choose(v, items);
    const [line] = await bill(s.pid, v, [{ itemId: w.facial, quantity: 2 }], 100_000);
    await w.as(w.FO, (db) => takeOffLine(db, key(), line.id, { quantity: 1, cause: "patient", reason: "Pasien pakai sesi" } as never));
    await reserve(s.pkg, v);
    expect(await cover(v)).toHaveLength(1);
    expect(await why(reserve(s.pkg, v))).toBe("ERR_VERSION_CONFLICT:service_billed");
  });
});

describe("before the choice is confirmed", () => {
  it("the bill is paid and a session set aside: the paid unit is used first", async () => {
    const s = await bought();
    const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV, w.facialV]);
    await bill(s.pid, v, [{ itemId: w.facial, quantity: 1 }], FACIAL);
    await reserve(s.pkg, v);
    expect(await at(v, items[0])).toEqual({ s: null, b: null });
  });
});

describe("the cost named in the consent text", () => {
  // The basis only: the price list is read inside a signed-in session.
  const cost = async (id: string) => (await w.h.admin.query(`select case c.basis when 'unknown' then 'price' else c.basis end b from plan_items t, consent_item_cost(t.tenant_id, $2, t) c where t.id = $1`, [id, w.A.b1])).rows[0].b as string;
  const NONE = "package";
  const FULL = "price";
  // A package with one session.
  const one = async () => { const pid = await w.patient(w.A, w.A.b1, "Pasien Uji"); return { pid, ...(await w.sell(w.FO, pid, single, FACIAL)) }; };
  let single: string;
  beforeAll(async () => { single = await w.packageItem("P18T", FACIAL, [{ serviceItemId: w.facial, count: 1 }]); });
  it("two chosen, one session set aside: one costs nothing, the other its price", async () => {
    const s = await one();
    const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV, w.facialV]);
    await choose(v, items);
    await reserve(s.pkg, v);
    const [covered] = await cover(v);
    for (const id of items) expect(await cost(id)).toEqual(id === covered.p ? NONE : FULL);
  });
  it("only the later one chosen: the session is that one's, not the first one's; its successor keeps it", async () => {
    const s = await one();
    const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV, w.facialV]);
    await choose(v, [items[1]]);
    await reserve(s.pkg, v);
    expect([await cost(items[0]), await cost(items[1])]).toEqual([FULL, NONE]);
    const next = await add(v, await planOf(items[1]), items[1]);
    expect([await cost(items[0]), await cost(next)]).toEqual([FULL, NONE]);
  });
  it("the first one is linked care without a bill: the session is there for the second", async () => {
    const s = await one();
    const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV, w.facialV]);
    expect([await cost(items[0]), await cost(items[1])]).toEqual([NONE, FULL]);
    await w.h.admin.query("begin");
    try {
      await w.h.admin.query("set local session_replication_role = replica; alter table visit_free_items disable trigger user");
      await w.h.admin.query(`insert into visit_free_items (tenant_id, branch_id, visit_id, plan_item_id, complaint_id, command_key, marked_by, marked_as) values ($1, $2, $3, $4, gen_random_uuid(), $5, $6, 'doctor')`,
        [w.A.tenantId, w.A.b1, v, items[0], key(), w.DOC.staffId]);
      expect([await cost(items[0]), await cost(items[1])]).toEqual(["free", NONE]);
    } finally { await w.h.admin.query("rollback"); }
  });
});

describe("the cost named in the consent text, second round", () => {
  const basis = async (id: string) => (await w.h.admin.query(`select case c.basis when 'unknown' then 'price' else c.basis end b from plan_items t, consent_item_cost(t.tenant_id, $2, t) c where t.id = $1`, [id, w.A.b1])).rows[0].b as string;
  let single: string;
  beforeAll(async () => { single = await w.packageItem("P18U", FACIAL, [{ serviceItemId: w.facial, count: 1 }]); });
  const one = async () => { const pid = await w.patient(w.A, w.A.b1, "Pasien Uji"); return { pid, ...(await w.sell(w.FO, pid, single, FACIAL)) }; };
  it("a session set aside for an item of another plan is not promised to this one", async () => {
    const s = await one();
    const early = await w.visitWith(s.pid, w.A.b1, [w.facialV]);
    const now = await w.visitWith(s.pid, w.A.b1, [w.facialV]);
    await choose(now.v, now.items);
    await reserve(s.pkg, now.v);
    expect([await basis(early.items[0]), await basis(now.items[0])]).toEqual(["price", "package"]);
  });
  it("a session set aside for the visit of somebody who shares the package is not promised to its owner", async () => {
    const s = await one();
    const { items } = await w.visitWith(s.pid, w.A.b1, [w.facialV]);
    const guest = await w.visit(await w.patient(w.A, w.A.b1, "Pasien Tamu"), w.A.b1);
    expect(await basis(items[0])).toBe("package");
    await w.h.admin.query("begin");
    try {
      await w.h.admin.query("set local session_replication_role = replica; alter table package_sessions disable trigger user");
      await w.h.admin.query(`update package_sessions set state = 'reserved', reserved_visit_id = $2, beneficiary_patient_id = (select patient_id from visits where id = $2) where package_id = $1`, [s.pkg, guest]);
      expect(await basis(items[0])).toBe("price");
    } finally { await w.h.admin.query("rollback"); }
  });
  it("an item changed to another service does not keep the session of the old one", async () => {
    const s = await one();
    const { v, items } = await w.visitWith(s.pid, w.A.b1, [w.facialV]);
    await choose(v, items);
    await reserve(s.pkg, v);
    const other = await add(v, await planOf(items[0]), items[0], w.laserV);
    expect(await basis(other)).toBe("price");
  });
  it("the session set aside for an item changed to its service is not promised to another item", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Uji");
    const { pkg } = await w.sell(w.FO, pid, await w.packageItem("P18R", 1_200_000, [{ serviceItemId: w.laser, count: 1 }]), 1_200_000);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.laserV, w.facialV]);
    await choose(v, [items[1]]);
    const changed = await add(v, await planOf(items[1]), items[1], w.laserV);
    await reserve(pkg, v);
    expect([await basis(changed), await basis(items[0])]).toEqual(["package", "price"]);
  });
  it("an added item taken off the bill again has the price of today, not of the old line", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Uji");
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.laserV]);
    await choose(v, items);
    const laser = await add(v, await planOf(items[0]), undefined, w.laserV);
    const added = await add(v, await planOf(items[0]));
    const lines = await bill(pid, v, [{ itemId: w.laser, quantity: 1, planItemId: laser }, { itemId: w.facial, quantity: 1, planItemId: added }], 100_000);
    expect(await basis(added)).toBe("billed");
    await w.as(w.FO, (db) => takeOffLine(db, key(), lines.find((l) => l.item_id === w.facial)!.id, { quantity: 1, cause: "patient", reason: "Pasien pikir dulu" } as never));
    expect(await basis(added)).toBe("price");
  });
});

describe("a swap of a session set aside for a visit", () => {
  it("is asked for at the branch of that visit only", async () => {
    const s = await bought();
    const session = await reserve(s.pkg, await w.visit(s.pid, w.A.b1));
    const ask = (p: typeof w.FO) => why(w.as(p, (db) => requestSubstitution(db, key(), session, w.laser, "Kulit sensitif")));
    expect(await ask(w.FO2)).toBe("ERR_VERSION_CONFLICT:session_changed");
    expect(await ask(w.FO)).toBe("ok");
  });
});
