// Pembelian data (UX-52, PR-17, PR-75, PR-90; T-067). The database decides what each role reads; a branch role reads
// its active branch, a tenant-wide role picks one (?cabang=). Money appears only for cost readers (the readers mask it).
import "server-only";
import { cache } from "react";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { getDepot, listDepots, listTransfers, type DepotDetail, type DepotRow, type TransferRow } from "../../../modules/inventory/depots/depots";
import { onOrder } from "../../../modules/inventory/alerts/alerts";
import { type ItemRow, listItems } from "../../../modules/inventory/stock";
import { cosmeticInjected } from "../../../modules/inventory/groups";
import { itemCodes } from "../../../modules/inventory/registration";
import { itemPacks } from "../../../modules/inventory/pack";
import { openTransfers, transferCase } from "../../../modules/inventory/transfers/transfers";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import {
  draftApprovals, getPurchaseOrder, lastPrices, listPurchaseOrders, listReceipts, payableOverview, purchaseOrderApproval, purchasingContext, type PayableOverview, type PoApproval, type PoDetail, type PoRow, type PurchasingContext,
  type ReceiptRow,
} from "../../../modules/purchasing/payables/payables";
import {
  getPayable, invoicePayments, getReceipt, getReceiptDraft, getReturn, listDelegations, listReceiptDrafts, poFacts, receivingFacts, supplierLicences, supplierWeeks,
} from "../../../modules/purchasing/rules/rules";
import { getSupplier, listReturns, listSuppliers, returnableBatches, type ReturnableBatch, type Supplier, type SupplierDetail, type SupplierReturn } from "../../../modules/purchasing/suppliers/suppliers";
import { byDue, READERS } from "./labels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// all: the header says "Semua Cabang" and the address names no branch; a list then shows every branch, a form asks for one (owner question 14).
export type Frame = { ctx: RenderedContext; p: PurchasingContext; branch: { id: string; name: string }; all: boolean };
type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "not-found" };
const notFound = (e: unknown) => e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN");

async function frame<T>(cabang: string | undefined, fn: (db: Db, f: Frame) => Promise<T>): Promise<NotOk | ({ kind: "ok" } & Frame & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if ((c.actingRole === "manager" || c.actingRole === "pharmacist") && !c.activeBranchId) return { kind: "no-branch" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const p = await purchasingContext(db);
      const pick = p.branches.find((b) => b.id === cabang) ?? p.branches.find((b) => b.id === p.active_branch_id) ?? p.branches[0];
      if (!pick) return { kind: "no-branch" as const };
      const f: Frame = { ctx: renderedContext(c), p, branch: pick, all: !p.active_branch_id && p.branches.length > 1 && pick.id !== cabang };
      return { kind: "ok" as const, ...f, ...(await fn(db, f)) };
    });
  } catch (e) {
    if (notFound(e)) return { kind: "not-found" };
    throw e;
  }
}

// lazy: one reader call per branch (a clinic has 1 to 5); a reader over all branches when a clinic has many more.
async function each<T>(f: Frame, fn: (b: { id: string; name: string }) => Promise<T>): Promise<T[]> {
  const out: T[] = [];
  for (const b of f.all ? f.p.branches : [f.branch]) out.push(await fn(b)); // one connection: one query at a time
  return out;
}
const newest = <T,>(xs: T[], at: (x: T) => string) => [...xs].sort((a, b) => at(b).localeCompare(at(a)));

export const homeRole = async () => {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  return { kind: "ok" as const, role: rc.kind === "ok" ? rc.active.context.actingRole : null };
};
// The frame alone: the forms that need only suppliers, items and the branch (Buat PO, Terima Barang tanpa PO, Tambah Pemasok).
export const loadFrame = (cabang?: string) => frame(cabang, async () => ({}));
export const loadSuppliers = (cabang?: string) => frame(cabang, async (db) => ({ suppliers: (await listSuppliers(db)) as Supplier[] }));
export async function loadSupplier(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(undefined, async (db) => ({ supplier: (await getSupplier(db, id)) as SupplierDetail, licences: await supplierLicences(db, id) }));
}
// cached: the list and the page beside it (@daftar) ask for the same rows in one request
export const loadPos = cache((cabang?: string) => frame(cabang, async (db, f) => {
  const per = await each(f, async (b) => ({ pos: (await listPurchaseOrders(db, b.id)) as PoRow[], approvals: await draftApprovals(db, b.id),
    weeks: f.p.role === "owner" ? (await supplierWeeks(db, b.id)).map((w) => ({ ...w, branch: b })) : [] }));
  return { pos: newest(per.flatMap((x) => x.pos), (p) => p.created_at), approvals: Object.assign({}, ...per.map((x) => x.approvals)) as Record<string, PoApproval>, weeks: per.flatMap((x) => x.weeks) };
}));
export async function loadPo(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(undefined, async (db, f) => {
    const po = (await getPurchaseOrder(db, id)) as PoDetail;
    return { po, last: f.p.can_po && f.p.money && po.state === "draft" ? await lastPrices(db, po.branch_id) : {}, approval: await purchaseOrderApproval(db, id), facts: await poFacts(db, id), packs: Object.fromEntries(await itemPacks(db))  };
  });
}
export const RECEIPTS_SHOWN = 50;
export const loadReceipts = (cabang?: string) => frame(cabang, async (db, f) => {
  const per = await each(f, async (b) => ({ receipts: (await listReceipts(db, b.id, RECEIPTS_SHOWN)) as ReceiptRow[], drafts: await listReceiptDrafts(db, b.id) }));
  return { receipts: newest(per.flatMap((x) => x.receipts), (r) => r.received_at).slice(0, RECEIPTS_SHOWN), drafts: per.flatMap((x) => x.drafts) };
});
// Terima Barang: the frame with what the medicine rules of the branch ask (0234); against a PO its open lines, from a draft its lines.
export async function loadReceiveForm(q: { cabang?: string; po?: string; siap?: string }) {
  if ((q.po && !UUID.test(q.po)) || (q.siap && !UUID.test(q.siap))) return { kind: "not-found" as const };
  return frame(q.cabang, async (db, f) => {
    const draft = q.siap ? await getReceiptDraft(db, q.siap) : null;
    const id = draft?.po_id ?? q.po ?? null;
    const po = id ? ((await getPurchaseOrder(db, id)) as PoDetail) : null;
    const at = draft?.branch_id ?? po?.branch_id ?? f.branch.id;
    return { draft, po, own: po ? (await poFacts(db, po.id)).own : false, facts: { ...(await receivingFacts(db, at)), never: await cosmeticInjected(db), codes: await itemCodes(db) }, at: f.p.branches.find((b) => b.id === at) ?? f.branch };
  });
}
export async function loadReceipt(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(undefined, async (db) => ({ receipt: await getReceipt(db, id) }));
}
export async function loadDraft(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(undefined, async (db) => ({ draft: await getReceiptDraft(db, id) }));
}
export const loadReturns = (cabang?: string) => frame(cabang, async (db, f) => {
  // what the supplier delivered and still lies in a depot, a row per depot: a used or destroyed batch cannot go back
  const returnable: { supplier_id: string; batch_id: string; depot_id: string; label: string; open: number; unit: string }[] = [];
  if (f.p.can_return && !f.all) for (const s of f.p.suppliers.filter((x) => x.active)) {
    for (const b of (await returnableBatches(db, s.id, f.branch.id)) as ReturnableBatch[]) for (const x of b.depots) {
      const open = Math.min(Number(b.open), Number(x.sealed));
      if (open > 0) returnable.push({ supplier_id: s.id, batch_id: b.batch_id, depot_id: x.depot_id, label: `${b.item} · ${b.batch_no} · ${x.name}`, open, unit: b.unit });
    }
  }
  return { returns: newest((await each(f, async (b) => (await listReturns(db, b.id)) as SupplierReturn[])).flat(), (r) => r.returned_at), returnable };
});
export async function loadReturn(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(undefined, async (db) => ({ ret: await getReturn(db, id) }));
}
export const loadTransfers = (cabang?: string) => frame(cabang, async (db, f) => {
  const depots = (await each(f, async (b) => ((await listDepots(db, b.id)) as DepotRow[]).map((x) => ({ ...x, branch_id: b.id })))).flat().filter((d) => d.active);
  const holdings: DepotDetail["holdings"][number] extends infer H ? (H & { depot_id: string })[] : never = [];
  if (f.p.can_transfer && !f.all) for (const d of depots.filter((x) => x.kind !== "ruang")) {
    for (const h of ((await getDepot(db, d.id)) as DepotDetail).holdings) if (!h.unfit && h.quantity > 0) holdings.push({ ...h, depot_id: d.id });
  }
  // over all branches one transfer is in the list of its sender and of its receiver
  const transfers = [...new Map((await each(f, async (b) => (await listTransfers(db, b.id)) as TransferRow[])).flat().map((t) => [t.id, t])).values()];
  const open = [...new Map((await each(f, (b) => openTransfers(db, b.id))).flat().map((t) => [t.id, t])).values()];
  const facts = holdings.length > 0 ? await receivingFacts(db, f.branch.id) : null; // which of them are medicine
  return { transfers: newest(transfers, (t) => t.created_at), depots, holdings, open, medicine: facts?.medicine ?? [], today: facts?.today ?? "" };
});
/** One transfer (0247): at the sender or the receiver; the database says what this reader may do. */
export async function loadTransfer(id: string) {
  return UUID.test(id) ? frame(undefined, async (db) => {
    const transfer = await transferCase(db, id);
    // the requests this person may take back: approval_cancel takes only the requester's own
    const asked = transfer.differences.flatMap((x) => x.decisions).filter((r) => r.state === "pending_approval" && r.approval_id).map((r) => r.approval_id as string);
    const mine = asked.length === 0 ? [] : (await db.query<{ id: string }>(`select id from approvals where id = any($1::uuid[]) and state = 'pending' and requested_by = app_staff_id()`, [asked])).rows.map((r) => r.id);
    return { transfer, mine };
  }) : { kind: "not-found" as const };
}
export const loadRules = (cabang?: string) => frame(cabang, async (db, f) => ({
  facts: await receivingFacts(db, f.branch.id), delegations: ["pharmacist", "owner", "auditor"].includes(f.p.role) ? await listDelegations(db, f.branch.id) : null,
}));
type Of<T> = T & { branch_id: string };
// Every branch's overview together, each row with its branch; a supplier's balance is added up over the branches.
export type Payables = { today: string } & { [K in "invoices" | "uninvoiced" | "payments" | "credit_notes" | "expected_credits" | "written_off" | "credit_refunds"]: Of<PayableOverview[K][number]>[] } & { balances: PayableOverview["balances"] };
export const loadPayables = cache((cabang?: string) => frame(cabang, async (db, f) => {
  if (!f.p.money) return { ov: null };
  const per = await each(f, async (b) => (await payableOverview(db, b.id)) as PayableOverview);
  const of = <K extends "invoices" | "uninvoiced" | "payments" | "credit_notes" | "expected_credits" | "written_off" | "credit_refunds">(k: K) =>
    per.flatMap((o) => ((o[k] ?? []) as PayableOverview[K][number][]).map((x) => ({ ...x, branch_id: o.branch_id }))) as Of<PayableOverview[K][number]>[];
  const balances = new Map<string, PayableOverview["balances"][number]>();
  for (const x of per.flatMap((o) => o.balances)) {
    const y = balances.get(x.supplier_id);
    balances.set(x.supplier_id, y ? { ...y, open_payable: Number(y.open_payable) + Number(x.open_payable), unallocated_payments: Number(y.unallocated_payments) + Number(x.unallocated_payments),
      available_credits: Number(y.available_credits) + Number(x.available_credits) } : x);
  }
  const ov: Payables = { today: per[0].today, invoices: byDue(of("invoices")), uninvoiced: of("uninvoiced"), payments: of("payments"), credit_notes: of("credit_notes"), expected_credits: of("expected_credits"), written_off: of("written_off"), credit_refunds: of("credit_refunds"), balances: [...balances.values()] };
  return { ov };
}));
// The order each receipt of an invoice came from, by receipt.
async function receiptOrders(db: Db, receipts: string[]): Promise<Record<string, { id: string; number: string }>> {
  if (receipts.length === 0) return {};
  const r = await db.query<{ receipt: string; id: string; number: string }>(
    `select g.id as receipt, p.id, p.number from goods_receipts g join purchase_orders p on p.tenant_id = g.tenant_id and p.id = g.po_id where g.id = any($1::uuid[])`, [receipts]);
  return Object.fromEntries(r.rows.map((x) => [x.receipt, { id: x.id, number: x.number }]));
}
// One invoice whatever its age (payable_get, 0234).
export async function loadInvoice(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(undefined, async (db, f) => {
    if (!f.p.money) return { found: null, credits: [], orders: {}, payments: [] };
    const found = await getPayable(db, id);
    // what the supplier still owes this branch: finance takes it off before paying
    const credits = f.p.can_pay && found.invoice.state === "open" ? (await payableOverview(db, found.branch.id)).credit_notes
      .filter((c) => c.supplier_id === found.invoice.supplier_id && c.state === "live" && Number(c.available) > 0) : [];
    const orders = await receiptOrders(db, found.lines.flatMap((l) => (l.goods_receipt_id ? [l.goods_receipt_id] : [])));
    return { found, credits, orders, payments: await invoicePayments(db, id) };
  });
}
// Buat PO: the items below their minimum at the branch, each up to its target (?dari=menipis), in the use unit; `barang` narrows it to one.
// What a supplier is still to bring counts as there, so nothing is ordered twice; a draft is only named.
export const loadPoForm = (cabang?: string, low = false, barang?: string) => frame(cabang, async (db, f) => {
  const packs = Object.fromEntries(await itemPacks(db));
  const last = f.p.can_po && f.p.money && !f.all ? await lastPrices(db, f.branch.id) : {};
  if (!low || !f.p.can_po || f.all) return { packs, last, low: null };
  const open = await onOrder(db, f.branch.id);
  const below = ((await listItems(db, f.branch.id)) as ItemRow[]).filter((i) => i.low && (!barang || i.id === barang) && f.p.items.some((x) => x.id === i.id)).map((i) => {
    const ordered = open.filter((o) => o.item_id === i.id);
    const coming = ordered.reduce((n, o) => n + (o.state === "draft" ? 0 : o.open), 0);
    return { item: i.id, name: i.name, unit: i.unit, ordered, enough: Number(i.fit_quantity) + coming >= Number(i.min_qty), quantity: Math.round((Number(i.target_qty) - Number(i.fit_quantity) - coming) * 10_000) / 10_000 };
  });
  return { packs, last, low: { fill: below.filter((i) => !i.enough && i.quantity > 0), known: below.filter((i) => i.ordered.length > 0) } };
});
