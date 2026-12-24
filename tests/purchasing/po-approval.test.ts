// PLAN rank 24 (SET-43 "Pembelian perlu disetujui Owner mulai", 0196) Done-when: a PO at the limit cannot be sent until the owner approved it; below it
// nothing changes; an edit after approval asks again; a direct command is refused too; orders already sent stay as they are. Plus who may
// ask and decide, the branch and the tenant, replays, and what the owner sees (rank 12). Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { poApprovalBadge } from "../../src/app/(app)/pembelian/labels";
import { editable, linesTotal } from "../../src/app/(app)/pembelian/po/[id]/ubah/model";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { cancelApproval, decideApproval } from "../../src/modules/approvals/approvals";
import { inboxDetail, listInbox, nextInQueue } from "../../src/modules/approvals/inbox";
import { publish } from "../../src/modules/catalog/catalog";
import { saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import {
  cancelPurchaseOrder, closePurchaseOrder, draftApprovals, getPurchaseOrder, purchaseOrderApproval, receiveGoods, requestPurchaseOrderApproval, savePurchaseOrder, sendPurchaseOrder,
} from "../../src/modules/purchasing/payables/payables";
import { reverseReceipt } from "../../src/modules/purchasing/rules/rules";
import { saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { changeSetting, decideDraft, settingValue } from "../../src/modules/settings/settings";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { shownSubject } from "../support/approval-subject";

process.env.DEPLOY_ENV = "local";

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string; name: string };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "auditor"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT PO Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("P1"), b2: await br("P2") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`po${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const name = `Staf PO ${n}`;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch, name };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code}:${e.message}`));
const key = () => crypto.randomUUID();

let A: T; let B: T;
let OWN: P; let OWN2: P; let ADM: P; let FIN: P; let PUR: P; let MGR: P; let MGR2: P; let PH: P; let AUD: P; let BOWN: P; let BPUR: P;
let serum: string; let kasa: string; let SUP: string;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); OWN2 = await person(A, "owner"); ADM = await person(A, "admin_pusat"); FIN = await person(A, "finance"); PUR = await person(A, "purchasing");
  MGR = await person(A, "manager"); MGR2 = await person(A, "manager", A.b2); PH = await person(A, "pharmacist"); AUD = await person(A, "auditor");
  BOWN = await person(B, "owner"); BPUR = await person(B, "purchasing");
  const stock = async (c: string, name: string, unit: string) => {
    const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
    return (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit, storage: "ruang", highValue: false, active: true }))).itemId;
  };
  serum = await stock("PO-SRM", "Serum Uji PO", "btl");
  kasa = await stock("PO-KSA", "Kasa Uji PO", "lembar");
  SUP = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "PT Farma PO" }))).supplierId;
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

type Line = { itemId: string; quantity: string; unitPrice: number };
const line = (q: string, unitPrice: number, itemId = serum): Line => ({ itemId, quantity: q, unitPrice });
const save = (lines: Line[], po: string | null = null, by = PUR, extra: { note?: string; expectedDate?: string } = {}) =>
  as(by, (db) => savePurchaseOrder(db, key(), po, { supplierId: SUP, branchId: by.branch ? null : A.b1, lines, ...extra })).then((r) => r.poId);
const ask = (po: string, by = PUR, k = key(), note: string | null = null) => as(by, (db) => requestPurchaseOrderApproval(db, k, po, note));
const send = (po: string, by = PUR) => why(as(by, (db) => sendPurchaseOrder(db, key(), po)));
const decide = (id: string, ok = true, by = OWN, reason?: string) => as(by, (db) => decideApproval(db, id, ok, reason));
const stateOf = async (po: string) => (await h.admin.query(`select state from purchase_orders where id = $1`, [po])).rows[0].state as string;
const requests = async (po: string) => (await h.admin.query(`select r.state, a.state astate, r.amount::bigint::text amount from purchase_order_requests r join approvals a on a.id = r.approval_id where r.po_id = $1 order by r.requested_at`, [po])).rows
  .map((r) => `${r.state}/${r.astate}/${r.amount}`);
const NEEDS = "ERR_FORBIDDEN:po_owner_approval";

describe("rank 24: a purchase order at or above SET-43 waits for the owner", () => {
  it("below the limit nothing changes: no request is needed or accepted, and it is sent", async () => {
    const po = await save([line("1", 9_999_999)]); // one rupiah below
    expect((await as(PUR, (db) => purchaseOrderApproval(db, po)))).toMatchObject({ needed: false, owner_from: 10_000_000, request: null });
    expect(await why(ask(po))).toBe("ERR_INVALID_INPUT:po_approval_not_needed");
    expect(await send(po)).toBe("ok");
    expect(await stateOf(po)).toBe("sent");
  });

  it("exactly at the limit it cannot be sent by anyone until the owner approved it; then the buyer sends it", async () => {
    const po = await save([line("100", 100_000)]); // Rp10,000,000
    for (const who of [PUR, ADM, MGR, OWN]) expect(await send(po, who)).toBe(NEEDS);
    expect(await stateOf(po)).toBe("draft");
    const { approvalId } = await ask(po, PUR, key(), "Stok hampir habis");
    expect(await send(po)).toBe(NEEDS); // waiting is not approved
    const row = (await as(OWN, (db) => listInbox(db, "owner", { type: "purchase_order" }))).rows.find((r) => r.id === approvalId);
    expect(row).toMatchObject({ typeLabel: "Pembelian (PO)", amountRupiah: 10_000_000, reason: "Stok hampir habis", requesterName: PUR.name });
    expect(await decide(approvalId)).toBe("approved");
    expect(await stateOf(po)).toBe("draft"); // approving never sends
    expect(await as(PUR, (db) => purchaseOrderApproval(db, po))).toMatchObject({ needed: true, request: { state: "approved", decided_by: OWN.name } });
    expect(await send(po)).toBe("ok");
    expect(await stateOf(po)).toBe("sent");
    expect(await requests(po)).toEqual(["approved/approved/10000000"]); // the approval stays with the order
  });

  it("a direct command is refused too: the definer itself, and even the table owner's update", async () => {
    const po = await save([line("200", 100_000)]);
    expect(await why(as(PUR, (db) => db.query(`select po_transition($1, 'send', null)`, [po])))).toMatch(/ERR_FORBIDDEN: po_owner_approval/);
    expect(await why(as(PUR, (db) => db.query(`update purchase_orders set state = 'sent' where id = $1`, [po])))).toMatch(/^raw:42501/);
    expect(await h.admin.query(`update purchase_orders set state = 'sent', sent_at = clock_timestamp() where id = $1`, [po]).then(() => "ok", (e) => e.message as string)).toBe("ERR_FORBIDDEN: po_owner_approval");
    // no request of one's own making either
    expect(await why(as(PUR, (db) => db.query(`insert into purchase_order_requests (tenant_id, branch_id, po_id, amount, owner_from, lines, approval_id, command_key, requested_by, requested_as)
      values ($1, $2, $3, 1, 1, '[]', $3, 'k-12345678', $4, 'purchasing')`, [A.tenantId, A.b1, po, PUR.staffId])))).toMatch(/^raw:42501/);
    expect(await stateOf(po)).toBe("draft");
  });

  it("the approved content only: a sending that also changes the date or the note is refused, and a line keeps its item and stays", async () => {
    const po = await save([line("100", 100_000)], null, PUR, { note: "Awal", expectedDate: "2027-03-05" });
    await decide((await ask(po)).approvalId);
    const raw = (sql: string) => h.admin.query(sql, [po]).then(() => "ok", (e) => e.message as string);
    for (const change of ["note = 'Lain'", "expected_date = '2027-06-01'", "note = null"])
      expect(await raw(`update purchase_orders set state = 'sent', sent_at = clock_timestamp(), ${change} where id = $1`), change).toBe("ERR_FORBIDDEN: po_owner_approval");
    expect(await raw(`update purchase_order_lines set item_id = '${kasa}' where po_id = $1`)).toMatch(/a line is edited on a draft/);
    expect(await raw(`delete from purchase_order_lines where po_id = $1`)).toMatch(/never deleted/);
    expect(await requests(po)).toEqual(["approved/approved/10000000"]);
    expect(await send(po)).toBe("ok");
  });

  it("an order without items is refused by name, also where every order needs the owner; an id in capitals is still the same item", async () => {
    const kept = await save([line("1", 100_000, serum.toUpperCase())]);
    expect((await as(PUR, (db) => getPurchaseOrder(db, kept))).lines.map((l) => [l.item_id, l.active])).toEqual([[serum, true]]);
    // po_save itself drops a line whose id it is given in capitals
    const empty = await as(PUR, async (db) => (await db.query(`select po_save($1, null, $2::jsonb) as id`, [key(), JSON.stringify({ supplier_id: SUP, branch_id: A.b1,
      lines: [{ item_id: serum.toUpperCase(), quantity: "1", unit_price: 1 }] })])).rows[0].id as string);
    const now = await as(OWN, (db) => settingValue<Record<string, never>>(db, "SET-43"));
    const set = (po_owner: number) => as(OWN, (db) => changeSetting(db, { key: "SET-43", branchId: null, value: { ...now, po_owner } as never, reason: "Uji batas PO" }));
    try {
      await set(0);
      expect(await why(ask(empty))).toBe("ERR_INVALID_INPUT:empty_purchase_order");
      expect(await send(empty)).toBe(NEEDS);
    } finally { await set(10_000_000); }
  });

  it("editing after approval asks again: the approval no longer counts, a new request shows old and new", async () => {
    const po = await save([line("100", 100_000), line("10", 5_000, kasa)]);
    const first = await ask(po);
    await decide(first.approvalId);
    await save([line("150", 100_000)], po); // more serum, no gauze
    expect(await requests(po)).toEqual(["superseded/approved/10050000"]);
    expect(await send(po)).toBe(NEEDS);
    expect((await as(PUR, (db) => purchaseOrderApproval(db, po))).request?.state).toBe("superseded");
    const again = await ask(po);
    const v = await as(OWN, (db) => shownSubject(db, "owner", again.approvalId));
    expect(v?.changes).toEqual([{ label: "Total PO (disetujui sebelumnya)", before: "Rp10.050.000", after: "Rp15.000.000" }]);
    expect(v?.lines.map((l) => [l.title, l.before, l.after])).toEqual([["Serum Uji PO", "100 btl × Rp100.000", "150 btl × Rp100.000"], ["Kasa Uji PO", "10 lembar × Rp5.000", "Dihapus"]]);
    expect(v?.link).toEqual({ href: `/pembelian/po/${po}`, label: "Buka PO" });
    await decide(again.approvalId);
    expect(await send(po)).toBe("ok");
  });

  it("the same total with other prices, a new date or a new note is a change as well; saving the same content is not", async () => {
    const po = await save([line("100", 100_000)], null, PUR, { note: "Awal" });
    const old = await ask(po);
    await decide(old.approvalId);
    await save([line("100", 100_000)], po, PUR, { note: "Awal", expectedDate: "2027-03-05" });
    expect(await requests(po)).toEqual(["superseded/approved/10000000"]);
    expect(await send(po)).toBe(NEEDS);
    // the approved request keeps what the owner saw; the new one says what changed
    const shown = async (id: string) => as(OWN, (db) => shownSubject(db, "owner", id));
    expect((await shown(old.approvalId))?.facts.map((f) => f.label)).not.toContain("Perkiraan tiba");
    const dated = await ask(po);
    expect((await shown(dated.approvalId))?.changes).toEqual([{ label: "Total PO (disetujui sebelumnya)", before: "Rp10.000.000", after: "Rp10.000.000" }, { label: "Perkiraan tiba", before: "Belum diisi", after: "5 Mar 2027" }]);
    await decide(dated.approvalId);
    await save([line("100", 100_000)], po, PUR, { note: "Berubah" });
    expect((await shown(dated.approvalId))?.facts).toEqual(expect.arrayContaining([{ label: "Perkiraan tiba", value: "5 Mar 2027" }, { label: "Catatan PO", value: "Awal" }]));
    expect((await shown((await ask(po)).approvalId))?.changes.slice(1)).toEqual([{ label: "Perkiraan tiba", before: "5 Mar 2027", after: "Belum diisi" }, { label: "Catatan PO", before: "Awal", after: "Berubah" }]);
  });

  it("the old value is the last one the owner decided, not a request withdrawn before the owner looked", async () => {
    const po = await save([line("100", 100_000)]);
    await decide((await ask(po)).approvalId);
    await save([line("300", 100_000)], po);
    await ask(po);
    await save([line("301", 100_000)], po);
    expect((await as(OWN, async (db) => shownSubject(db, "owner", (await db.query(`select approval_id from purchase_order_requests where po_id = $1 and state = 'superseded'`, [po])).rows[0].approval_id)))?.changes).toEqual([]);
    const last = await ask(po);
    expect((await as(OWN, (db) => shownSubject(db, "owner", last.approvalId)))?.changes).toEqual([{ label: "Total PO (disetujui sebelumnya)", before: "Rp10.000.000", after: "Rp30.100.000" }]);
    await decide(last.approvalId, false, OWN, "Terlalu banyak");
    await save([line("200", 100_000)], po);
    const next = await ask(po);
    expect((await as(OWN, (db) => shownSubject(db, "owner", next.approvalId)))?.changes).toEqual([{ label: "Total PO (ditolak sebelumnya)", before: "Rp30.100.000", after: "Rp20.000.000" }]);
  });

  it("other prices with the same total void the approval; saving the same content does not", async () => {
    const po = await save([line("100", 100_000)], null, PUR, { note: "Awal" });
    await decide((await ask(po)).approvalId);
    await save([line("100", 100_000)], po, PUR, { note: "Awal" });
    expect(await requests(po)).toEqual(["approved/approved/10000000"]);
    await save([line("50", 200_000)], po, PUR, { note: "Awal" });
    expect(await requests(po)).toEqual(["superseded/approved/10000000"]);
    await decide((await ask(po)).approvalId);
    await save([line("50", 200_000)], po, PUR, { note: "Dikirim ke gudang lain" });
    expect((await requests(po)).at(-1)).toBe("superseded/approved/10000000");
    expect(await send(po)).toBe(NEEDS);
  });

  it("editing while it waits withdraws the request: the owner cannot decide the old content", async () => {
    const po = await save([line("100", 100_000)]);
    const { approvalId } = await ask(po);
    await save([line("101", 100_000)], po);
    expect(await requests(po)).toEqual(["cancelled/cancelled/10000000"]);
    expect(await why(decide(approvalId))).toMatch(/^ERR_VERSION_CONFLICT/);
    expect((await h.admin.query(`select payload ->> 'outcome' o from domain_events where type = 'ApprovalDecided' and aggregate_id = $1`, [approvalId])).rows).toEqual([{ o: "cancelled" }]);
    await save([line("10", 100_000)], po); // now below the limit
    expect(await send(po)).toBe("ok");
  });

  it("rejected: it stays unsent and may be asked again; withdrawn by its requester the same; a cancelled PO closes its request", async () => {
    const po = await save([line("100", 100_000)]);
    const one = await ask(po);
    expect(await why(decide(one.approvalId, false))).toMatch(/^ERR_FORBIDDEN/); // a rejection needs a reason
    await decide(one.approvalId, false, OWN, "Tunggu bulan depan");
    expect((await as(PUR, (db) => purchaseOrderApproval(db, po))).request).toMatchObject({ state: "rejected", decision_reason: "Tunggu bulan depan" });
    expect(await send(po)).toBe(NEEDS);
    const two = await ask(po);
    await as(PUR, (db) => cancelApproval(db, two.approvalId));
    const three = await ask(po);
    await as(PUR, (db) => cancelPurchaseOrder(db, key(), po, "Pemasok kosong"));
    expect(await requests(po)).toEqual(["rejected/rejected/10000000", "cancelled/cancelled/10000000", "cancelled/cancelled/10000000"]);
    expect((await h.admin.query(`select state from approvals where id = $1`, [three.approvalId])).rows[0].state).toBe("cancelled");
    expect(await why(ask(po))).toBe("ERR_VERSION_CONFLICT:purchase order cancelled");
  });

  it("who asks and who decides: purchasing, admin pusat, the branch's manager ask; only the owner decides, and never asks", async () => {
    const po = await save([line("100", 100_000)]);
    for (const who of [OWN, FIN, PH, AUD]) expect(await why(ask(po, who))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(ask(po, MGR2))).toMatch(/^ERR_NOT_FOUND/); // another branch
    const { approvalId } = await ask(po, MGR);
    expect(await why(decide(approvalId, true, MGR))).toMatch(/^ERR_APPROVER_IS_REQUESTER/);
    for (const who of [PUR, ADM, FIN, PH, AUD]) expect(await why(decide(approvalId, true, who)), who.role).toMatch(/^ERR_NOT_FOUND/); // not theirs to read (approvals_read)
    const m3 = await person(A, "manager"); // reads it at the branch, and may not decide it
    expect(await why(decide(approvalId, true, m3))).toMatch(/^ERR_FORBIDDEN/);
    expect((await as(m3, (db) => inboxDetail(db, { staffId: m3.staffId, role: "manager" }, approvalId)))).toMatchObject({ blocked: "not-approver", approverRoles: ["owner"] });
    expect((await as(MGR, (db) => listInbox(db, "manager"))).rows.map((r) => r.id)).not.toContain(approvalId);
    expect((await as(MGR, (db) => inboxDetail(db, { staffId: MGR.staffId, role: "manager" }, approvalId)))?.blocked).toBe("own-request");
    expect(await as(PH, (db) => purchaseOrderApproval(db, po))).toMatchObject({ needed: true, can_request: false, owner_from: null, request: { state: "pending", amount: null } }); // no money for the pharmacist
    expect(await why(as(MGR2, (db) => purchaseOrderApproval(db, po)))).toMatch(/^ERR_NOT_FOUND/);
    await decide(approvalId, true, OWN2); // any owner
    expect(await send(po, MGR)).toBe("ok");
  });

  it("one request at a time: a second is refused, the same key replays, two at once leave one", async () => {
    const po = await save([line("100", 100_000)]);
    const k = key();
    const one = await ask(po, PUR, k);
    expect(await ask(po, PUR, k)).toEqual({ ...one, replayed: true });
    expect(await why(ask(po))).toBe("ERR_VERSION_CONFLICT:po_already_requested");
    expect(await why(ask(po, PUR, k, "Catatan lain"))).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/); // the same key for something else
    const byAdmin = await save([line("100", 100_000)]);
    expect(await why(ask(byAdmin, PUR, k))).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
    expect(await requests(byAdmin)).toEqual([]);
    expect(await why(ask(byAdmin, ADM))).toBe("ok");
    const po2 = await save([line("100", 100_000)]);
    const r = await Promise.all([why(ask(po2, PUR)), why(ask(po2, ADM))]);
    expect(r.sort()).toEqual(["ERR_VERSION_CONFLICT:po_already_requested", "ok"]);
    expect(await requests(po2)).toHaveLength(1);
  });

  it("races: an edit against the decision, and an edit against sending, each end in one of the two orders, never a deadlock", async () => {
    for (let i = 0; i < 6; i++) {
      const p = await save([line("100", 100_000)]);
      const { approvalId } = await ask(p);
      const [decided, edited] = await Promise.all([why(decide(approvalId)), why(save([line("120", 100_000)], p))]);
      expect(edited).toBe("ok");
      expect(decided).toMatch(/^(ok|ERR_VERSION_CONFLICT:approval already decided)$/);
      expect(await requests(p)).toEqual([decided === "ok" ? "superseded/approved/10000000" : "cancelled/cancelled/10000000"]);
      expect(await send(p)).toBe(NEEDS);
    }
    // sending racing an edit of an approved PO: sent as approved, or edited and not sent
    for (let i = 0; i < 6; i++) {
      const p = await save([line("100", 100_000)]);
      await decide((await ask(p)).approvalId);
      const [sent, saved] = await Promise.all([send(p), why(save([line("150", 100_000)], p))]);
      expect([["ok", "ERR_VERSION_CONFLICT:purchase order sent"], [NEEDS, "ok"]]).toContainEqual([sent, saved]);
      expect((await h.admin.query(`select ordered_qty::int q from purchase_order_lines where po_id = $1`, [p])).rows[0].q).toBe(sent === "ok" ? 100 : 150);
    }
  });

  it("the limit in force decides: raised, the same draft is sent freely and its waiting request closes; orders already sent are untouched by a lower one", async () => {
    const po = await save([line("100", 100_000)]);
    const { approvalId } = await ask(po);
    const small = await save([line("1", 100_000)]);
    expect(await send(small)).toBe("ok");
    const now = await as(OWN, (db) => settingValue<Record<string, never>>(db, "SET-43"));
    const set = (po_owner: number) => as(OWN, (db) => changeSetting(db, { key: "SET-43", branchId: null, value: { ...now, po_owner } as never, reason: "Uji batas PO" }));
    try {
      await set(20_000_000);
      expect(await send(po)).toBe("ok");
      expect((await h.admin.query(`select state from approvals where id = $1`, [approvalId])).rows[0].state).toBe("cancelled");
      expect(await requests(po)).toEqual(["cancelled/cancelled/10000000"]);
      await set(50_000);
      expect(await stateOf(small)).toBe("sent");
      expect(await as(PUR, (db) => purchaseOrderApproval(db, small))).toMatchObject({ needed: false, request: null });
      await as(PH, (db) => receiveGoods(db, key(), null, { supplierId: SUP, poId: small, lines: [{ itemId: serum, batchNo: "PO-B1", expiry: "2099-01-01", quantity: "1" }] }));
      expect(await stateOf(small)).toBe("received");
      const again = await save([line("1", 100_000)]);
      expect(await send(again)).toBe(NEEDS);
    } finally { await set(10_000_000); }
  });

  it("the PO list names what each draft waits for, as its own page does; another branch or clinic gets none of it", async () => {
    const [low, need, wait, yes, no, sent] = [await save([line("1", 100_000)]), await save([line("100", 100_000)]), await save([line("100", 100_000)]), await save([line("100", 100_000)]), await save([line("100", 100_000)]), await save([line("1", 100_000)])];
    await ask(wait);
    await decide((await ask(yes)).approvalId);
    await decide((await ask(no)).approvalId, false, OWN, "Terlalu banyak");
    expect(await send(sent)).toBe("ok");
    const badges = async (who: P) => { const r = await as(who, (db) => draftApprovals(db, A.b1)); return [low, need, wait, yes, no, sent].map((po) => poApprovalBadge(r[po])?.label ?? null); };
    const want = [null, "Perlu persetujuan Owner", "Menunggu Owner", "Disetujui Owner", "Ditolak Owner", null];
    for (const who of [PUR, OWN, MGR, PH]) expect(await badges(who), who.role).toEqual(want);
    const all = await as(PH, (db) => draftApprovals(db, A.b1));
    expect(all[wait]).toEqual(await as(PH, (db) => purchaseOrderApproval(db, wait)));
    expect(all[wait]).toMatchObject({ owner_from: null, request: { amount: null } }); // no money for the pharmacist
    for (const who of [MGR2, BPUR, BOWN]) expect(await as(who, (db) => draftApprovals(db, A.b1)), who.role).toEqual({});
  });

  it("another clinic reads, asks and decides nothing of it (TEN-1); requests are frozen and never deleted", async () => {
    const po = await save([line("100", 100_000)]);
    const { approvalId } = await ask(po);
    expect(await why(ask(po, BPUR))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BPUR, (db) => purchaseOrderApproval(db, po)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(decide(approvalId, true, BOWN))).toMatch(/^ERR_NOT_FOUND/);
    expect(await as(BOWN, (db) => shownSubject(db, "owner", approvalId))).toBeNull();
    expect((await as(BOWN, (db) => db.query(`select id from purchase_order_requests`))).rows).toEqual([]);
    expect(await why(as(PUR, (db) => db.query(`select amount from purchase_order_requests`)))).toMatch(/^raw:42501/); // money only through the definers
    const raw = (sql: string) => h.admin.query(sql, [po]).then(() => "ok", (e) => e.message as string);
    expect(await raw(`update purchase_order_requests set amount = 1, owner_from = 1 where po_id = $1`)).toMatch(/keeps what was asked/);
    expect(await raw(`delete from purchase_order_requests where po_id = $1`)).toMatch(/never deleted/);
    expect((await h.admin.query(`select reason_code from audit_events where object_id = $1 order by seq`, [po])).rows.map((r) => r.reason_code)).toEqual(["po_created", "po_approval_requested"]);
  });
});

describe("rank 12: the approval names what it decides, and the next one follows", () => {
  it("what the owner sees of a PO; a pharmacist of the branch, who neither asks nor decides, sees nothing", async () => {
    const po = await save([line("100", 100_000)], null, PUR, { note: "Untuk promo Januari" });
    const { approvalId } = await ask(po);
    const v = await as(OWN, (db) => shownSubject(db, "owner", approvalId));
    const number = (await as(OWN, (db) => getPurchaseOrder(db, po))).number;
    expect(v?.facts).toEqual(expect.arrayContaining([{ label: "Nomor PO", value: number }, { label: "Pemasok", value: "PT Farma PO" }, { label: "Perlu Owner mulai", value: "Rp10.000.000" }, { label: "Catatan PO", value: "Untuk promo Januari" }]));
    expect(v?.lines).toEqual([{ title: "Serum Uji PO", detail: "Subtotal Rp10.000.000", after: "100 btl × Rp100.000" }]);
    for (const who of [PH, MGR2, FIN]) expect(await as(who, (db) => shownSubject(db, who.role, approvalId))).toBeNull();
    expect((await as(PUR, (db) => shownSubject(db, "purchasing", approvalId)))?.link?.href).toBe(`/pembelian/po/${po}`); // its requester
    // the same person in a role that sees no cost, or no longer at the branch: no prices (stock_cost_readable)
    const both = await person(A, "manager");
    const rid = await assignRole(h.admin, { tenantId: A.tenantId, staffId: both.staffId, role: "pharmacist" });
    await assignBranch(h.admin, { tenantId: A.tenantId, staffRoleId: rid, branchId: A.b1 });
    const mrid = (await h.admin.query(`select id from staff_roles where staff_id = $1 and role = 'manager'`, [both.staffId])).rows[0].id as string;
    await assignBranch(h.admin, { tenantId: A.tenantId, staffRoleId: mrid, branchId: A.b2 });
    const other = await save([line("100", 100_000)]);
    const theirs = (await ask(other, both)).approvalId;
    expect(await as(both, (db) => shownSubject(db, "manager", theirs))).not.toBeNull();
    expect(await as({ ...both, role: "pharmacist" }, (db) => shownSubject(db, "pharmacist", theirs))).toBeNull();
    await h.admin.query(`delete from staff_branches where staff_role_id = $1 and branch_id = $2`, [mrid, A.b1]);
    expect(await as({ ...both, branch: A.b2 }, (db) => shownSubject(db, "manager", theirs))).toBeNull();
  });

  it("one person who is Owner and Pembelian: the PO page knows the request is their own, and they cannot decide it", async () => {
    const both = await person(A, "purchasing");
    await assignRole(h.admin, { tenantId: A.tenantId, staffId: both.staffId, role: "owner" });
    const asOwner: P = { ...both, role: "owner" };
    const po = await save([line("100", 100_000)]);
    const { approvalId } = await ask(po, both);
    expect((await as(asOwner, (db) => purchaseOrderApproval(db, po))).request?.own).toBe(true);
    expect((await as(OWN, (db) => purchaseOrderApproval(db, po))).request?.own).toBe(false);
    expect(await why(decide(approvalId, true, asOwner))).toMatch(/^ERR_APPROVER_IS_REQUESTER/);
  });

  it("the next request: the following one in the queue, then the oldest again; never one's own; none when nothing waits", async () => {
    const at = (m: number) => new Date(Date.UTC(2026, 11, 1, 1, m));
    const r = (id: string, m: number, own = false) => ({ id, requestedAt: at(m), own });
    const q = [r("a", 1), r("b", 2), r("c", 3, true), r("d", 4)];
    expect([nextInQueue(q, r("b", 2)), nextInQueue(q, r("d", 4)), nextInQueue(q, r("x", 2)), nextInQueue([r("c", 3, true)], r("a", 1)), nextInQueue([], r("a", 1))]).toEqual(["d", "a", "d", null, null]);
    for (let i = 0; i < 2; i++) await ask(await save([line("100", 100_000)]));
    const { rows } = await as(OWN, (db) => listInbox(db, "owner"));
    expect(rows.length).toBeGreaterThan(1);
    expect(nextInQueue(rows, rows[0])).toBe(rows[1].id);
  });
  it("a draft setting waits like the rest: the limit of this very rule, old and new", async () => {
    const now = await as(OWN, (db) => settingValue<Record<string, never>>(db, "SET-43"));
    const d = await as(ADM, (db) => changeSetting(db, { key: "SET-43", branchId: null, value: { ...now, po_owner: 15_000_000 } as never, reason: "Naikkan batas PO" }));
    expect(await as(OWN, (db) => shownSubject(db, "owner", d.approvalId!))).toMatchObject({ changes: [{ label: "Pembelian perlu disetujui Owner mulai", before: "Rp10.000.000", after: "Rp15.000.000" }], link: { href: "/pengaturan/uang" } });
    await as(OWN, (db) => decideDraft(db, d.approvalId!, false, "Tetap sepuluh juta"));
  });
});

describe("Ubah PO: a form that cannot show every line and price is not offered (po_save replaces the lines)", () => {
  const l = (i: number, unit_price: number | null = 1_000, active = true) => ({ id: `l${i}`, item_id: `i${i}`, name: "x", unit: "btl", ordered: 2.5, received: 0, active, unit_price });
  it("draft with 1 to 20 priced lines only", () => {
    expect(editable({ state: "draft", lines: [l(1), l(2, 1, false)] })).toEqual({ ok: true, lines: [{ item: "i1", quantity: "2,5", price: "1000" }] });
    expect(editable({ state: "draft", lines: Array.from({ length: 21 }, (_, i) => l(i)) }).ok).toBe(false);
    expect(editable({ state: "draft", lines: [l(1, null)] }).ok).toBe(false);
    // what the form adds up while it is filled in: like the order, each line rounded; a half-filled line does not count
    expect(linesTotal([{ quantity: "2,5", price: "1001" }, { quantity: "1.000", price: "75000" }, { quantity: "3", price: "" }])).toBe(75_002_503);
    expect(linesTotal([{ quantity: "dua", price: "10" }])).toBeNull();
    expect(editable({ state: "sent", lines: [l(1)] }).ok).toBe(false);
  });
});

describe("Tutup PO (0294): the supplier will not send the rest", () => {
  const close = (po: string, reason = "Stok pemasok habis", by = PUR) => why(as(by, (db) => closePurchaseOrder(db, key(), po, reason)));
  const read = (po: string) => as(PUR, (db) => getPurchaseOrder(db, po));
  const sent = async (q = "5") => {
    const po = await save([line(q, 1_000)]);
    await as(PUR, (db) => sendPurchaseOrder(db, key(), po));
    return po;
  };
  const receive = async (po: string, q: string) => (await as(PH, (db) => receiveGoods(db, key(), null, { supplierId: SUP, poId: po, lines: [{ itemId: serum, batchNo: `TP-${++n}`, expiry: "2099-01-01", quantity: q }] }))).receiptId;

  it("a partly received order is closed with a reason, once, and takes no more goods", async () => {
    const po = await sent();
    expect(await close(po)).toMatch(/^ERR_VERSION_CONFLICT/); // nothing came yet: that is Batalkan PO
    await receive(po, "3");
    expect(await close(po, "x")).toBe("ERR_INVALID_INPUT:reason");
    expect(await close(po)).toBe("ok");
    expect(await read(po)).toMatchObject({ state: "received", closed_short_reason: "Stok pemasok habis" });
    expect(await close(po)).toMatch(/^ERR_VERSION_CONFLICT/);
    expect(await why(receive(po, "2"))).toMatch(/^ERR_VERSION_CONFLICT/);
  });
  it("a prepared receipt still waits for the pharmacist: that first", async () => {
    const po = await sent(); await receive(po, "3");
    const draft = (await h.admin.query(`insert into goods_receipt_drafts (tenant_id, branch_id, supplier_id, po_id, receipt, checks, command_key, prepared_by) values ($1, $2, $3, $4, '{}', '{}', $5, $6) returning id`,
      [A.tenantId, A.b1, SUP, po, key(), PUR.staffId])).rows[0].id;
    expect(await close(po)).toBe("ERR_VERSION_CONFLICT:receipt_waits");
    await h.admin.query(`update goods_receipt_drafts set closed_at = clock_timestamp(), closed_by = $2, close_reason = 'Uji' where id = $1`, [draft, PH.staffId]);
    expect(await close(po)).toBe("ok");
  });
  it("a receipt taken back opens the order again and clears the closing", async () => {
    const po = await sent();
    const first = await receive(po, "2"); await receive(po, "1");
    expect(await close(po)).toBe("ok");
    await as(PUR, (db) => reverseReceipt(db, key(), first!, "Salah catat"));
    expect(await read(po)).toMatchObject({ state: "partially_received", closed_short_reason: null });
    expect(await why(receive(po, "2"))).toBe("ok");
  });
  it("received in full is not closed short; another role, branch or clinic may not close", async () => {
    const full = await sent("2"); await receive(full, "2");
    expect(await close(full)).toMatch(/^ERR_VERSION_CONFLICT/);
    const po = await sent(); await receive(po, "3");
    expect(await close(po, "Coba", PH)).toMatch(/^ERR_FORBIDDEN/);
    expect(await close(po, "Coba", MGR2)).toMatch(/^ERR_NOT_FOUND/);
    expect(await close(po, "Coba", BPUR)).toMatch(/^ERR_NOT_FOUND/);
    expect(await read(po)).toMatchObject({ state: "partially_received", closed_short_reason: null });
  });
});
