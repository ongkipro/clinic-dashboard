// PLAN rank 25: leftover room materials. For each request issued = used + returned + discarded; the pharmacist has a waiting list; an opened
// vial (or a part of one) cannot return to stock. Plus: one return per batch, "unopened" as whole sealed vials, nothing taken out of the room
// twice (a disposed vial, a transfer, a pending return), replays and races, leftovers only after the use is recorded or the visit is closed, bulk lines, roles,
// branches, tenants, replays and the audit trail. Synthetic data on a local database (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { publish } from "../../src/modules/catalog/catalog";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { createDepot, openVialIn, transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { receiveCosted } from "../../src/modules/inventory/costing/costing";
import { getLeftover, type Leftover, leftoverList, leftOf, lineSums, returnList, type SettleLine, settleLeftovers } from "../../src/modules/inventory/materials/leftovers";
import { consumeMaterials, decideReturn, issueMaterials, proposeReturn, requestMaterials, returnLeftovers, setItemClass, wasteMaterials } from "../../src/modules/inventory/materials/materials";
import { disposeBatch, disposeVial, holdBatch, receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { type ApotekHome, roleHome } from "../../src/modules/reporting/dashboards/dashboards";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay } from "../support/dates";

process.env.DEPLOY_ENV = "local";

// The form's action runs for real against the test database; only the signed-in person is given.
const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

async function tenant(state = "live"): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Bahan Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("M1"), b2: await br("M2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`sisa${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Bahan ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
const day = wibDay; // HYG-018: the Asia/Jakarta calendar date (the branch-local day the writers compare with)
const held = async (depot: string, batch: string) =>
  Number((await h.admin.query(`select coalesce((select quantity from batch_holdings where depot_id = $1 and batch_id = $2), 0) as q`, [depot, batch])).rows[0].q);
const gudang = async (branch: string) => (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [branch])).rows[0].id as string;
async function invariant() {
  const bad = await h.admin.query(
    `select b.id from stock_batches b
       left join lateral (select coalesce(sum(x.quantity), 0) s from batch_holdings x where x.batch_id = b.id) hs on true
      where b.quantity <> hs.s
     union all
     select hh.id from batch_holdings hh
       left join lateral (select m.depot_balance_after d from stock_movements m where m.batch_id = hh.batch_id and m.depot_id = hh.depot_id order by m.seq desc limit 1) m on true
      where hh.quantity <> coalesce(m.d, 0)`);
  expect(bad.rows).toEqual([]);
}
async function patient(t: T, branch: string): Promise<string> {
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Bahan', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam',
             'Karyawan', 's1', 'kawin', $2, (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, branch])).rows[0].id as string;
}
async function visit(t: T, branch = t.b1): Promise<string> {
  const pid = await patient(t, branch);
  return (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1)) returning id`,
    [t.tenantId, branch, pid])).rows[0].id as string;
}

let A: T; let B: T;
let OWN: P; let MGR: P; let PH: P; let PHB2: P; let DOC: P; let NUR: P; let NURB2: P; let THR: P; let FO: P; let PU: P; let BPH: P; let BNUR: P;
let cotton: string; let gel: string; let toxin: string;
let G1: string; let ROOM: string; let APOTEK: string;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); PU = await person(A, "purchasing");
  MGR = await person(A, "manager", A.b1); PH = await person(A, "pharmacist", A.b1); PHB2 = await person(A, "pharmacist", A.b2);
  DOC = await person(A, "doctor", A.b1); NUR = await person(A, "nurse", A.b1); NURB2 = await person(A, "nurse", A.b2); THR = await person(A, "therapist", A.b1);
  FO = await person(A, "fo_cashier", A.b1);
  BPH = await person(B, "pharmacist", B.b1); BNUR = await person(B, "nurse", B.b1);
  const pub = async (kind: "material" | "product", c: string, name: string) =>
    (await as(OWN, (db) => publish(db, { kind, code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
  const item = async (catalogItemId: string, unit: string, vial?: string) =>
    (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId, unit, ...(vial ? { vialSize: vial, openedUseHours: 24 } : {}), storage: "ruang", highValue: false, active: true }))).itemId;
  cotton = await item(await pub("material", "SIS-KAP", "Kapas"), "pak");
  gel = await item(await pub("material", "SIS-GEL", "Gel USG"), "ml");
  toxin = await item(await pub("product", "SIS-TOX", "Toksin"), "U", "100");
  await as(PH, (db) => setItemClass(db, key(), cotton, "bulk"));
  await as(PU, (db) => setItemClass(db, key(), toxin, "precise"));
  G1 = await gudang(A.b1);
  ROOM = (await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Ruang Tindakan 1", kind: "ruang" }))).depotId;
  APOTEK = (await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Apotek", kind: "apotek" }))).depotId;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

const receive = (itemId: string, batchNo: string, quantity: string, expiry = day(200)) =>
  as(PH, (db) => receiveStock(db, key(), null, { itemId, batchNo, expiry, quantity, reason: "stok_awal" })).then((r) => r.batchId);
async function issued(v: string, lines: { itemId: string; quantity: string }[]): Promise<string> {
  const { requestId } = await as(NUR, (db) => requestMaterials(db, key(), { visitId: v, roomDepotId: ROOM, lines }));
  await as(PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: G1 }));
  return requestId;
}
const sums = async (id: string) => {
  const r = await as(NUR, (db) => getLeftover(db, id));
  return Object.fromEntries(r.lines.map((l) => [l.name, lineSums(r, l)]));
};
const balanced = async (id: string) => {
  for (const [name, s] of Object.entries(await sums(id))) expect(s.used + s.returned + s.discarded + s.pending + s.left + s.gone, name).toBeCloseTo(s.issued, 4);
};
/** What is left of each line that has something left. */
const lefts = (r: Leftover) => r.lines.map((l) => leftOf(r, l.id)).filter((q) => q > 0);
const reason = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e as { reason?: string }).reason ?? `raw:${e.code ?? e.message}`);
const waiting = async (id: string) => (await as(PH, (db) => returnList(db))).returns.find((x) => x.id === id);

describe("issued = used + returned + discarded", () => {
  it("a request with leftovers: listed only after the use is recorded, then split over a return and a discard until nothing is left", async () => {
    await receive(gel, "GEL-S1", "100");
    const v = await visit(A);
    const id = await issued(v, [{ itemId: gel, quantity: "10" }]);
    // Before the treatment result the material is still for the treatment: not a leftover.
    expect((await as(NUR, (db) => leftoverList(db))).requests.map((r) => r.id)).not.toContain(id);
    expect((await as(NUR, (db) => getLeftover(db, id))).ready).toBe(false);
    await as(NUR, (db) => consumeMaterials(db, key(), id, [{ itemId: gel, quantity: "4" }]));
    for (const p of [NUR, DOC, THR]) {
      const l = (await as(p, (db) => leftoverList(db))).requests.find((r) => r.id === id)!;
      expect([l.ready, l.patient_name, lefts(l)]).toEqual([true, "Pasien Bahan", [6]]);
    }
    const k = key();
    const { returnId } = await as(NUR, (db) => proposeReturn(db, k, id, { condition: "unopened", lines: [{ itemId: gel, quantity: "5" }] }));
    expect((await as(NUR, (db) => proposeReturn(db, k, id, { condition: "unopened", lines: [{ itemId: gel, quantity: "5" }] }))).returnId).toBe(returnId); // replay
    expect(await sums(id)).toEqual({ "Gel USG": { issued: 10, used: 4, returned: 0, discarded: 0, pending: 5, left: 1, gone: 0 } });
    // More than what is left is refused; the rest is discarded in the room with a reason.
    expect(await code(as(NUR, (db) => wasteMaterials(db, key(), id, { reason: "Tumpah", lines: [{ itemId: gel, quantity: "2" }] })))).toBe("ERR_STOCK_INSUFFICIENT");
    await as(THR, (db) => wasteMaterials(db, key(), id, { reason: "Tumpah di meja", lines: [{ itemId: gel, quantity: "1" }] }));
    // Nothing is left for the room, but the return still waits: the request stays on the list.
    const l = (await as(NUR, (db) => leftoverList(db))).requests.find((r) => r.id === id)!;
    expect([lefts(l), l.moves.map((m) => [m.kind, m.state, m.reason, m.lines.map((x) => x.quantity)])]).toEqual([[], [["return", "pending", null, [5]], ["waste", "waste", "Tumpah di meja", [1]]]]);
    await as(PH, (db) => decideReturn(db, key(), returnId, "usable", APOTEK));
    expect(await sums(id)).toEqual({ "Gel USG": { issued: 10, used: 4, returned: 5, discarded: 1, pending: 0, left: 0, gone: 0 } });
    expect((await as(NUR, (db) => getLeftover(db, id))).state).toBe("reconciled");
    expect((await as(NUR, (db) => leftoverList(db))).requests.map((r) => r.id)).not.toContain(id);
    await balanced(id);
    await invariant();
    // Every command leaves an audit row: who and what kind, never the material, the patient or the reason typed.
    const waste = l.moves.find((m) => m.kind === "waste")!.id;
    expect((await h.admin.query(`select reason_code, staff_id, acting_role, outcome, reason from audit_events where object_id = any($1::uuid[]) order by seq`, [[returnId, waste]])).rows).toEqual([
      { reason_code: "material_return_proposed", staff_id: NUR.staffId, acting_role: "nurse", outcome: "success", reason: null },
      { reason_code: "material_wasted", staff_id: THR.staffId, acting_role: "therapist", outcome: "success", reason: null },
      { reason_code: "material_return_usable", staff_id: PH.staffId, acting_role: "pharmacist", outcome: "success", reason: null },
    ]);
  });

  it("a closed visit without a recorded use: everything issued is a leftover; a used pack belongs to the room counts and is never one", async () => {
    await receive(cotton, "KAP-S1", "20");
    const v = await visit(A);
    const id = await issued(v, [{ itemId: gel, quantity: "3" }, { itemId: cotton, quantity: "1" }]);
    await h.admin.query(`set session_replication_role = replica`);
    await h.admin.query(`update visits set closed_at = clock_timestamp(), closed_by = checked_in_by where id = $1`, [v]).finally(() => h.admin.query(`set session_replication_role = origin`));
    const r = (await as(NUR, (db) => leftoverList(db))).requests.find((x) => x.id === id)!;
    expect([r.visit_closed, r.consumed_at, lefts(r).sort()]).toEqual([true, null, [1, 3]]);
    await as(NUR, (db) => wasteMaterials(db, key(), id, { reason: "Terbuka di ruang", lines: [{ itemId: gel, quantity: "3" }, { itemId: cotton, quantity: "1" }] }));
    expect((await as(NUR, (db) => getLeftover(db, id))).state).toBe("reconciled");
    await balanced(id);

    const id2 = await issued(await visit(A), [{ itemId: gel, quantity: "3" }, { itemId: cotton, quantity: "1" }]);
    await as(NUR, (db) => consumeMaterials(db, key(), id2, [{ itemId: gel, quantity: "1" }, { itemId: cotton, quantity: "0.2" }]));
    const r2 = (await as(NUR, (db) => leftoverList(db))).requests.find((x) => x.id === id2)!;
    expect(lefts(r2)).toEqual([2]); // the gel only
    expect(await sums(id2)).toEqual({
      "Gel USG": { issued: 3, used: 1, returned: 0, discarded: 0, pending: 0, left: 2, gone: 0 }, Kapas: { issued: 1, used: 1, returned: 0, discarded: 0, pending: 0, left: 0, gone: 0 },
    });
    await balanced(id2);
  });
});

describe("the pharmacist's waiting list", () => {
  it("every pending return, oldest first, with what and from where; only the pharmacist decides; a decided one leaves", async () => {
    const id = await issued(await visit(A), [{ itemId: gel, quantity: "8" }]);
    await as(NUR, (db) => consumeMaterials(db, key(), id, [{ itemId: gel, quantity: "2" }]));
    const { returnId: r1 } = await as(NUR, (db) => proposeReturn(db, key(), id, { condition: "unopened", lines: [{ itemId: gel, quantity: "2" }] }));
    const { returnId: r2 } = await as(NUR, (db) => proposeReturn(db, key(), id, { condition: "damaged", lines: [{ itemId: gel, quantity: "4" }] }));
    const list = await as(PH, (db) => returnList(db));
    const mine = list.returns.filter((x) => x.request_id === id);
    expect(mine.map((x) => [x.id, x.condition, x.room, x.blocked, x.lines.map((l) => [l.name, l.unit, l.batch_no, l.quantity])])).toEqual([
      [r1, "unopened", "Ruang Tindakan 1", null, [["Gel USG", "ml", "GEL-S1", 2]]],
      [r2, "damaged", "Ruang Tindakan 1", "damaged", [["Gel USG", "ml", "GEL-S1", 4]]],
    ]);
    expect(list.depots.map((d) => d.id)).toEqual([G1, APOTEK]); // the main store first, never a treatment room
    expect(await code(as(MGR, (db) => decideReturn(db, key(), r1, "waste", null)))).toBe("ERR_FORBIDDEN");
    await as(PH, (db) => decideReturn(db, key(), r1, "usable", G1));
    await as(PH, (db) => decideReturn(db, key(), r2, "waste", null));
    expect((await as(PH, (db) => returnList(db))).returns.filter((x) => x.request_id === id)).toEqual([]);
    expect(await sums(id)).toEqual({ "Gel USG": { issued: 8, used: 2, returned: 2, discarded: 4, pending: 0, left: 0, gone: 0 } });
    await balanced(id);
    await invariant();
  });

  it("a batch recalled while it waits cannot go back to stock", async () => {
    const b = await receive(gel, "GEL-RC", "10", day(20)); // first to expire: issued first
    const id = await issued(await visit(A), [{ itemId: gel, quantity: "6" }]);
    await as(NUR, (db) => consumeMaterials(db, key(), id, [{ itemId: gel, quantity: "0" }]));
    const { returnId } = await as(NUR, (db) => proposeReturn(db, key(), id, { condition: "unopened", lines: [{ itemId: gel, quantity: "6" }] }));
    expect((await waiting(returnId))!.blocked).toBeNull();
    await as(PH, (db) => holdBatch(db, key(), b, "recalled", "Penarikan pabrik"));
    expect((await waiting(returnId))!.blocked).toBe("recalled");
    expect(await code(as(PH, (db) => decideReturn(db, key(), returnId, "usable", G1)))).toBe("ERR_STOCK_UNFIT");
    await as(PH, (db) => decideReturn(db, key(), returnId, "waste", null));
    await invariant();
  });
});

describe("an opened vial cannot return to stock", () => {
  it("said opened: refused even when the room holds sealed vials of the batch; discarded instead", async () => {
    await receive(toxin, "TOX-S1", "300", day(30));
    const id = await issued(await visit(A), [{ itemId: toxin, quantity: "200" }]);
    const batch = (await h.admin.query(`select batch_id from material_issue_lines where request_id = $1`, [id])).rows[0].batch_id as string;
    await as(NUR, (db) => consumeMaterials(db, key(), id, [{ itemId: toxin, quantity: "0" }]));
    const { returnId } = await as(NUR, (db) => proposeReturn(db, key(), id, { condition: "opened", lines: [{ itemId: toxin, quantity: "100", batchId: batch }] }));
    expect((await waiting(returnId))!.blocked).toBe("opened");
    const before = [await held(G1, batch), await held(ROOM, batch)];
    expect(await code(as(PH, (db) => decideReturn(db, key(), returnId, "usable", G1)))).toBe("ERR_INVALID_INPUT");
    expect([await held(G1, batch), await held(ROOM, batch)]).toEqual(before); // nothing moved
    await as(PH, (db) => decideReturn(db, key(), returnId, "waste", null));
    // The other vial, sealed, does go back.
    const { returnId: ok } = await as(NUR, (db) => proposeReturn(db, key(), id, { condition: "unopened", lines: [{ itemId: toxin, quantity: "100", batchId: batch }] }));
    expect((await waiting(ok))!.blocked).toBeNull();
    await as(PH, (db) => decideReturn(db, key(), ok, "usable", G1));
    expect(await sums(id)).toEqual({ Toksin: { issued: 200, used: 0, returned: 100, discarded: 100, pending: 0, left: 0, gone: 0 } });
    await balanced(id);
    await invariant();
  });

  it("a part of a vial the pharmacy had opened, said unopened: refused; it can only be discarded", async () => {
    const b = await receive(toxin, "TOX-S2", "100", day(10));
    await as(PH, (db) => openVialIn(db, key(), b, G1)); // opened in the store: the room receives a part of it, still an opened vial
    const id = await issued(await visit(A), [{ itemId: toxin, quantity: "40" }]);
    expect(await held(ROOM, b)).toBe(40);
    const open = async () => (await h.admin.query(`select depot_id = $2 as room, remaining::int r, opened_at, use_by from opened_vials where batch_id = $1 and state = 'open' order by 1`, [b, ROOM])).rows;
    const [store, room] = await open(); // 0314: the same opening and use-by time in the room
    expect([store.r, room]).toEqual([60, { ...store, room: true, r: 40 }]);
    await as(NUR, (db) => consumeMaterials(db, key(), id, [{ itemId: toxin, quantity: "10", batchId: b }]));
    // Told when it is recorded: a return cannot be withdrawn.
    for (const f of [proposeReturn, returnLeftovers] as ((...a: Parameters<typeof proposeReturn>) => Promise<unknown>)[]) {
      expect(await reason(as(NUR, (db) => f(db, key(), id, { condition: "unopened", lines: [{ itemId: toxin, quantity: "30", batchId: b }] })))).toBe("part_vial");
    }
    // One recorded before the rule existed (the guard off): still refused at the decision.
    await h.admin.query(`alter table material_return_lines disable trigger material_return_lines_leftover`);
    const { returnId } = await as(NUR, (db) => proposeReturn(db, key(), id, { condition: "unopened", lines: [{ itemId: toxin, quantity: "30", batchId: b }] }))
      .finally(() => h.admin.query(`alter table material_return_lines enable always trigger material_return_lines_leftover`));
    expect((await waiting(returnId))!.blocked).toBe("part_vial");
    expect(await code(as(PH, (db) => decideReturn(db, key(), returnId, "usable", G1)))).toBe("ERR_STOCK_INSUFFICIENT"); // 0314: the room holds no sealed stock of it
    // The rule is the database's, not the function's: the row itself refuses it.
    expect(await h.admin.query(`update material_returns set state = 'usable', to_depot_id = $2, decided_by = $3, decided_as = 'pharmacist', decided_at = now() where id = $1`, [returnId, G1, PH.staffId])
      .then(() => "ok", (e) => e.code)).toBe("22023");
    await as(PH, (db) => decideReturn(db, key(), returnId, "waste", null));
    expect(await held(ROOM, b)).toBe(0);
    await as(PH, (db) => holdBatch(db, key(), b, "quarantined", "Uji selesai")); // the opened rest in the store: out of the way of the next tests
    await balanced(id);
    await invariant();
  });
});

// 0314 (r-stock, outside review; rules 149 and 165): the use-by of a vial opened in the store goes with its part into the room.
describe("a part of a vial opened in the store", () => {
  it("is refused in the room after its use-by; a second part joins the first; a lapsed vial there holds up the next issue", async () => {
    const b = await receive(toxin, "TOX-UB", "100", day(4));
    await as(PH, (db) => openVialIn(db, key(), b, G1));
    const [one, two] = [await issued(await visit(A), [{ itemId: toxin, quantity: "20" }]), await issued(await visit(A), [{ itemId: toxin, quantity: "30" }])];
    const room = async () => (await h.admin.query(`select state, remaining::int r from opened_vials where batch_id = $1 and depot_id = $2 order by opened_at, state desc, id`, [b, ROOM])).rows;
    expect((await room()).filter((v) => v.state === "open")).toEqual([{ state: "open", r: 50 }]);
    await as(NUR, (db) => consumeMaterials(db, key(), one, [{ itemId: toxin, quantity: "5", batchId: b }]));
    await h.admin.query(`alter table opened_vials disable trigger opened_vials_guard`);
    await h.admin.query(`update opened_vials set opened_at = now() - interval '2 days', use_by = now() - interval '1 day' where batch_id = $1 and depot_id = $2 and state = 'open'`, [b, ROOM]);
    await h.admin.query(`alter table opened_vials enable always trigger opened_vials_guard`);
    expect(await reason(as(NUR, (db) => consumeMaterials(db, key(), two, [{ itemId: toxin, quantity: "30", batchId: b }])))).toBe("vial_lapsed");
    expect(await reason(issued(await visit(A), [{ itemId: toxin, quantity: "10" }]))).toBe("a lapsed vial is open");
    expect([await held(G1, b), await held(ROOM, b)]).toEqual([50, 45]);
    await as(PH, (db) => holdBatch(db, key(), b, "quarantined", "Uji selesai"));
    await invariant();
  });
});

describe("one return per material and batch", () => {
  it("unopened takes whole vials only: the opened batch that expires first is passed over; a named opened batch is refused; nothing is half recorded", async () => {
    const a = await receive(toxin, "TOX-A1", "100", day(5));
    const b = await receive(toxin, "TOX-B1", "100", day(6));
    const id = await issued(await visit(A), [{ itemId: toxin, quantity: "200" }]);
    await as(NUR, (db) => consumeMaterials(db, key(), id, [{ itemId: toxin, quantity: "40", batchId: a }])); // left: A 60 (opened), B 100 (sealed)
    const unopened = (quantity: string, batchId?: string) => reason(as(NUR, (db) => returnLeftovers(db, key(), id, { condition: "unopened", lines: [{ itemId: toxin, quantity, batchId }] })));
    expect([await unopened("160"), await unopened("200"), await unopened("100", a)]).toEqual(["part_vial", "not_sealed", "not_sealed"]);
    expect((await as(NUR, (db) => getLeftover(db, id))).moves).toEqual([]);
    // The database refuses the split over both batches whoever writes it.
    expect(await reason(as(NUR, (db) => proposeReturn(db, key(), id, { condition: "unopened", lines: [{ itemId: toxin, quantity: "100" }] })))).toBe("part_vial");
    const k = key();
    const send = () => as(NUR, (db) => returnLeftovers(db, k, id, { condition: "unopened", lines: [{ itemId: toxin, quantity: "100" }] }));
    const { returnIds } = await send();
    expect(await send()).toEqual({ returnIds, replayed: true });
    expect(returnIds).toHaveLength(1);
    expect(await waiting(returnIds[0])).toMatchObject({ blocked: null, lines: [{ batch_no: "TOX-B1", quantity: 100 }] });
    await as(PH, (db) => decideReturn(db, key(), returnIds[0], "usable", G1));
    await as(NUR, (db) => wasteMaterials(db, key(), id, { reason: "Sisa vial terbuka", lines: [{ itemId: toxin, quantity: "60" }] }));
    expect([await held(ROOM, a), await held(ROOM, b), await held(G1, b)]).toEqual([0, 0, 100]);
    expect(await sums(id)).toEqual({ Toksin: { issued: 200, used: 40, returned: 100, discarded: 60, pending: 0, left: 0, gone: 0 } });
    await as(PH, (db) => holdBatch(db, key(), b, "quarantined", "Uji selesai")); // out of the way of the next tests
    await invariant();
  });

  it("a recalled batch does not take the other materials of the form with it", async () => {
    const b = await receive(toxin, "TOX-RC", "100", day(7));
    await receive(gel, "GEL-OK", "10", day(15));
    const id = await issued(await visit(A), [{ itemId: toxin, quantity: "100" }, { itemId: gel, quantity: "10" }]);
    await as(NUR, (db) => consumeMaterials(db, key(), id, [{ itemId: toxin, quantity: "0" }, { itemId: gel, quantity: "0" }]));
    const { returnIds } = await as(NUR, (db) => returnLeftovers(db, key(), id, { condition: "unopened", lines: [{ itemId: toxin, quantity: "100" }, { itemId: gel, quantity: "10" }] }));
    expect(returnIds).toHaveLength(2);
    await as(PH, (db) => holdBatch(db, key(), b, "recalled", "Penarikan pabrik"));
    const rows = await Promise.all(returnIds.map(waiting));
    expect(rows.map((x) => [x!.lines.map((l) => l.name), x!.blocked]).sort()).toEqual([[["Gel USG"], null], [["Toksin"], "recalled"]]);
    for (const x of rows) await as(PH, (db) => decideReturn(db, key(), x!.id, x!.blocked ? "waste" : "usable", x!.blocked ? null : G1));
    expect(await sums(id)).toMatchObject({ "Gel USG": { returned: 10, left: 0 }, Toksin: { discarded: 100, left: 0 } });
    await invariant();
  });

  it("a whole vial that is open in the room is not unopened, though nothing was used from it", async () => {
    const b = await receive(toxin, "TOX-OP", "100", day(8));
    const id = await issued(await visit(A), [{ itemId: toxin, quantity: "100" }]);
    await as(PH, (db) => openVialIn(db, key(), b, ROOM));
    await as(NUR, (db) => consumeMaterials(db, key(), id, [{ itemId: toxin, quantity: "0" }]));
    expect(await reason(as(NUR, (db) => returnLeftovers(db, key(), id, { condition: "unopened", lines: [{ itemId: toxin, quantity: "100" }] })))).toBe("not_sealed");
    await as(NUR, (db) => wasteMaterials(db, key(), id, { reason: "Vial terbuka", lines: [{ itemId: toxin, quantity: "100" }] }));
    expect(await held(ROOM, b)).toBe(0);
    await invariant();
  });
});

describe("nothing leaves the room twice", () => {
  let WIT: P; let n2 = 0;
  const lapse = async (vial: string) => {
    await h.admin.query(`alter table opened_vials disable trigger opened_vials_guard`);
    await h.admin.query(`update opened_vials set opened_at = now() - interval '2 days', use_by = now() - interval '1 day' where id = $1`, [vial]);
    await h.admin.query(`alter table opened_vials enable always trigger opened_vials_guard`);
  };
  const dispose = (vialId: string) => as(PH, (db) => disposeVial(db, key(), { vialId, witnessId: WIT.staffId, reason: "Lewat batas pakai" }));
  /** Two requests of one batch of an item of its own (first expiry first never reaches another case's stock): the first used 40 of an opened vial (60 left), the second (when asked for) holds a sealed vial. */
  async function opened(second: boolean, unitCost: number | null = 1_000) {
    const r = { itemId: await vialItem(), batchNo: `LV-${++n2}`, expiry: day(30 + n2), quantity: second ? "200" : "100", reason: "stok_awal" as const };
    const b = (await as(PH, (db) => (unitCost === null ? receiveStock(db, key(), null, r) : receiveCosted(db, key(), null, { ...r, unitCost })))).batchId;
    const take = async () => issued(await visit(A), [{ itemId: r.itemId, quantity: "100" }]);
    const r1 = await take();
    const r2 = second ? await take() : null;
    const { vialId } = await as(PH, (db) => openVialIn(db, key(), b, ROOM));
    await as(NUR, (db) => consumeMaterials(db, key(), r1, [{ itemId: r.itemId, quantity: "40" }]));
    if (r2) await as(NUR, (db) => consumeMaterials(db, key(), r2, [{ itemId: r.itemId, quantity: "0" }]));
    await lapse(vialId);
    return { b, r1, r2: r2!, vialId, item: r.itemId };
  }
  const vialItem = async () => {
    const { itemId } = await as(OWN, (db) => publish(db, { kind: "material", code: `SIS-V${n2}` }, { name: "Toksin Murah", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"));
    return (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: itemId, unit: "U", vialSize: "100", openedUseHours: 24, storage: "ruang", highValue: false, active: true }))).itemId;
  };
  const listed = async (id: string) => (await as(NUR, (db) => leftoverList(db))).requests.find((r) => r.id === id);
  const discard = (id: string, itemId: string, quantity: string) => as(NUR, (db) => wasteMaterials(db, key(), id, { reason: "Sisa vial", lines: [{ itemId, quantity }] }));
  beforeAll(async () => {
    WIT = await person(A, "manager", A.b1);
  });

  it("a vial the pharmacist disposed of is no leftover any more, and the sealed vial beside it stays", async () => {
    const x = await opened(true);
    expect(lefts((await listed(x.r1))!)).toEqual([60]);
    expect((await dispose(x.vialId)).state).toBe("posted");
    expect(await held(ROOM, x.b)).toBe(100);
    expect(await listed(x.r1)).toBeUndefined();
    expect(await sums(x.r1)).toEqual({ "Toksin Murah": { issued: 100, used: 40, returned: 0, discarded: 0, pending: 0, left: 0, gone: 60 } });
    expect(await reason(discard(x.r1, x.item, "60"))).toBe("gone");
    expect(await code(as(NUR, (db) => returnLeftovers(db, key(), x.r1, { condition: "opened", lines: [{ itemId: x.item, quantity: "60" }] })))).toBe("ERR_STOCK_INSUFFICIENT");
    expect(await held(ROOM, x.b)).toBe(100);
    expect(lefts((await listed(x.r2))!)).toEqual([100]);
    const { returnIds } = await as(NUR, (db) => returnLeftovers(db, key(), x.r2, { condition: "unopened", lines: [{ itemId: x.item, quantity: "100" }] }));
    await as(PH, (db) => decideReturn(db, key(), returnIds[0], "usable", G1));
    expect([await held(ROOM, x.b), await held(G1, x.b)]).toEqual([0, 100]);
    await balanced(x.r1);
    await invariant();
  });

  it("without a second vial the request leaves the list too; stock the room got from elsewhere does not hide it", async () => {
    const x = await opened(false);
    const b2 = await opened(false);
    // plain receipt at the average: the costed opening is closed for an item that moved (0217)
    await as(PH, (db) => receiveStock(db, key(), null, { itemId: b2.item, batchNo: `LV-${n2}`, expiry: day(30 + n2), quantity: "100", reason: "stok_awal" }));
    await as(PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: G1, toDepotId: ROOM, lines: [{ batchId: b2.b, quantity: "100" }] })); // a loose sealed vial, no request
    await dispose(x.vialId);
    await dispose(b2.vialId);
    expect([await held(ROOM, x.b), await held(ROOM, b2.b)]).toEqual([0, 100]);
    expect([await listed(x.r1), await listed(b2.r1)]).toEqual([undefined, undefined]);
    expect(await reason(discard(b2.r1, b2.item, "60"))).toBe("gone");
  });

  it("a vial waiting for its disposal is not recorded again; after a rejection it is a leftover once more", async () => {
    const x = await opened(true, null); // no purchase price: the disposal waits for approval
    const d = await dispose(x.vialId);
    expect(d.state).toBe("pending_approval");
    expect(await listed(x.r1)).toBeUndefined();
    expect(await reason(discard(x.r1, x.item, "60"))).toBe("vial_disposal_pending");
    expect(await reason(as(NUR, (db) => proposeReturn(db, key(), x.r1, { condition: "opened", lines: [{ itemId: x.item, quantity: "60" }] })))).toBe("vial_disposal_pending");
    const ap = (await h.admin.query(`select approval_id from stock_disposals where id = $1`, [d.id])).rows[0].approval_id as string;
    await as(OWN, (db) => decideApproval(db, ap, false, "Masih dipakai"));
    expect(lefts((await listed(x.r1))!)).toEqual([60]);
    await discard(x.r1, x.item, "60");
    expect(await held(ROOM, x.b)).toBe(100);
    await invariant();
  });

  it("a leftover already handed back is decided first: its vial, and its batch, cannot be disposed of as well", async () => {
    const x = await opened(true);
    const { returnIds } = await as(NUR, (db) => returnLeftovers(db, key(), x.r1, { condition: "opened", lines: [{ itemId: x.item, quantity: "60" }] }));
    expect(await reason(dispose(x.vialId))).toBe("a return of this batch waits for a decision");
    await as(PH, (db) => holdBatch(db, key(), x.b, "recalled", "Penarikan pabrik"));
    const batch = (quantity: string) => as(PH, (db) => disposeBatch(db, key(), { batchId: x.b, quantity, witnessId: WIT.staffId, reason: "Ditarik pabrik" }));
    expect(await reason(batch("160"))).toBe("a return of this batch waits for a decision");
    await as(PH, (db) => decideReturn(db, key(), returnIds[0], "waste", null));
    expect(await held(ROOM, x.b)).toBe(100);
    const d = await batch("100"); // Pemusnahan takes the room's sealed vial: the second request has nothing left to record
    if (d.state === "pending_approval") await as(OWN, async (db) => decideApproval(db, (await h.admin.query(`select approval_id from stock_disposals where id = $1`, [d.id])).rows[0].approval_id, true));
    expect(await held(ROOM, x.b)).toBe(0);
    expect(await listed(x.r2)).toBeUndefined();
    await invariant();
  });

  it("stock moved out of the room is no leftover there; the oldest request gives it up", async () => {
    const b = await receive(gel, "GEL-MV", "20", day(4));
    const take = async () => {
      const id = await issued(await visit(A), [{ itemId: gel, quantity: "10" }]);
      await as(NUR, (db) => consumeMaterials(db, key(), id, [{ itemId: gel, quantity: "4" }]));
      return id;
    };
    const [r1, r2] = [await take(), await take()];
    await as(PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: ROOM, toDepotId: G1, lines: [{ batchId: b, quantity: "8" }] })); // 12 held, 4 stay
    expect([await listed(r1), lefts((await listed(r2))!)]).toEqual([undefined, [4]]);
    expect(await reason(discard(r2, gel, "6"))).toBe("gone");
    await discard(r2, gel, "4");
    expect(await held(ROOM, b)).toBe(0);
    await balanced(r1);
    await balanced(r2);
  });

  it("two decisions at once, a replay, a return against a discard: each quantity moves once", async () => {
    await receive(gel, "GEL-RACE", "9", day(3)); // first to expire: one batch
    const id = await issued(await visit(A), [{ itemId: gel, quantity: "9" }]);
    await as(NUR, (db) => consumeMaterials(db, key(), id, [{ itemId: gel, quantity: "0" }]));
    const race = await Promise.allSettled([discard(id, gel, "6"), as(DOC, (db) => returnLeftovers(db, key(), id, { condition: "unopened", lines: [{ itemId: gel, quantity: "6" }] }))]);
    expect(race.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    const k = key();
    const w = () => as(NUR, (db) => wasteMaterials(db, k, id, { reason: "Tumpah", lines: [{ itemId: gel, quantity: "1" }] }));
    const once = await w();
    expect(await w()).toEqual({ wasteId: once.wasteId, replayed: true });
    const { returnIds } = await as(NUR, (db) => returnLeftovers(db, key(), id, { condition: "unopened", lines: [{ itemId: gel, quantity: "2" }] }));
    expect(returnIds).toHaveLength(1);
    const rid = returnIds[0];
    // A treatment room, another branch's depot and another clinic's are no destination.
    const [g2, gb] = [await gudang(A.b2), await gudang(B.b1)];
    expect([await code(as(PH, (db) => decideReturn(db, key(), rid, "usable", ROOM))), await code(as(PH, (db) => decideReturn(db, key(), rid, "usable", g2))), await code(as(PH, (db) => decideReturn(db, key(), rid, "usable", gb)))])
      .toEqual(["ERR_INVALID_INPUT", "ERR_NOT_FOUND", "ERR_NOT_FOUND"]);
    const before = (await h.admin.query(`select sum(quantity)::float q from batch_holdings where depot_id = $1 and item_id = $2`, [G1, gel])).rows[0].q as number;
    const [d1, d2] = [key(), key()];
    const decided = await Promise.all([d1, d2].map((x) => code(as(PH, (db) => decideReturn(db, x, rid, "usable", G1)))));
    expect([...decided].sort()).toEqual(["ERR_VERSION_CONFLICT", "ok"]);
    const won = decided[0] === "ok" ? d1 : d2;
    expect((await as(PH, (db) => decideReturn(db, won, rid, "usable", G1))).replayed).toBe(true);
    expect((await h.admin.query(`select sum(quantity)::float q from batch_holdings where depot_id = $1 and item_id = $2`, [G1, gel])).rows[0].q).toBe(before + 2);
    await balanced(id);
    await invariant();
  });
});

describe("roles, branches and tenants", () => {
  it("leftovers: the room roles of the branch only; the waiting list: the pharmacist of the branch only", async () => {
    const id = await issued(await visit(A), [{ itemId: gel, quantity: "2" }]);
    await as(NUR, (db) => consumeMaterials(db, key(), id, [{ itemId: gel, quantity: "1" }]));
    const { returnId } = await as(NUR, (db) => proposeReturn(db, key(), id, { condition: "unopened", lines: [{ itemId: gel, quantity: "1" }] }));
    for (const p of [PH, MGR, FO, OWN, PU]) {
      expect(await code(as(p, (db) => leftoverList(db)))).toBe("ERR_FORBIDDEN");
      expect(await code(as(p, (db) => getLeftover(db, id)))).toBe("ERR_FORBIDDEN");
    }
    for (const p of [NUR, DOC, THR, MGR, FO, OWN, PU]) expect(await code(as(p, (db) => returnList(db)))).toBe("ERR_FORBIDDEN");
    // Another branch and another clinic: nothing in the lists, not found by id, no decision.
    for (const p of [NURB2, BNUR]) {
      expect((await as(p, (db) => leftoverList(db)))).toEqual({ total: 0, requests: [] });
      expect(await code(as(p, (db) => getLeftover(db, id)))).toBe("ERR_NOT_FOUND");
    }
    for (const p of [PHB2, BPH]) {
      expect((await as(p, (db) => returnList(db))).returns).toEqual([]);
      expect(await code(as(p, (db) => decideReturn(db, key(), returnId, "waste", null)))).toBe("ERR_NOT_FOUND");
    }
    expect((await waiting(returnId))!.id).toBe(returnId);
  });

  // 0212: Ringkasan Apotek counts the waiting returns itself; it read returnList, which waits for the clinic's staff_access lock.
  it("the pharmacist's home counts exactly the returns the waiting list shows, and answers while a writer holds the staff_access lock", async () => {
    const home = async (p: P) => (await as(p, async (db) => { await db.query("set local lock_timeout = '1s'"); return roleHome(db); })) as ApotekHome;
    const before = { b2: (await home(PHB2)).returns_waiting, other: (await home(BPH)).returns_waiting };
    const id = await issued(await visit(A), [{ itemId: gel, quantity: "2" }]);
    await as(NUR, (db) => consumeMaterials(db, key(), id, [{ itemId: gel, quantity: "1" }]));
    const { returnId } = await as(NUR, (db) => proposeReturn(db, key(), id, { condition: "unopened", lines: [{ itemId: gel, quantity: "1" }] }));
    const listed = (await as(PH, (db) => returnList(db))).returns.length;
    expect(listed).toBeGreaterThan(0);
    const c = await owner.connect();
    try {
      await c.query("begin");
      await c.query(`select pg_advisory_xact_lock(hashtextextended('staff_access:' || $1, 0))`, [A.tenantId]);
      expect((await home(PH)).returns_waiting).toBe(listed);
    } finally { await c.query("rollback"); c.release(); }
    // another branch and another clinic never see it; a role without the waiting list has no such figure
    expect([(await home(PHB2)).returns_waiting, (await home(BPH)).returns_waiting]).toEqual([before.b2, before.other]);
    expect([before.b2, before.other]).toEqual([(await as(PHB2, (db) => returnList(db))).returns.length, (await as(BPH, (db) => returnList(db))).returns.length]);
    for (const p of [NUR, DOC, THR, MGR, FO]) expect(await code(home(p))).toBe("ERR_FORBIDDEN");
    for (const p of [OWN, PU]) expect(await home(p)).not.toHaveProperty("returns_waiting");
    await as(PH, (db) => decideReturn(db, key(), returnId, "waste", null));
    expect((await home(PH)).returns_waiting).toBe(listed - 1);
  });
});

// Outside review of stock (r-stock): what the reviewer claimed and the first build let through.
describe("outside review: use and return of issued material", () => {
  it("a precise line of two batches that was used up is recorded without naming a batch; with something left the batch is still named", async () => {
    const [a, b] = [await receive(toxin, "TOX-2A", "100", day(3)), await receive(toxin, "TOX-2B", "100", day(4))];
    const id = await issued(await visit(A), [{ itemId: toxin, quantity: "200" }]);
    expect(await code(as(NUR, (db) => consumeMaterials(db, key(), id, [{ itemId: toxin, quantity: "150" }])))).toBe("ERR_INVALID_INPUT");
    await as(NUR, (db) => consumeMaterials(db, key(), id, [{ itemId: toxin, quantity: "200" }]));
    expect([await held(ROOM, a), await held(ROOM, b)]).toEqual([0, 0]);
    expect(await sums(id)).toEqual({ Toksin: { issued: 200, used: 200, returned: 0, discarded: 0, pending: 0, left: 0, gone: 0 } });
    await invariant();
  });
  it("a treatment room is no source of an issue: what lies there may wait for the decision on its return", async () => {
    const b = await receive(gel, "GEL-SRC", "6", day(2));
    const id = await issued(await visit(A), [{ itemId: gel, quantity: "6" }]);
    const { returnId } = await as(NUR, (db) => proposeReturn(db, key(), id, { condition: "damaged", lines: [{ itemId: gel, quantity: "6" }] }));
    const room2 = (await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Ruang Sumber", kind: "ruang" }))).depotId;
    const v = await visit(A);
    const { requestId } = await as(NUR, (db) => requestMaterials(db, key(), { visitId: v, roomDepotId: room2, lines: [{ itemId: gel, quantity: "6" }] }));
    expect(await reason(as(PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: ROOM })))).toBe("source depot");
    await as(PH, (db) => decideReturn(db, key(), returnId, "waste", null));
    expect(await held(ROOM, b)).toBe(0);
  });
  it("who handed it back does not decide, also not in another role", async () => {
    await receive(gel, "GEL-OWN", "5", day(12));
    const id = await issued(await visit(A), [{ itemId: gel, quantity: "2" }]);
    const rid = await assignRole(h.admin, { tenantId: A.tenantId, staffId: PH.staffId, role: "nurse" });
    await assignBranch(h.admin, { tenantId: A.tenantId, staffRoleId: rid, branchId: A.b1 });
    const { returnId } = await as({ ...PH, role: "nurse" }, (db) => proposeReturn(db, key(), id, { condition: "damaged", lines: [{ itemId: gel, quantity: "2" }] }));
    expect(await reason(as(PH, (db) => decideReturn(db, key(), returnId, "waste", null)))).toBe("own_return");
    const other = await person(A, "pharmacist", A.b1);
    await as(other, (db) => decideReturn(db, key(), returnId, "waste", null));
    await invariant();
  });
});

// One submit for the whole rest: some lines back to the pharmacist, the others discarded (settleLeftovers and leftoverAction).
describe("part back, part discarded, in one submit", () => {
  type Rest = { id: string; serum: string; tube: string; cream: string; tox: string; batch: Record<string, string> };
  let k3 = 0;
  /** A treated request of four materials of its own: serum 10 (4 used), tube 5 (1 used), cream 8 (none used), one vial of 100 U (40 used: opened). */
  async function rest(use = true): Promise<Rest> {
    const at = ++k3;
    const make = async (name: string, quantity: string, vial?: string) => {
      const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: `SEK-${name.slice(0, 3).toUpperCase()}${at}` }, { name: `${name} ${at}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
      const itemId = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: vial ? "U" : "ml", ...(vial ? { vialSize: vial, openedUseHours: 24 } : {}), storage: "ruang", highValue: false, active: true }))).itemId;
      return { itemId, batch: await receive(itemId, `${name.slice(0, 3).toUpperCase()}-${at}`, quantity) };
    };
    const [s, t, c, x] = [await make("Serum", "50"), await make("Tube", "50"), await make("Cream", "50"), await make("Vial", "100", "100")];
    const id = await issued(await visit(A), [{ itemId: s.itemId, quantity: "10" }, { itemId: t.itemId, quantity: "5" }, { itemId: c.itemId, quantity: "8" }, { itemId: x.itemId, quantity: "100" }]);
    if (use) await as(NUR, (db) => consumeMaterials(db, key(), id, [{ itemId: s.itemId, quantity: "4" }, { itemId: t.itemId, quantity: "1" }, { itemId: c.itemId, quantity: "0" }, { itemId: x.itemId, quantity: "40" }]));
    return { id, serum: s.itemId, tube: t.itemId, cream: c.itemId, tox: x.itemId, batch: { serum: s.batch, tube: t.batch, cream: c.batch, tox: x.batch } };
  }
  const settle = (p: P, k: string, id: string, lines: SettleLine[], why = "Sisa di mangkuk") => as(p, (db) => settleLeftovers(db, k, id, { reason: why, lines }));
  const line = (itemId: string, quantity: string, to: SettleLine["to"]): SettleLine => ({ itemId, quantity, to });
  const moves = async (id: string) => (await as(NUR, (db) => getLeftover(db, id))).moves.map((m) => `${m.kind}:${m.condition ?? "-"}:${m.lines.map((l) => l.quantity).join("+")}`).sort();
  /** Every row a submit can write for this request, and the keys it left. */
  const written = async (r: Rest) => (await h.admin.query(
    `select (select count(*)::int from material_returns where request_id = $1) as returns, (select count(*)::int from material_wastes where request_id = $1) as wastes,
            (select count(*)::int from stock_movements where batch_id = any($2::uuid[]) and kind = 'waste') as waste_moves,
            (select count(*)::int from domain_events where aggregate_id = $1 and type = 'StockWasted') as events,
            (select sum(quantity)::float from batch_holdings where depot_id = $3 and batch_id = any($2::uuid[])) as held`, [r.id, Object.values(r.batch), ROOM])).rows[0];
  const keys = async (k: string) => (await h.admin.query(`select command, key from idempotency_records where key like $1 || '%' order by 1, 2`, [k])).rows.length;

  it("each condition is its own return, the discards one discard with one reason; a line not chosen stays", async () => {
    const r = await rest();
    const out = await settle(NUR, key(), r.id, [line(r.serum, "6", "unopened"), line(r.tube, "4", "opened"), line(r.tox, "60", "waste")]);
    expect([out.returnIds.length, typeof out.wasteId, out.replayed]).toEqual([2, "string", false]);
    expect(await moves(r.id)).toEqual(["return:opened:4", "return:unopened:6", "waste:-:60"]);
    const l = (await as(NUR, (db) => leftoverList(db))).requests.find((x) => x.id === r.id)!;
    expect([lefts(l), l.moves.find((m) => m.kind === "waste")!.reason]).toEqual([[8], "Sisa di mangkuk"]); // the cream
    expect([await held(ROOM, r.batch.tox), await held(ROOM, r.batch.serum)]).toEqual([0, 6]); // a return leaves the room when the pharmacist decides
    // The opened tube never goes back to stock; the pharmacist can only discard it.
    const back = (await as(PH, (db) => returnList(db))).returns.filter((x) => x.request_id === r.id);
    const tube = back.find((x) => x.condition === "opened")!;
    expect([tube.blocked, await code(as(PH, (db) => decideReturn(db, key(), tube.id, "usable", G1)))]).toEqual(["opened", "ERR_INVALID_INPUT"]);
    await as(PH, (db) => decideReturn(db, key(), tube.id, "waste", null));
    await as(PH, (db) => decideReturn(db, key(), back.find((x) => x.condition === "unopened")!.id, "usable", G1));
    await settle(DOC, key(), r.id, [line(r.cream, "8", "waste")]);
    expect((await as(NUR, (db) => getLeftover(db, r.id))).state).toBe("reconciled");
    await balanced(r.id);
    await invariant();
  });

  it("everything or nothing: a refusal in any part leaves no row, no movement and no key", async () => {
    const r = await rest();
    const before = await written(r);
    const cases: [SettleLine[], string, string][] = [
      [[line(r.serum, "6", "unopened"), line(r.tube, "5", "waste")], "ERR_STOCK_INSUFFICIENT", "the discard, after a good return"],
      [[line(r.serum, "6", "unopened"), line(r.cream, "9", "damaged"), line(r.tube, "4", "waste")], "ERR_STOCK_INSUFFICIENT", "the second return"],
      [[line(r.tox, "60", "unopened"), line(r.tube, "4", "waste")], "ERR_INVALID_INPUT", "an opened vial said to be unopened"],
      [[line(r.serum, "6", "unopened"), line(gel, "1", "waste")], "ERR_INVALID_INPUT", "a material of another request"],
    ];
    for (const [lines, want, what] of cases) {
      const k = key();
      expect(await code(settle(NUR, k, r.id, lines)), what).toBe(want);
      expect(await written(r), what).toEqual(before);
      expect(await keys(k), what).toBe(0);
    }
    expect(await code(settle(NUR, key(), r.id, [line(r.serum, "6", "unopened"), line(r.tube, "4", "waste")], "x"))).toBe("ERR_INVALID_INPUT"); // no reason
    expect(await code(settle(NUR, key(), r.id, []))).toBe("ERR_INVALID_INPUT");
    expect(await written(r)).toEqual(before);
    // A caller that catches the refusal and commits keeps no half of it either.
    const kept = key();
    await as(NUR, (db) => settleLeftovers(db, kept, r.id, { reason: "Tumpah", lines: [line(r.serum, "6", "unopened"), line(r.tube, "5", "waste")] }).catch(() => undefined));
    expect(await written(r)).toEqual(before);
    // Only the refusal under the form's own key stays; no key of a part (":return:unopened", ":waste") does.
    expect((await h.admin.query(`select command, key, status, error_code from idempotency_records where key like $1 || '%'`, [kept])).rows)
      .toEqual([{ command: "material_leftover_settle", key: kept, status: "failed", error_code: "ERR_STOCK_INSUFFICIENT" }]);
  });

  it("a double click and a later replay write once; the same key with any other content is refused", async () => {
    const r = await rest();
    const k = key();
    const sent = [line(r.serum, "6", "unopened"), line(r.tube, "2", "waste")];
    const [a, b] = await Promise.all([settle(NUR, k, r.id, sent), settle(NUR, k, r.id, sent)]);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    expect([b.returnIds, b.wasteId]).toEqual([a.returnIds, a.wasteId]);
    const once = await written(r);
    expect(once).toMatchObject({ returns: 1, wastes: 1, waste_moves: 1, events: 1 });
    expect((await settle(NUR, k, r.id, sent)).replayed).toBe(true);
    const other: [string, SettleLine[], string?][] = [
      ["another condition", [line(r.cream, "8", "damaged")]],
      ["the return changed to another condition", [line(r.serum, "6", "opened"), line(r.tube, "2", "waste")]],
      ["one line more", [...sent, line(r.cream, "8", "opened")]],
      ["one line less", [sent[0]]],
      ["another quantity", [sent[0], line(r.tube, "1", "waste")]],
      ["another reason", sent, "Alasan lain"],
    ];
    for (const [what, lines, why] of other) expect(await code(settle(NUR, k, r.id, lines, why)), what).toBe("ERR_IDEMPOTENCY_CONFLICT");
    expect(await code(settle(DOC, k, r.id, sent))).toBe("ERR_IDEMPOTENCY_CONFLICT"); // somebody else's key
    expect(await written(r)).toEqual(once);
    await balanced(r.id);
  });

  it("two people at once on the same rest: one wins whole, the other gets nothing; on different lines both are recorded", async () => {
    const r = await rest();
    const race = await Promise.allSettled([
      settle(NUR, key(), r.id, [line(r.serum, "6", "unopened"), line(r.tube, "4", "waste")]),
      settle(DOC, key(), r.id, [line(r.cream, "8", "damaged"), line(r.serum, "6", "waste")]),
    ]);
    expect(race.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(((race.find((x) => x.status === "rejected") as PromiseRejectedResult).reason as CommandError).code).toBe("ERR_STOCK_INSUFFICIENT");
    expect(await moves(r.id)).toEqual(race[0].status === "fulfilled" ? ["return:unopened:6", "waste:-:4"] : ["return:damaged:8", "waste:-:6"]);
    const q = await rest();
    await Promise.all([settle(NUR, key(), q.id, [line(q.serum, "6", "unopened"), line(q.tox, "60", "waste")]), settle(THR, key(), q.id, [line(q.cream, "8", "unopened"), line(q.tube, "4", "waste")])]);
    expect(await moves(q.id)).toEqual(["return:unopened:6", "return:unopened:8", "waste:-:4", "waste:-:60"]);
    for (const x of [r, q]) await balanced(x.id);
    await invariant();
  });

  it("not while the visit is in treatment; the room roles of the branch only", async () => {
    const r = await rest(false);
    const all = [line(r.serum, "10", "unopened"), line(r.tube, "5", "waste")];
    expect((await as(NUR, (db) => leftoverList(db))).requests.map((x) => x.id)).not.toContain(r.id);
    const before = await written(r);
    expect(await reason(settle(NUR, key(), r.id, all))).toBe("not_ready");
    for (const p of [PH, MGR, FO, OWN, PU]) expect(await code(settle(p, key(), r.id, all)), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [NURB2, BNUR]) expect(await code(settle(p, key(), r.id, all))).toBe("ERR_NOT_FOUND");
    expect(await written(r)).toEqual(before);
    await as(NUR, (db) => consumeMaterials(db, key(), r.id, [{ itemId: r.serum, quantity: "0" }, { itemId: r.tube, quantity: "0" }, { itemId: r.cream, quantity: "0" }, { itemId: r.tox, quantity: "0" }]));
    for (const p of [PH, MGR, FO, OWN, PU]) expect(await code(settle(p, key(), r.id, all)), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [NURB2, BNUR]) expect(await code(settle(p, key(), r.id, all))).toBe("ERR_NOT_FOUND");
    expect(await written(r)).toEqual(before);
    for (const p of [NUR, DOC, THR]) await settle(p, key(), r.id, [line(r.serum, "1", "unopened"), line(r.tube, "1", "waste")]);
    expect(await moves(r.id)).toHaveLength(6);
  });

  it("the form's action: one press sends both halves; a refusal answers without clearing the form and draws a new key", async () => {
    const { leftoverAction } = await import("../../src/app/(app)/ruang/sisa/actions");
    const c = await resolveContext(app, NUR.acc, { tenantId: NUR.tenantId, actingRole: NUR.role, activeBranchId: NUR.branch });
    io.pool = app;
    io.rc = { kind: "ok", active: { context: c } };
    const r = await rest();
    const k = key();
    const { renderedContext } = await import("../../src/modules/org/context/context");
    const ctx = renderedContext(c);
    const form = (o: Record<string, string>, kk = k) => {
      const f = new FormData();
      for (const [n1, v] of Object.entries({ ctx_t: ctx.t, ctx_r: ctx.r, ctx_b: ctx.b, ...o, request: r.id, key: kk })) if (v !== undefined) f.set(n1, v as string);
      return f;
    };
    const before = await written(r);
    const base = { [`t:${r.serum}`]: "return", [`c:${r.serum}`]: "unopened", [`q:${r.serum}`]: "6", [`t:${r.tube}`]: "waste", [`q:${r.tube}`]: "4", [`t:${r.cream}`]: "later", [`t:${r.tox}`]: "later", reason: "Sisa di mangkuk" };
    // Refused before the database: the key stays (n unchanged), saved stays, so the form keeps what was chosen.
    for (const [o, want] of [
      [{ [`t:${r.serum}`]: "later", [`t:${r.tube}`]: "later" }, /Pilih Kembalikan atau Buang/], [{ [`c:${r.serum}`]: "" }, /Pilih kondisi/], [{ reason: "" }, /Tulis alasan/],
      [{ [`q:${r.tube}`]: "" }, /Isi jumlahnya/], [{ [`q:${r.tube}`]: "0" }, /Isi jumlahnya/], [{ [`q:${r.tube}`]: "abc" }, /Jumlah sisa belum benar/], [{ [`t:${r.tube}`]: "jual" }, /Periksa kembali/],
    ] as [Record<string, string>, RegExp][]) {
      const s = await leftoverAction({ n: 3, saved: 1 }, form({ ...base, ...o }));
      expect([s.error, s.n, s.saved, s.ok]).toEqual([expect.stringMatching(want), 3, 1, undefined]);
    }
    // Refused by the database in the second half: nothing recorded, and it says so; saved stays (the form is not cleared), n rises (a new key).
    const no = await leftoverAction({ n: 3, saved: 1 }, form({ ...base, [`q:${r.tube}`]: "5" }));
    expect(no).toEqual({ error: expect.stringMatching(/Jumlah melebihi sisa.*Semua isian ini belum dicatat\./), n: 4, saved: 1 });
    expect(await written(r)).toEqual(before);
    const k2 = key();
    expect(await leftoverAction({ n: 4, saved: 1 }, form(base, k2))).toEqual({ ok: "Sisa bahan dicatat: sebagian dikirim ke apoteker, sebagian dibuang.", n: 5, saved: 2 });
    expect(await moves(r.id)).toEqual(["return:unopened:6", "waste:-:4"]);
    const once = await written(r);
    expect((await leftoverAction({ n: 4, saved: 1 }, form(base, k2))).ok).toBeTruthy(); // the same press again
    expect(await leftoverAction({ n: 4, saved: 1 }, form({ ...base, [`t:${r.cream}`]: "return", [`c:${r.cream}`]: "opened", [`q:${r.cream}`]: "8" }, k2))).toMatchObject({ error: expect.stringMatching(/sudah terkirim dengan isi lain/), n: 4, saved: 1 });
    expect(await written(r)).toEqual(once);
    expect((await leftoverAction({}, form({ [`t:${r.cream}`]: "return", [`c:${r.cream}`]: "unopened", [`q:${r.cream}`]: "8" }, key()))).ok).toBe("Sisa bahan dikirim ke apoteker.");
    expect((await leftoverAction({}, form({ [`t:${r.tox}`]: "waste", [`q:${r.tox}`]: "60", reason: "Vial terbuka" }, key()))).ok).toBe("Sisa bahan dicatat dibuang.");
    await balanced(r.id);
    await invariant();
  });
});
