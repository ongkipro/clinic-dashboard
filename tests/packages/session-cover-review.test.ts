// Second look at which treatment of a visit a package session pays (P18): an item another visit's bill pays and an item that replaced an addition leave the
// session to the chosen one; a refused item takes no place; units that went off the bill count no more. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { takeOffLine } from "../../src/modules/cashier/refunds/refunds";
import { refusalParts, refuseTreatment } from "../../src/modules/clinical/consent/refusal";
import { refusalText } from "../../src/modules/clinical/consent/refusal-text";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests";
import { requestSubstitution, reserveSession } from "../../src/modules/packages/packages";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { key, type PackageWorld, packageWorld, why } from "./package-world";

let w: PackageWorld;
let item: string;
beforeAll(async () => {
  w = await packageWorld();
  item = await w.packageItem("P18S", 3_000_000, [{ serviceItemId: w.facial, count: 5 }]);
}, 300_000);
afterAll(() => w?.close());

function png(): Buffer {
  const b = Buffer.alloc(80);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(640, 16);
  b.writeUInt32BE(240, 20);
  return b;
}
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
const add = async (v: string, planId: string, target?: string) => {
  const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), v, { kind: target ? "plan_change" : "addition", planId, catalogVersionId: w.facialV, stage: target ? 2 : 1, qty: 1, reason: "Pasien ingin sekalian", ...(target ? { targetItemId: target } : {}) }));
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

describe("a swap of a session set aside for a visit", () => {
  it("is asked for at the branch of that visit only", async () => {
    const s = await bought();
    const session = await reserve(s.pkg, await w.visit(s.pid, w.A.b1));
    const ask = (p: typeof w.FO) => why(w.as(p, (db) => requestSubstitution(db, key(), session, w.laser, "Kulit sensitif")));
    expect(await ask(w.FO2)).toBe("ERR_VERSION_CONFLICT:session_changed");
    expect(await ask(w.FO)).toBe("ok");
  });
});
