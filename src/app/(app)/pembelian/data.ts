// Pembelian data (UX-52, PR-17, PR-75, PR-90; T-067). The database decides what each role reads; a branch role reads
// its active branch, a tenant-wide role picks one (?cabang=). Money appears only for cost readers (the readers mask it).
import "server-only";
import { cache } from "react";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { getDepot, listDepots, listTransfers, type DepotDetail, type DepotRow, type TransferRow } from "../../../modules/inventory/depots/depots";
import { onOrder } from "../../../modules/inventory/alerts/alerts";
import { goodsRequest } from "../../../modules/inventory/requests";
import { supplyOf } from "../../../modules/inventory/run-out";
import { type ItemRow, listItems } from "../../../modules/inventory/stock";
import { cosmeticInjected } from "../../../modules/inventory/groups";
import { itemCodes } from "../../../modules/inventory/registration";
import { itemPacks } from "../../../modules/inventory/pack";
import { branchDays, openTransfers, transferCase } from "../../../modules/inventory/transfers/transfers";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import {
  draftApprovals, getPurchaseOrder, lastPrices, listPurchaseOrders, payableOverview, purchaseOrderApproval, purchasingContext, type PayableOverview, type PoApproval, type PoDetail, type PoRow, type PurchasingContext,
} from "../../../modules/purchasing/payables/payables";
import { findInvoices, findReceipts, itemsNamed, type OlderInvoice, ordersWith } from "../../../modules/purchasing/find";
import { advanceOrders, supplierAccountsOf } from "../../../modules/purchasing/accounts";
import {
  getPayable, invoicePayments, getReceipt, getReceiptDraft, getReturn, listDelegations, listReceiptDrafts, poFacts, receivingFacts, supplierLicences, supplierWeeks,
} from "../../../modules/purchasing/rules/rules";
import { getSupplier, listReturns, listSuppliers, returnableBatches, type ReturnableBatch, type Supplier, type SupplierDetail, type SupplierReturn } from "../../../modules/purchasing/suppliers/suppliers";
import { byDue, FOR, READERS } from "./labels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// all: the header says "Semua Cabang" and the address names no branch; a list then shows every branch, a form asks for one (owner question 14).
export type Frame = { ctx: RenderedContext; p: PurchasingContext; branch: { id: string; name: string }; all: boolean };
type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "not-found" };
const ACCOUNT_READERS = new Set<string>(FOR.account);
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
const inView = (f: Frame) => (f.all ? f.p.branches : [f.branch]).map((b) => b.id);
/** ?cari= as typed, short enough to search with. */
export const searchOf = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 80) : "");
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
  return frame(undefined, async (db, f) => {
    const supplier = (await getSupplier(db, id)) as SupplierDetail;
    // the receipt each row belongs to, so the row opens it; opening stock and Terima Stok have none
    const from = await db.query<{ id: string; receipt: string }>(`select id, source_id as receipt from supplier_receipts where source_kind = 'goods_receipt' and id = any($1::uuid[])`, [supplier.receipts.map((r) => r.id)]);
    // what is still to pay, for who opens Utang Pemasok; read under the row policy of supplier_invoices
    const owed = f.p.money ? (await db.query<{ rp: string; n: number }>(`select coalesce(sum(total - paid_amount - credited_amount), 0)::text as rp, count(*)::int as n from supplier_invoices where supplier_id = $1 and state = 'open'`, [id])).rows[0] : null;
    return { supplier, owed, supply: await supplyOf(db, id), licences: await supplierLicences(db, id), accounts: ACCOUNT_READERS.has(f.p.role) ? await supplierAccountsOf(db, id) : null, receiptOf: Object.fromEntries(from.rows.map((r) => [r.id, r.receipt])) as Record<string, string | undefined> };
  });
}
// cached: the list and the page beside it (@daftar) ask for the same rows in one request
export const loadPos = cache((cabang?: string, cari = "") => frame(cabang, async (db, f) => {
  const per = await each(f, async (b) => ({ pos: (await listPurchaseOrders(db, b.id)) as PoRow[], approvals: await draftApprovals(db, b.id),
    weeks: f.p.role === "owner" ? (await supplierWeeks(db, b.id)).map((w) => ({ ...w, branch: b })) : [] }));
  // held: the orders with an item of that name, beside what the list itself shows (AU-goods-4)
  return { pos: newest(per.flatMap((x) => x.pos), (p) => p.created_at), held: cari ? await ordersWith(db, inView(f), await itemsNamed(db, f.branch.id, cari)) : new Set<string>(), approvals: Object.assign({}, ...per.map((x) => x.approvals)) as Record<string, PoApproval>, weeks: per.flatMap((x) => x.weeks) };
}));
export async function loadPo(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(undefined, async (db, f) => {
    const po = (await getPurchaseOrder(db, id)) as PoDetail;
    return { po, last: f.p.can_po && f.p.money && po.state === "draft" ? await lastPrices(db, po.branch_id) : {}, approval: await purchaseOrderApproval(db, id), facts: await poFacts(db, id), packs: Object.fromEntries(await itemPacks(db))  };
  });
}
export const RECEIPTS_SHOWN = 50;
export const loadReceipts = (cabang?: string, cari = "", hal: unknown = "") => frame(cabang, async (db, f) => {
  const found = await findReceipts(db, inView(f), cari, cari ? await itemsNamed(db, f.branch.id, cari) : [], typeof hal === "string" && /^\d{1,5}$/.test(hal) ? Number(hal) : 1, RECEIPTS_SHOWN);
  return { receipts: found.rows, total: found.total, page: found.page, drafts: (await each(f, (b) => listReceiptDrafts(db, b.id))).flat() };
});
// Terima Barang: the frame with what the medicine rules of the branch ask (0234); against a PO its open lines, from a draft its lines.
export async function loadReceiveForm(q: { cabang?: string; po?: string; siap?: string }) {
  if ((q.po && !UUID.test(q.po)) || (q.siap && !UUID.test(q.siap))) return { kind: "not-found" as const };
  return frame(q.cabang, async (db, f) => {
    const draft = q.siap ? await getReceiptDraft(db, q.siap) : null;
    const id = (draft ? draft.po_id : q.po) ?? null;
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
/** The Permintaan Barang a transfer or a PO answers (GF-3); null when it is not there for this reader or no longer waits. */
export const loadWish = (id: unknown) => frame(undefined, async (db) => {
  const r = typeof id === "string" && UUID.test(id) ? await goodsRequest(db, id) : null;
  return { wish: r?.answers ? r : null };
});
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
  return { transfers: newest(transfers, (t) => t.created_at), depots, holdings, open, medicine: facts?.medicine ?? [], days: await branchDays(db) };
});
/** One transfer (0247): at the sender or the receiver; the database says what this reader may do. */
export async function loadTransfer(id: string) {
  return UUID.test(id) ? frame(undefined, async (db) => {
    const transfer = await transferCase(db, id);
    // the requests this person may take back: approval_cancel takes only the requester's own
    const asked = transfer.differences.flatMap((x) => x.decisions).filter((r) => r.state === "pending_approval" && r.approval_id).map((r) => r.approval_id as string);
    const mine = asked.length === 0 ? [] : (await db.query<{ id: string }>(`select id from approvals where id = any($1::uuid[]) and state = 'pending' and requested_by = app_staff_id()`, [asked])).rows.map((r) => r.id);
    return { transfer, mine, askedToday: (await branchDays(db))[transfer.to_branch_id] ?? transfer.today };
  }) : { kind: "not-found" as const };
}
export const loadRules = (cabang?: string) => frame(cabang, async (db, f) => ({
  facts: await receivingFacts(db, f.branch.id), delegations: ["pharmacist", "owner", "auditor"].includes(f.p.role) ? await listDelegations(db, f.branch.id) : null,
}));
type Of<T> = T & { branch_id: string };
// Every branch's overview together, each row with its branch; a supplier's balance is added up over the branches.
export type Payables = { today: string } & { [K in "invoices" | "uninvoiced" | "payments" | "credit_notes" | "expected_credits" | "written_off" | "credit_refunds"]: Of<PayableOverview[K][number]>[] } & { balances: PayableOverview["balances"] };
export const loadPayables = cache((cabang?: string, cari = "") => frame(cabang, async (db, f) => {
  if (!f.p.money) return { ov: null, found: null };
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
  // found: the invoices ?cari= names, also those closed so long ago that the overview no longer holds them (AU-goods-4)
  if (!cari) return { ov, found: null };
  const hit = await findInvoices(db, inView(f), cari, await itemsNamed(db, f.branch.id, cari), new Set(ov.invoices.map((i) => i.id)));
  const found: OlderInvoice[] = [...ov.invoices.filter((i) => hit.ids.has(i.id)), ...hit.older];
  return { ov, found };
}));
/** Catat Faktur: what still has no invoice, and which delivery each line came with. */
export const loadUninvoiced = async (cabang?: string) => {
  const d = await loadPayables(cabang);
  if (d.kind !== "ok" || !d.ov || d.all) return d.kind === "ok" ? { ...d, notes: {} as Record<string, string> } : d;
  const ids = d.ov.uninvoiced.map((u) => u.receipt_id);
  const x = await frame(cabang, async (db) => ({ notes: Object.fromEntries((await db.query<{ id: string; note: string }>(`select id, coalesce(source_id, id) as note from supplier_receipts where id = any($1::uuid[])`, [ids])).rows.map((r) => [r.id, r.note])) as Record<string, string> }));
  return x.kind === "ok" ? { ...d, notes: x.notes } : x;
};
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
// GF-9 (0536): what is due until a date with the account of each supplier; the orders of a branch that can be paid in advance; every account.
export const loadPayWeek = (cabang?: string) => frame(cabang, async (db, f) => {
  if (!f.p.money) return { due: null };
  const invoices: Due[] = [], credits: { supplier_id: string; branch_id: string; available: number }[] = [], advances: typeof credits = [];
  let today = "";
  await each(f, async (b) => {
    const o = (await payableOverview(db, b.id)) as PayableOverview;
    today ||= o.today;
    invoices.push(...o.invoices.filter((i) => i.state === "open").map((i) => ({ ...i, branch_id: b.id, branch: b.name })));
    credits.push(...o.credit_notes.filter((c) => c.state === "live" && Number(c.available) > 0).map((c) => ({ supplier_id: c.supplier_id, branch_id: b.id, available: Number(c.available) })));
    advances.push(...o.payments.filter((x) => x.state === "live" && Number(x.unallocated) > 0).map((x) => ({ supplier_id: x.supplier_id, branch_id: b.id, available: Number(x.unallocated) })));
  });
  const who = await db.query<{ clinic: string; name: string | null }>(`select (select legal_name from tenants where id = app_tenant_id()) as clinic, (select display_name from staff where id = app_staff_id()) as name`);
  return { due: { today, invoices: byDue(invoices), credits, advances, accounts: await supplierAccountsOf(db, null), clinic: who.rows[0]?.clinic ?? "", by: who.rows[0]?.name ?? "" } };
});
export type Due = PayableOverview["invoices"][number] & { branch_id: string; branch: string };
export const loadAdvance = (cabang?: string) => frame(cabang, async (db, f) => {
  if (!f.p.can_pay || f.all) return { orders: [], unused: [], accounts: [], today: "" };
  const o = (await payableOverview(db, f.branch.id)) as PayableOverview;
  return { orders: await advanceOrders(db, f.branch.id), unused: o.payments.filter((x) => x.state === "live" && Number(x.unallocated) > 0), accounts: await supplierAccountsOf(db, null), today: o.today };
});
export const loadAccounts = () => frame(undefined, async (db, f) => ({ accounts: ACCOUNT_READERS.has(f.p.role) ? await supplierAccountsOf(db, null) : null }));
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
    return { item: i.id, name: i.name, unit: i.unit, ordered, enough: Math.round((Number(i.fit_quantity) + coming) * 10_000) / 10_000 >= Number(i.min_qty), quantity: Math.round((Number(i.target_qty) - Number(i.fit_quantity) - coming) * 10_000) / 10_000 };
  });
  return { packs, last, low: { fill: below.filter((i) => !i.enough && i.quantity > 0), known: below.filter((i) => i.ordered.length > 0) } };
});
