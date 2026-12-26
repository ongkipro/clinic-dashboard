// Pembelian (UX-52, PR-17, PR-75, PR-90, T-067): every route (/pembelian, pemasok, po, penerimaan, retur, transfer, utang, their
// details and the pages with a form) and the actions. Each run seeds in B a fresh supplier, a sent PO with a receipt,
// an invoice, a return and an inter-branch transfer; then runs as the caller's own purchasing / finance / pharmacist:
// B's rows are absent from the lists or not found; every write on B's rows is refused. As B's staff (positive control)
// everything succeeds. HYG-AUDIT-22 Batalkan (reversal): a fresh B invoice, B payment and B credit note are seeded per
// attempt, and A's purchasing / finance cannot reverse them. Synthetic data (MIG-2).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { publish } from "../../../src/modules/catalog/catalog";
import { cancelTransfer, getDepot, listDepots, listTransfers, receiveTransfer, sendToBranch } from "../../../src/modules/inventory/depots/depots";
import { saveItem } from "../../../src/modules/inventory/stock";
import { decideDifference, disposeDamaged, moveLoss, noteRequest, openTransfers, receiveChecked, releaseDamaged, transferCase, transferFile } from "../../../src/modules/inventory/transfers/transfers";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import {
  allocatePayment, applyCredit, cancelPurchaseOrder, draftApprovals, getPurchaseOrder, listPurchaseOrders, listReceipts, payableOverview, purchasingContext, purchaseOrderApproval, receiveGoods, recordCreditNote, recordInvoice, recordPayment,
  requestPurchaseOrderApproval, reversePayable, savePurchaseOrder, sendPurchaseOrder, requestWriteOff, recordCreditRefund,
} from "../../../src/modules/purchasing/payables/payables";
import {
  addInvoicePaper, askReceiptReview, closeReceiptDraft, getPayable, getReceipt, getReceiptDraft, getReturn, listDelegations, listReceiptDrafts, poFacts, purchasingPaper, receivingFacts, recordDelegation,
  recordLicence, revokeDelegation, reverseReceipt, setPurchasingRules, signPurchaseOrder, submitReceipt, supplierLicences, supplierWeeks,
} from "../../../src/modules/purchasing/rules/rules";
import { advanceOrders, decideAccount, proposeAccount, supplierAccountsOf } from "../../../src/modules/purchasing/accounts";
import { getSupplier, listReturns, listSuppliers, returnableBatches, returnToSupplier, saveSupplier } from "../../../src/modules/purchasing/suppliers/suppliers";
import { wibDay } from "../../support/dates";
import { EVIDENCE } from "../../support/evidence";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

type CaseRole = "pharmacist" | "purchasing" | "finance" | "owner";
const accOf = new Map<string, string>();
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole): Promise<string> {
  const k = `${tenantId}:${role}`;
  const known = accOf.get(k);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`${role}.pmb67.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Pembelian ${role}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (role === "pharmacist") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  accOf.set(k, acc);
  return acc;
}
async function as<T>(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const acc = await member(env, tenantId, branchId, role);
  const ctx = await resolveContext(env.app, acc, { tenantId, actingRole: role, activeBranchId: role === "pharmacist" ? branchId : undefined });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const asMine = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, env.actor.branchId, role, fn);

// 0234: what the purchasing rules hold for one run of B: a receipt purchasing prepared, a medicine order to sign, a written delegation, the
// supplier's licence and an invoice paper. The rules are on at B's branch from today; its pharmacist has a verified SIPA and a colleague.
type Rules = { draft: string; draftPo: string; order: string; version: string; delegation: string; colleague: string; ref: string; licenceNo: string; paper: string; paperName: string };
const PDF = Buffer.from("%PDF-1.4 sintetis");
const ready = new Map<string, { colleague: string; medicine: string }>();
async function rulesOf(env: IsolationEnv, t: string, b: string): Promise<{ colleague: string; medicine: string }> {
  const known = ready.get(t);
  if (known) return known;
  const staffOf = async (role: CaseRole) => member(env, t, b, role).then(() => env.owner.query(`select id from staff where tenant_id = $1 and display_name = $2`, [t, `Staf Pembelian ${role}`])).then((r) => r.rows[0].id as string);
  const sipa = (await env.owner.query(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
    values ($1, $2, 'sipa', $3, 'Dinas Kesehatan', 'apoteker', $4, '2024-01-01', '2099-12-31', $5) returning id`, [t, await staffOf("pharmacist"), `SIPA-${t.slice(0, 8)}`, b, await staffOf("purchasing")])).rows[0].id;
  await env.owner.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [sipa, await staffOf("owner")]);
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`ttk.pmb67.${t}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId: colleague } = await createMembership(env.owner, { tenantId: t, accountId: acc, displayName: "Petugas Farmasi Rahasia" });
  const c = await env.owner.connect();
  try {
    await assignBranch(c, { tenantId: t, staffRoleId: await assignRole(c, { tenantId: t, staffId: colleague, role: "pharmacist" }), branchId: b });
  } finally {
    c.release();
  }
  const cat = (await as(env, t, b, "owner", (db) => publish(db, { kind: "material", code: `PMO-${t.slice(0, 6).toUpperCase()}` }, { name: "Obat Rahasia Pembelian", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1 } as never, "Bahan"))).itemId;
  const medicine = (await as(env, t, b, "pharmacist", (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: cat, unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo: "DKL1234567890A1" } as never))).itemId;
  await as(env, t, b, "owner", (db) => setPurchasingRules(db, crypto.randomUUID(), b, wibDay(0), true));
  const r = { colleague, medicine };
  ready.set(t, r);
  return r;
}
const delegate = (env: IsolationEnv, t: string, b: string, staffId: string, ref: string) =>
  as(env, t, b, "pharmacist", (db) => recordDelegation(db, crypto.randomUUID(), null, { staffId, validFrom: wibDay(0), validUntil: wibDay(30), paperRef: ref, fileName: "pelimpahan.pdf", content: PDF }));
const medicineOrder = async (env: IsolationEnv, t: string, b: string, supplierId: string, itemId: string) => {
  const { poId } = await as(env, t, b, "purchasing", (db) => savePurchaseOrder(db, crypto.randomUUID(), null, { supplierId, branchId: b, lines: [{ itemId, quantity: "2", unitPrice: 1_000 }] }));
  return { id: poId, version: (await as(env, t, b, "purchasing", (db) => poFacts(db, poId))).version };
};
// Purchasing cannot receive its own order while the rules hold: its receipt is only prepared.
const prepare = async (env: IsolationEnv, t: string, b: string, supplierId: string, itemId: string, n: string) => {
  const { poId } = await as(env, t, b, "purchasing", (db) => savePurchaseOrder(db, crypto.randomUUID(), null, { supplierId, branchId: b, lines: [{ itemId, quantity: "3", unitPrice: 1_000 }] }));
  await as(env, t, b, "purchasing", (db) => sendPurchaseOrder(db, crypto.randomUUID(), poId));
  const r = await as(env, t, b, "purchasing", (db) => submitReceipt(db, crypto.randomUUID(), b, { supplierId, poId, lines: [{ itemId, batchNo: `SIAP-${n}`, expiry: "2099-01-01", quantity: "1" }] }));
  if (!r.draftId) throw new Error("the receipt was not prepared");
  return { draft: r.draftId, po: poId };
};
async function rulesVictim(env: IsolationEnv, v: Seed): Promise<Rules> {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const n = runs;
  const { colleague, medicine } = await rulesOf(env, t, b);
  const { draft, po: draftPo } = await prepare(env, t, b, v.supplier, v.item, `${n}`);
  const order = await medicineOrder(env, t, b, v.supplier, medicine);
  const ref = `SPD-RAHASIA-${t.slice(0, 8)}-${n}`;
  const { delegationId } = await delegate(env, t, b, colleague, ref);
  const licenceNo = `PBF-RAHASIA-${t.slice(0, 8)}-${n}`;
  await as(env, t, b, "purchasing", (db) => recordLicence(db, crypto.randomUUID(), v.supplier, { kind: "distributor", licenceNo, certificateNo: `CDOB-${n}`, certificateUntil: "2099-01-01" }));
  const paperName = `faktur-rahasia-${t.slice(0, 8)}-${n}.pdf`;
  const { paperId } = await as(env, t, b, "purchasing", (db) => addInvoicePaper(db, crypto.randomUUID(), v.invoice, paperName, PDF));
  for (const x of [draft, order.id, delegationId, ref, licenceNo, paperId, paperName]) env.victimSecret(x);
  const r = { draft, draftPo, order: order.id, version: order.version, delegation: delegationId, colleague, ref, licenceNo, paper: paperId, paperName };
  latestRules.set(t, r);
  return r;
}
const latestRules = new Map<string, Rules>();

let runs = 0;
type Seed = { name: string; supplier: string; po: string; receipt: string; receiptRow: string; invoice: string; ret: string; transfer: string | null; item: string; batch: string };
const latest = new Map<string, Seed>();
const items = new Map<string, string>();
// One stock item per tenant.
async function itemOf(env: IsolationEnv, t: string, b: string): Promise<string> {
  let item = items.get(t);
  if (!item) {
    const cat = (await as(env, t, b, "owner", (db) => publish(db, { kind: "material", code: `PMB-${t.slice(0, 6).toUpperCase()}` }, { name: "Bahan Rahasia Pembelian", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1 } as never, "Bahan"))).itemId;
    item = (await as(env, t, b, "pharmacist", (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: cat, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId;
    items.set(t, item);
  }
  return item;
}
async function victim(env: IsolationEnv): Promise<Seed> {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const k = () => crypto.randomUUID();
  const n = ++runs;
  const name = `PT Pemasok Rahasia ${t.slice(0, 8)} ${n}`;
  const item = await itemOf(env, t, b);
  const { supplierId: supplier } = await as(env, t, b, "purchasing", (db) => saveSupplier(db, k(), null, { name }));
  const { poId: po } = await as(env, t, b, "purchasing", (db) => savePurchaseOrder(db, k(), null, { supplierId: supplier, branchId: b, lines: [{ itemId: item, quantity: "20", unitPrice: 1_000 }] }));
  await as(env, t, b, "purchasing", (db) => sendPurchaseOrder(db, k(), po));
  const { receiptId } = await as(env, t, b, "pharmacist", (db) => receiveGoods(db, k(), null, { supplierId: supplier, poId: po, lines: [{ itemId: item, batchNo: `PMB-${n}`, expiry: "2099-01-01", quantity: "10" }] }));
  const receipt = (await env.owner.query(`select id, batch_id from supplier_receipts where source_id = $1`, [receiptId])).rows[0];
  const { invoiceId: invoice } = await as(env, t, b, "purchasing", (db) => recordInvoice(db, k(), b, { supplierId: supplier, number: `RHS-${n}`, invoiceDate: "2026-11-12", lines: [{ receiptId: receipt.id }] }));
  const { returnId: ret } = await as(env, t, b, "purchasing", (db) => returnToSupplier(db, k(), b, { supplierId: supplier, batchId: receipt.batch_id, quantity: "1", reason: "damaged", note: "Retur rahasia" }));
  // An inter-branch transfer needs a second branch of B; seed one once.
  let other = (await env.owner.query(`select id from branches where tenant_id = $1 and id <> $2 limit 1`, [t, b])).rows[0]?.id as string | undefined;
  if (!other) other = (await env.owner.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'PMB2', 'Cabang Rahasia Dua', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const gudang = (await env.owner.query(`select id from depots where tenant_id = $1 and branch_id = $2 and is_default`, [t, b])).rows[0].id as string;
  const { transferId: transfer } = await as(env, t, b, "purchasing", (db) => sendToBranch(db, k(), { fromDepotId: gudang, toBranchId: other!, lines: [{ batchId: receipt.batch_id, quantity: "1" }] }));
  // a second, uninvoiced receipt line of B for the invoice attempt
  const { receiptId: r2 } = await as(env, t, b, "pharmacist", (db) => receiveGoods(db, k(), null, { supplierId: supplier, poId: po, lines: [{ itemId: item, batchNo: `PMB-${n}-b`, expiry: "2099-01-01", quantity: "1" }] }));
  const receiptRow = (await env.owner.query(`select id from supplier_receipts where source_id = $1`, [r2])).rows[0].id as string;
  for (const x of [name, supplier, po, receiptId, invoice, ret, transfer, r2, receiptRow]) env.victimSecret(x);
  const r = { name, supplier, po, receipt: receiptId, receiptRow, invoice, ret, transfer, item, batch: receipt.batch_id as string };
  latest.set(t, r);
  return r;
}
// 0247: a transfer of B that came short and damaged at the branch of B's pharmacist: something to decide, to release, to destroy and to move, and a photo.
type Short = { transfer: string; missing: string; damaged: string; loss: string; paper: string; paperName: string };
const latestShort = new Map<string, Short>();
async function shortVictim(env: IsolationEnv, v: Seed): Promise<Short> {
  const [t, b] = [env.victim.tenantId, env.victim.branchId];
  const k = () => crypto.randomUUID();
  const buy = <T>(fn: (db: never) => Promise<T>) => as(env, t, b, "purchasing", fn);
  const gudang = async (branch: string) => (await env.owner.query(`select id from depots where branch_id = $1 and is_default`, [branch])).rows[0].id as string;
  const other = (await env.owner.query(`select to_branch_id b from depot_transfers where id = $1`, [v.transfer])).rows[0].b as string;
  const away = await buy(async (db) => sendToBranch(db, k(), { fromDepotId: await gudang(b), toBranchId: other, lines: [{ batchId: v.batch, quantity: "4" }] }));
  await buy((db) => receiveTransfer(db, k(), away.transferId, null));
  const batch = (await env.owner.query(`select destination_batch_id b from depot_transfer_lines where transfer_id = $1`, [away.transferId])).rows[0].b as string;
  const { transferId: transfer } = await buy(async (db) => sendToBranch(db, k(), { fromDepotId: await gudang(other), toBranchId: b, lines: [{ batchId: batch, quantity: "4" }] }));
  const line = (await env.owner.query(`select id from depot_transfer_lines where transfer_id = $1`, [transfer])).rows[0].id as string;
  const paperName = `paket-rahasia-${t.slice(0, 8)}-${runs}.png`;
  await buy((db) => receiveChecked(db, k(), transfer, { depotId: null, checked: true, reason: "Datang rusak rahasia", photo: { ...EVIDENCE, name: paperName }, lines: [{ lineId: line, good: "1", damaged: "2" }] }));
  const of = async (kind: string) => (await env.owner.query(`select id from depot_transfer_differences where transfer_id = $1 and kind = $2`, [transfer, kind])).rows[0].id as string;
  const [missing, damaged] = [await of("missing"), await of("damaged")];
  const { id: loss } = await as(env, t, b, "owner", (db) => decideDifference(db, k(), damaged, { lost: "1", reason: "Rusak rahasia" }));
  const paper = (await env.owner.query(`select id from depot_transfer_papers where transfer_id = $1`, [transfer])).rows[0].id as string;
  for (const x of [transfer, missing, damaged, loss, paper, paperName]) env.victimSecret(x);
  const r = { transfer, missing, damaged, loss, paper, paperName };
  latestShort.set(t, r);
  return r;
}
const shortMarker = (k: keyof Short) => (env: IsolationEnv) => latestShort.get(env.victim.tenantId)?.[k] ?? "";
const shortRoute = (id: string, k: keyof Short, run: (env: IsolationEnv, x: Short) => Promise<{ status: number; body: unknown }>) =>
  route(id, "not-found", shortMarker(k), async (env, v) => run(env, await shortVictim(env, v)));
const asB = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.victim.tenantId, env.victim.branchId, role, fn);
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const notFound = (e: unknown) => (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN") ? { status: 404, body: null } : Promise.reject(e));
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.name ?? "";
const idMarker = (k: keyof Seed) => (env: IsolationEnv) => String(latest.get(env.victim.tenantId)?.[k] ?? "");
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
const route = (id: string, expect: "filtered" | "not-found", m: (env: IsolationEnv) => string, run: (env: IsolationEnv, v: Seed) => Promise<{ status: number; body: unknown }>) =>
  ({ kind: "route" as const, id, expect, marker: m, async run(env: IsolationEnv) { const v = await victim(env); return run(env, v) as never; } });

const ruleMarker = (k: keyof Rules) => (env: IsolationEnv) => latestRules.get(env.victim.tenantId)?.[k] ?? "";
const ruleRoute = (id: string, expect: "filtered" | "not-found", m: (env: IsolationEnv) => string, run: (env: IsolationEnv, v: Seed, r: Rules) => Promise<{ status: number; body: unknown }>) =>
  route(id, expect, m, async (env, v) => run(env, v, await rulesVictim(env, v)));
const paperOf = (env: IsolationEnv, role: CaseRole, kind: "invoice" | "delegation", id: string) =>
  asMine(env, role, (db) => purchasingPaper(db as never, kind, id).then((x) => ok({ name: x.fileName, type: x.mediaType, bytes: x.content.toString("base64") }), notFound));

export default defineCases(
  // 0247 (P15)
  shortRoute("/pembelian/transfer/[id]", "transfer", (env, x) => asMine(env, "pharmacist", (db) => transferCase(db as never, x.transfer).then(ok, notFound))),
  shortRoute("/pembelian/transfer/[id]/terima", "transfer", (env, x) => asMine(env, "purchasing", (db) => transferCase(db as never, x.transfer).then(ok, notFound))),
  shortRoute("/pembelian/transfer/berkas/[id]#route", "paperName", (env, x) => asMine(env, "pharmacist", (db) => transferFile(db as never, "transfer", x.paper).then((f) => ok({ name: f.fileName }), notFound))),
  // 0234 (N09, P14)
  ruleRoute("/pembelian/penerimaan/[id]", "not-found", idMarker("receipt"), (env, v) => asMine(env, "pharmacist", (db) => getReceipt(db as never, v.receipt).then(ok, notFound))),
  ruleRoute("/pembelian/penerimaan/disiapkan/[id]", "not-found", ruleMarker("draft"), (env, _v, r) => asMine(env, "pharmacist", (db) => getReceiptDraft(db as never, r.draft).then(ok, notFound))),
  ruleRoute("/pembelian/po/[id]/cetak", "not-found", marker, (env, v) => asMine(env, "purchasing", (db) => poFacts(db as never, v.po).then(ok, notFound))),
  ruleRoute("/pembelian/retur/[id]/cetak", "not-found", idMarker("ret"), (env, v) => asMine(env, "purchasing", (db) => getReturn(db as never, v.ret).then(ok, notFound))),
  ruleRoute("/pembelian/pemasok/[id]/izin", "not-found", ruleMarker("licenceNo"), (env, v) => asMine(env, "purchasing", (db) => supplierLicences(db as never, v.supplier).then(ok, notFound))),
  ruleRoute("/pembelian/aturan-obat", "filtered", ruleMarker("ref"), (env) => asMine(env, "pharmacist", async (db) => ok([await receivingFacts(db as never, null), await listDelegations(db as never, null)]))),
  ruleRoute("/pembelian/aturan-obat/berkas/[id]#route", "not-found", () => PDF.toString("base64"), (env, _v, r) => paperOf(env, "pharmacist", "delegation", r.delegation)),
  ruleRoute("/pembelian/utang/berkas/[id]#route", "not-found", ruleMarker("paperName"), (env, _v, r) => paperOf(env, "purchasing", "invoice", r.paper)),
  route("/pembelian", "filtered", marker, (env) => asMine(env, "purchasing", (db) => purchasingContext(db as never).then(ok))),
  route("/pembelian/pemasok", "filtered", marker, (env) => asMine(env, "purchasing", (db) => listSuppliers(db as never).then(ok))),
  route("/pembelian/pemasok/[id]", "not-found", marker, (env, v) => asMine(env, "purchasing", (db) => getSupplier(db as never, v.supplier).then(ok, notFound))),
  // the pages with a form offer only the caller's suppliers, items, batches, branches and receipts
  route("/pembelian/pemasok/baru", "filtered", marker, (env) => asMine(env, "purchasing", (db) => purchasingContext(db as never).then(ok))),
  route("/pembelian/pemasok/[id]/ubah", "not-found", marker, (env, v) => asMine(env, "purchasing", (db) => getSupplier(db as never, v.supplier).then(ok, notFound))),
  route("/pembelian/po/baru", "filtered", marker, (env) => asMine(env, "purchasing", (db) => purchasingContext(db as never).then(ok))),
  ...["/pembelian/po", "/pembelian/po/@daftar", "/pembelian/po/@daftar#default"].map((id) => route(id, "filtered", idMarker("po"), (env) => asMine(env, "purchasing", async (db) => ok([await listPurchaseOrders(db as never, env.actor.branchId), await draftApprovals(db as never, env.actor.branchId), await supplierWeeks(db as never, env.actor.branchId)])))), // the page, the list beside it and its default read the same
  route("/pembelian/po/[id]", "not-found", idMarker("po"), (env, v) => asMine(env, "purchasing", (db) => getPurchaseOrder(db as never, v.po).then(ok, notFound))),
  // 0196: the edit page reads the PO and its owner approval; each one is refused on its own
  route("/pembelian/po/[id]/ubah", "not-found", idMarker("po"), async (env, v) => {
    const po = await asMine(env, "purchasing", (db) => getPurchaseOrder(db as never, v.po).then(ok, notFound));
    const approval = await asMine(env, "purchasing", (db) => purchaseOrderApproval(db as never, v.po).then(ok, notFound));
    return po.status === 404 && approval.status === 404 ? po : ok({ po: po.body, approval: approval.body });
  }),
  route("/pembelian/penerimaan", "filtered", idMarker("receipt"), (env) => asMine(env, "pharmacist", async (db) => ok([await listReceipts(db as never, null), await listReceiptDrafts(db as never, null)]))),
  // ?po= of B is not found; without a PO the page offers the caller's suppliers and items
  route("/pembelian/penerimaan/baru", "not-found", idMarker("po"), async (env, v) => {
    const po = await asMine(env, "pharmacist", (db) => getPurchaseOrder(db as never, v.po).then(ok, notFound));
    const own = await asMine(env, "pharmacist", (db) => purchasingContext(db as never).then(ok));
    return po.status === 404 && !JSON.stringify(own.body).includes(v.name) ? po : ok({ po: po.body, own: own.body });
  }),
  route("/pembelian/retur/baru", "filtered", marker, (env) => asMine(env, "purchasing", async (db) => {
    const ctx = await purchasingContext(db as never);
    const batches = [];
    for (const s of ctx.suppliers) batches.push(await returnableBatches(db as never, s.id, env.actor.branchId));
    return ok([ctx, batches]);
  })),
  route("/pembelian/transfer/baru", "filtered", idMarker("batch"), (env) => asMine(env, "purchasing", async (db) => {
    const holdings = [];
    for (const d of await listDepots(db as never, env.actor.branchId)) holdings.push((await getDepot(db as never, d.id)).holdings);
    return ok([(await purchasingContext(db as never)).branches, holdings]);
  })),
  route("/pembelian/retur", "filtered", idMarker("ret"), (env) => asMine(env, "pharmacist", (db) => listReturns(db as never, null).then(ok))),
  route("/pembelian/transfer", "filtered", idMarker("transfer"), (env) => asMine(env, "pharmacist", async (db) => ok([await listTransfers(db as never, null), await openTransfers(db as never, null)]))),
  ...["/pembelian/utang", "/pembelian/utang/@daftar", "/pembelian/utang/@daftar#default"].map((id) => route(id, "filtered", idMarker("invoice"), (env) => asMine(env, "finance", (db) => payableOverview(db as never, env.actor.branchId).then(ok)))), // the page, the list beside it and its default read the same
  route("/pembelian/utang/baru", "filtered", idMarker("receiptRow"), (env) => asMine(env, "purchasing", (db) => payableOverview(db as never, env.actor.branchId).then(ok))),
  // GF-9 (0536): what is due with every account, on screen and on paper; the orders to pay in advance; the accounts
  ...["/pembelian/utang/bayar", "/pembelian/utang/bayar/cetak"].map((id) => route(id, "filtered", idMarker("invoice"), (env) => asMine(env, "finance", async (db) => ok([await payableOverview(db as never, env.actor.branchId), await supplierAccountsOf(db as never, null)])))),
  route("/pembelian/utang/muka", "filtered", idMarker("supplier"), (env) => asMine(env, "finance", async (db) => ok([await advanceOrders(db as never, env.actor.branchId), await payableOverview(db as never, env.actor.branchId)]))),
  route("/pembelian/utang/rekening", "filtered", idMarker("supplier"), async (env, v) => {
    if (!(await asB(env, "finance", (db) => supplierAccountsOf(db as never, v.supplier))).length) await asB(env, "purchasing", (db) => proposeAccount(db as never, crypto.randomUUID(), v.supplier, { bank: "BCA", number: "1234567890", holder: v.name }));
    return asMine(env, "finance", (db) => supplierAccountsOf(db as never, null).then(ok));
  }),
  route("/pembelian/utang/[id]", "not-found", idMarker("invoice"), (env, v) => asMine(env, "finance", (db) => getPayable(db as never, v.invoice).then(ok, notFound))),
  {
    kind: "action",
    id: "app/(app)/pembelian/actions",
    marker,
    async run(env) {
      const v = await victim(env);
      const x = await rulesVictim(env, v);
      const B = env.victim;
      const { medicine } = await rulesOf(env, B.tenantId, B.branchId);
      const k = () => crypto.randomUUID();
      // the caller's own supplier and item, so an edit of B's PO is refused for the PO itself (as B, the control: the PO's own)
      const mine = env.actor.tenantId === env.victim.tenantId ? v : { item: await itemOf(env, env.actor.tenantId, env.actor.branchId), supplier: (await asMine(env, "purchasing", (db) => saveSupplier(db as never, k(), null, { name: `PT Pemasok Sendiri ${k().slice(0, 8)}` }))).supplierId };
      const attempts = {
        supplier: await outcome(asMine(env, "purchasing", (db) => saveSupplier(db as never, k(), v.supplier, { name: `${v.name} ubah` }))),
        po: await outcome(asMine(env, "purchasing", (db) => savePurchaseOrder(db as never, k(), null, { supplierId: v.supplier, branchId: env.actor.branchId,
          lines: [{ itemId: v.item, quantity: "1", unitPrice: 1 }] }))),
        // a draft PO of B (nothing received) to cancel
        cancel: await outcome(as(env, env.victim.tenantId, env.victim.branchId, "purchasing", (db) => savePurchaseOrder(db as never, k(), null, { supplierId: v.supplier,
          branchId: env.victim.branchId, lines: [{ itemId: v.item, quantity: "1", unitPrice: 1 }] })).then((r) =>
          asMine(env, "purchasing", (db) => cancelPurchaseOrder(db as never, k(), r.poId, "Coba lintas")))),
        // 0196: ask the owner for, and edit, a draft of B at the SET-43 limit
        request: await outcome(as(env, env.victim.tenantId, env.victim.branchId, "purchasing", (db) => savePurchaseOrder(db as never, k(), null, { supplierId: v.supplier,
          branchId: env.victim.branchId, lines: [{ itemId: v.item, quantity: "100", unitPrice: 100_000 }] })).then((r) =>
          asMine(env, "purchasing", (db) => requestPurchaseOrderApproval(db as never, k(), r.poId, "Coba lintas")))),
        edit: await outcome(as(env, env.victim.tenantId, env.victim.branchId, "purchasing", (db) => savePurchaseOrder(db as never, k(), null, { supplierId: v.supplier,
          branchId: env.victim.branchId, lines: [{ itemId: v.item, quantity: "1", unitPrice: 1 }] })).then((r) =>
          asMine(env, "purchasing", (db) => savePurchaseOrder(db as never, k(), r.poId, { supplierId: mine.supplier, branchId: env.actor.branchId, lines: [{ itemId: mine.item, quantity: "2", unitPrice: 1 }] })))),
        receive: await outcome(asMine(env, "pharmacist", (db) => receiveGoods(db as never, k(), null, { supplierId: v.supplier, poId: v.po,
          lines: [{ itemId: v.item, batchNo: `LNT-${k().slice(0, 6)}`, expiry: "2099-01-01", quantity: "1" }] }))),
        return: await outcome(asMine(env, "purchasing", (db) => returnToSupplier(db as never, k(), env.actor.branchId, { supplierId: v.supplier, batchId: v.batch, quantity: "1",
          reason: "other", note: "Coba lintas" }))),
        pay: await outcome(asMine(env, "finance", (db) => recordPayment(db as never, k(), env.actor.branchId, { supplierId: v.supplier, amount: 1, method: "cash", paidOn: "2026-11-12",
          allocations: [{ invoiceId: v.invoice }] }))),
        transfer: await outcome(asMine(env, "purchasing", (db) => cancelTransfer(db as never, k(), v.transfer!))),
        // review 2665ab81 P1-1: invoice, credit note and credit application on B's receipt, return and invoice
        invoice: await outcome(asMine(env, "purchasing", (db) => recordInvoice(db as never, k(), env.actor.branchId, { supplierId: v.supplier, number: `LNT-${k().slice(0, 8)}`,
          invoiceDate: "2026-11-12", lines: [{ receiptId: v.receiptRow }] }))),
        credit: await outcome(asMine(env, "purchasing", (db) => recordCreditNote(db as never, k(), env.actor.branchId, { supplierId: v.supplier, number: `NKL-${k().slice(0, 8)}`,
          amount: 1, issuedOn: "2026-11-12", returnId: v.ret }))),
        apply: await outcome(as(env, env.victim.tenantId, env.victim.branchId, "finance", (db) => recordCreditNote(db as never, k(), env.victim.branchId, { supplierId: v.supplier,
          number: `NKA-${k().slice(0, 8)}`, amount: 1, issuedOn: "2026-11-12", invoiceId: v.invoice })).then((c) =>
          asMine(env, "finance", (db) => applyCredit(db as never, k(), c.creditNoteId, v.invoice)))),
        // HYG-AUDIT-22 Batalkan Faktur / Pembayaran / Nota Kredit (supplier_payable_reverse), each on a fresh row of B
        reverseInvoice: await outcome(asB(env, "pharmacist", (db) => receiveGoods(db as never, k(), null, { supplierId: v.supplier, poId: v.po,
          lines: [{ itemId: v.item, batchNo: `RVI-${k().slice(0, 6)}`, expiry: "2099-01-01", quantity: "1" }] }))
          .then(async ({ receiptId }) => (await env.owner.query(`select id from supplier_receipts where source_id = $1`, [receiptId])).rows[0].id as string)
          .then((row) => asB(env, "purchasing", (db) => recordInvoice(db as never, k(), env.victim.branchId, { supplierId: v.supplier, number: `RVI-${k().slice(0, 8)}`,
            invoiceDate: "2026-11-12", lines: [{ receiptId: row }] })))
          .then(({ invoiceId }) => asMine(env, "purchasing", (db) => reversePayable(db as never, k(), "invoice", invoiceId, "Coba lintas")))),
        reversePayment: await outcome(asB(env, "finance", (db) => recordPayment(db as never, k(), env.victim.branchId, { supplierId: v.supplier, amount: 1, method: "cash",
          paidOn: "2026-11-12", allocations: [{ invoiceId: v.invoice }] }))
          .then(({ paymentId }) => asMine(env, "finance", (db) => reversePayable(db as never, k(), "payment", paymentId, "Coba lintas")))),
        reverseCredit: await outcome(asB(env, "finance", (db) => recordCreditNote(db as never, k(), env.victim.branchId, { supplierId: v.supplier,
          number: `NKR-${k().slice(0, 8)}`, amount: 1, issuedOn: "2026-11-12", invoiceId: v.invoice }))
          .then(({ creditNoteId }) => asMine(env, "finance", (db) => reversePayable(db as never, k(), "credit_note", creditNoteId, "Coba lintas")))),
        // HYG-AUDIT-80 (wave 30 audit should-fix 2) Hapus Harapan Kredit on a fresh return of B (its expectation is still 'expected')
        writeOff: await outcome(asB(env, "purchasing", (db) => returnToSupplier(db as never, k(), env.victim.branchId, { supplierId: v.supplier, batchId: v.batch,
          quantity: "1", reason: "quality", note: "Retur rahasia dua" }))
          .then(({ returnId }) => asMine(env, "finance", (db) => requestWriteOff(db as never, k(), returnId, "Coba lintas klinik")))),
        // 0256: money back on B's credit note
        creditRefund: await outcome(asB(env, "finance", (db) => recordCreditNote(db as never, k(), env.victim.branchId, { supplierId: v.supplier,
          number: `NKU-${k().slice(0, 8)}`, amount: 1, issuedOn: "2026-11-12", invoiceId: v.invoice }))
          .then(({ creditNoteId }) => asMine(env, "finance", (db) => recordCreditRefund(db as never, k(), creditNoteId, { amount: 1, receivedOn: "2026-11-12", reference: "TRF-1" })))),
        // GF-9 (0536): several invoices at once, money for B's order, an account for B's supplier and the decision on it
        payMany: await outcome(asB(env, "pharmacist", (db) => receiveGoods(db as never, k(), null, { supplierId: v.supplier, poId: v.po, lines: [{ itemId: v.item, batchNo: `BYR-${k().slice(0, 6)}`, expiry: "2099-01-01", quantity: "1" }] }))
          .then(async ({ receiptId }) => (await env.owner.query(`select id from supplier_receipts where source_id = $1`, [receiptId])).rows[0].id as string)
          .then((row) => asB(env, "purchasing", (db) => recordInvoice(db as never, k(), env.victim.branchId, { supplierId: v.supplier, number: `BYR-${k().slice(0, 8)}`, invoiceDate: "2026-11-12", lines: [{ receiptId: row }] })))
          .then(({ invoiceId }) => asMine(env, "finance", (db) => recordPayment(db as never, k(), env.actor.branchId, { supplierId: v.supplier, amount: 1, method: "cash", paidOn: "2026-11-12", exact: true, allocations: [{ invoiceId, amount: 1 }] })))),
        payAhead: await outcome(asB(env, "purchasing", async (db) => {
          const { poId } = await savePurchaseOrder(db as never, k(), null, { supplierId: v.supplier, branchId: env.victim.branchId, lines: [{ itemId: v.item, quantity: "1", unitPrice: 10 }] });
          await sendPurchaseOrder(db as never, k(), poId);
          return poId;
        }).then((poId) => asMine(env, "finance", (db) => recordPayment(db as never, k(), env.actor.branchId, { supplierId: v.supplier, amount: 1, method: "cash", paidOn: "2026-11-12", poId })))),
        account: await outcome(asB(env, "purchasing", (db) => saveSupplier(db as never, k(), null, { name: `PT Rekening ${k().slice(0, 8)}` })).then(({ supplierId }) =>
          asMine(env, "purchasing", (db) => proposeAccount(db as never, k(), supplierId, { bank: "BCA", number: "1234567890", holder: "Coba lintas" })))),
        accountDecide: await outcome(asB(env, "purchasing", async (db) => {
          const { supplierId } = await saveSupplier(db as never, k(), null, { name: `PT Rekening ${k().slice(0, 8)}` });
          return (await proposeAccount(db as never, k(), supplierId, { bank: "BCA", number: "1234567890", holder: "Pemasok B" })).accountId;
        }).then((id) => asMine(env, "finance", (db) => decideAccount(db as never, k(), id, "approve")))),
        // Alokasikan: B overpays (no target: every open invoice of this run's supplier is settled, the rest stays unallocated), then
        // gets a fresh open invoice; A's finance cannot allocate B's remainder to it. Last, because it settles B's open invoices.
        allocate: await outcome(asB(env, "finance", (db) => recordPayment(db as never, k(), env.victim.branchId, { supplierId: v.supplier, amount: 1_000_000, method: "cash",
          paidOn: "2026-11-12" }))
          .then(async ({ paymentId }) => {
            const { receiptId } = await asB(env, "pharmacist", (db) => receiveGoods(db as never, k(), null, { supplierId: v.supplier, poId: v.po,
              lines: [{ itemId: v.item, batchNo: `ALC-${k().slice(0, 6)}`, expiry: "2099-01-01", quantity: "1" }] }));
            const row = (await env.owner.query(`select id from supplier_receipts where source_id = $1`, [receiptId])).rows[0].id as string;
            const { invoiceId } = await asB(env, "purchasing", (db) => recordInvoice(db as never, k(), env.victim.branchId, { supplierId: v.supplier,
              number: `ALC-${k().slice(0, 8)}`, invoiceDate: "2026-11-12", lines: [{ receiptId: row }] }));
            return asMine(env, "finance", (db) => allocatePayment(db as never, k(), paymentId, [{ invoiceId }]));
          })),
      };
      // 0234: each command on B's receipt, prepared receipt, order, supplier, branch, colleague, delegation and invoice
      const bare = async (qty: string) => (await as(env, B.tenantId, B.branchId, "pharmacist", (db) => submitReceipt(db, k(), null, { supplierId: v.supplier, lines: [{ itemId: v.item, batchNo: `BRE-${k().slice(0, 6)}`, expiry: "2099-01-01", quantity: qty, unitCost: 100_000 }] }))).receiptId!;
      const small = await bare("1");
      const refused = await bare("100");
      const review = (await asB(env, "owner", (db) => getReceipt(db as never, refused))).review!.approval_id;
      await asB(env, "owner", (db) => decideApproval(db as never, review, false, "Tidak diminta"));
      const extra = {
        confirm: await outcome(asMine(env, "pharmacist", (db) => submitReceipt(db as never, k(), null, { supplierId: v.supplier, poId: x.draftPo, draftId: x.draft, lines: [{ itemId: v.item, batchNo: `KNF-${k().slice(0, 6)}`, expiry: "2099-01-01", quantity: "1" }] }))),
        close: await outcome(prepare(env, B.tenantId, B.branchId, v.supplier, v.item, k().slice(0, 6)).then((d) => asMine(env, "pharmacist", (db) => closeReceiptDraft(db as never, k(), d.draft, "Coba lintas")))),
        reverse: await outcome(asMine(env, "pharmacist", (db) => reverseReceipt(db as never, k(), small, "Coba lintas"))),
        ask: await outcome(asMine(env, "purchasing", (db) => askReceiptReview(db as never, k(), refused, "Coba lintas"))),
        sign: await outcome(asMine(env, "pharmacist", (db) => signPurchaseOrder(db as never, k(), x.order, x.version))),
        licence: await outcome(asMine(env, "purchasing", (db) => recordLicence(db as never, k(), v.supplier, { kind: "distributor", licenceNo: "PBF-LINTAS", certificateNo: "CDOB-LINTAS", certificateUntil: "2099-01-01" }))),
        rules: await outcome(asMine(env, "owner", (db) => setPurchasingRules(db as never, k(), B.branchId, wibDay(300), true))),
        delegate: await outcome(asMine(env, "pharmacist", (db) => recordDelegation(db as never, k(), null, { staffId: x.colleague, validFrom: wibDay(0), validUntil: wibDay(5), paperRef: "SPD-LINTAS", fileName: "x.pdf", content: PDF }))),
        revoke: await outcome(asMine(env, "pharmacist", (db) => revokeDelegation(db as never, k(), x.delegation, "Coba lintas"))),
        paper: await outcome(asMine(env, "purchasing", (db) => addInvoicePaper(db as never, k(), v.invoice, "lintas.pdf", PDF))),
        medicineReceipt: await outcome(asMine(env, "pharmacist", (db) => submitReceipt(db as never, k(), null, { supplierId: v.supplier, check: { checked: true }, lines: [{ itemId: medicine, batchNo: `OBT-${k().slice(0, 6)}`, expiry: "2099-01-01", quantity: "1", unitCost: 1 }] }))),
      };
      Object.assign(attempts, extra);
      // 0247: each command on B's transfers, differences and decisions; the witness is B's own
      const y = await shortVictim(env, v);
      const fresh = await asB(env, "purchasing", async (db) => sendToBranch(db as never, k(), { fromDepotId: (await env.owner.query(`select id from depots where branch_id = $1 and is_default`, [B.branchId])).rows[0].id as string,
        toBranchId: (await env.owner.query(`select to_branch_id b from depot_transfers where id = $1`, [v.transfer])).rows[0].b as string, lines: [{ batchId: v.batch, quantity: "1" }] }));
      const freshLine = (await env.owner.query(`select id from depot_transfer_lines where transfer_id = $1`, [fresh.transferId])).rows[0].id as string;
      const witnessId = (await env.owner.query(`select id from staff where tenant_id = $1 and display_name = 'Staf Pembelian owner'`, [B.tenantId])).rows[0].id as string;
      Object.assign(attempts, {
        transferReceive: await outcome(asMine(env, "purchasing", (db) => receiveChecked(db as never, k(), fresh.transferId, { depotId: null, checked: true, lines: [{ lineId: freshLine, good: "1", damaged: "0" }] }))),
        transferDecide: await outcome(asMine(env, "owner", (db) => decideDifference(db as never, k(), y.missing, { foundTo: "1", reason: "Coba lintas" }))),
        transferRelease: await outcome(asMine(env, "pharmacist", (db) => releaseDamaged(db as never, k(), y.damaged, { quantity: "1", reason: "Coba lintas", file: EVIDENCE }))),
        transferDispose: await outcome(asMine(env, "pharmacist", (db) => disposeDamaged(db as never, k(), y.loss, { witnessId, packagingDestroyed: true }))),
        transferMove: await outcome(asMine(env, "owner", (db) => moveLoss(db as never, k(), y.loss, "to", "Coba lintas"))),
        transferRequest: await outcome(asMine(env, "purchasing", (db) => noteRequest(db as never, k(), fresh.transferId, { shortage: "urgent", requestNo: "SP-LINTAS", requestedOn: wibDay(0), pharmacistName: "Apoteker Lintas" }))),
      });
      const read = await asMine(env, "purchasing", (db) => getPurchaseOrder(db as never, v.po).then((x) => x.supplier_name, () => null));
      return { attempts, body: { ...attempts, read } };
    },
  },
);
