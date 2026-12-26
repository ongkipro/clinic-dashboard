// Stok data (UX-11, PR-17; T-060). The database decides what each role reads (DEC-070): owner, admin pusat,
// finance, purchasing and auditor name a branch (tenant-wide); manager and pharmacist read their active branch.
import "server-only";
import { refillDays } from "../../../modules/inventory/refill";
import { outOptions } from "../../../modules/inventory/outs";
import { itemCodes } from "../../../modules/inventory/registration";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import {
  batchWatch, disposalView, getCount, getItem, itemOptions, listCounts, listItems, stockContext, type CountDetail, type CountRow,
  type ItemDetail, type ItemOption, type ItemRow, type StockContext, type Watch,
} from "../../../modules/inventory/stock";
import { onOrder } from "../../../modules/inventory/alerts/alerts";
import { cardPeriod } from "../../../modules/inventory/card";
import { cardDocuments, cosmeticInjected } from "../../../modules/inventory/groups";
import { record } from "../../../modules/audit/audit";
import { itemProfile } from "./golongan/data";
import { CARD_EXPORTERS } from "./kartu/period";
import { countDue, countReport, unmarkedCostly } from "../../../modules/inventory/counts/counts";
import { openingTotals } from "../../../modules/inventory/opening/opening";
import { disposalReport } from "../../../modules/inventory/papers/papers";
import { releasePapers } from "../../../modules/inventory/transfers/transfers";
import { type RecallReach, recallList, recallReach } from "../../../modules/inventory/recall";
import { type DepotRow, listDepots } from "../../../modules/inventory/depots/depots";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { itemPhotos } from "../../../modules/org/photos/photos";
import { ownRequests } from "../../../modules/approvals/own-requests";
import { recallTrace, type RecallTrace } from "../../../modules/pharmacy/pharmacy";
import { READERS } from "./labels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Base = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" };
type Branch = { id: string; name: string };
// all: the header says "Semua Cabang" and the address names no branch: the lists then show every branch, as in Pembelian.
export type Frame = { ctx: RenderedContext; stock: StockContext; branch: Branch; all: boolean };
export type Recalls = Record<string, RecallTrace>;

const notFound = (e: unknown) => e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN");

// PR-18 recall trace (T-065 item 7; audit E2-03): who received a recalled batch. The pharmacist and, read-only, the facility head
// (pharmacy_recall_trace; the manager is "–" for dispensing), and only on request (`?lacak=<batch>`): the reader audits every read as a clinical read,
// so a page load never traces on its own (review F-1). A refused trace hides that batch's list, never the page (review F-2).
const TRACERS = new Set(["pharmacist", "facility_head"]);
async function recalls(db: Db, role: string, batchIds: string[], want?: string): Promise<Recalls> {
  const out: Recalls = {};
  if (!TRACERS.has(role) || !want || !batchIds.includes(want)) return out;
  await db.query("savepoint recall_trace");
  try {
    out[want] = await recallTrace(db, want);
    await db.query("release savepoint recall_trace");
  } catch (e) {
    await db.query("rollback to savepoint recall_trace");
    if (!(e instanceof CommandError)) throw e;
  }
  return out;
}

// Which of these waiting approvals this person asked for: those open in Permintaan Saya (frame.tsx ApprovalLink).
export async function ownAsked(db: Db, ids: (string | null)[]): Promise<string[]> {
  const want = ids.filter((x) => x !== null);
  return want.length ? (await ownRequests(db, { ids: want })).rows.map((r) => r.id) : [];
}

export const allBranches = (stock: StockContext, picked: string, cabang?: string) => !stock.active_branch_id && stock.branches.length > 1 && picked !== cabang;
// lazy: one reader call per branch (a clinic has 1 to 5); a reader over all branches when a clinic has many more.
export async function perBranch<T extends object>(f: Pick<Frame, "all" | "stock" | "branch">, fn: (b: Branch) => Promise<T[]>): Promise<(T & { branch: Branch })[]> {
  const out: (T & { branch: Branch })[] = [];
  for (const b of f.all ? f.stock.branches : [f.branch]) out.push(...(await fn(b)).map((x) => ({ ...x, branch: { id: b.id, name: b.name } }))); // one connection: one query at a time
  return out;
}
// One line per item and branch that holds it or has a minimum for it; an item no branch knows keeps one line, so it can still be opened.
function itemLines(rows: (ItemRow & { branch: Branch })[]) {
  const known = (i: ItemRow) => i.quantity > 0 || i.min_qty !== null;
  const somewhere = new Set(rows.filter(known).map((i) => i.id));
  const seen = new Set<string>();
  return rows.filter((i) => known(i) || (!somewhere.has(i.id) && !seen.has(i.id) && seen.add(i.id)))
    .map((i) => ({ ...i, nowhere: !known(i) })).sort((a, b) => a.name.localeCompare(b.name, "id"));
}

// The frame of every Stok page: the reader's context and the branch looked at (a branch role: its active branch;
// a tenant-wide role: ?cabang= or the first branch).
async function frame<T>(cabang: string | undefined, fn: (db: Db, f: Frame) => Promise<T>): Promise<Base | ({ kind: "ok" } & Frame & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if ((c.actingRole === "manager" || c.actingRole === "pharmacist") && !c.activeBranchId) return { kind: "no-branch" };
  return withTenantContext(await appPool(), c, async (db) => {
    const stock = await stockContext(db);
    const pick = stock.branches.find((b) => b.id === cabang) ?? stock.branches.find((b) => b.id === stock.active_branch_id) ?? stock.branches[0];
    if (!pick) return { kind: "no-branch" as const };
    const f: Frame = { ctx: renderedContext(c), stock, branch: pick, all: allBranches(stock, pick.id, cabang) };
    return { kind: "ok" as const, ...f, ...(await fn(db, f)) };
  });
}

export const homeRole = async () => {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  return { kind: "ok" as const, role: rc.kind === "ok" ? rc.active.context.actingRole : null };
};

export const loadItems = (cabang?: string) => frame(cabang, async (db, f) => {
  const rows = await perBranch(f, async (b) => (await listItems(db, b.id)) as ItemRow[]);
  return { items: f.all ? itemLines(rows) : rows.map((i) => ({ ...i, nowhere: false })), codes: (await itemCodes(db)).barcode, photos: await itemPhotos(db, [...new Set(rows.map((i) => i.id))]) };
});

export async function loadItem(id: string, cabang?: string, lacak?: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  try {
    return await frame(cabang, async (db, f) => {
      const item = (await getItem(db, id, f.branch.id)) as ItemDetail;
      const card = (await cardPeriod(db, id, f.branch.id, null, null, 20)).rows; // with the depot and the other side of each line, as Kartu Stok
      // PR-16 item class (audit E2-08): stock_item_get does not return it; the column is readable under the stock_items
      // policy (0077 grant, RLS stock_item_readable), so it is read directly instead of changing the reader.
      const cols = (await db.query<{ material_class: string; registration_until: string | null; registration_checked_on: string | null; registration_days: number | null; barcode: string | null; keep_open_months: number | null }>(
        `select material_class, registration_until::text, registration_checked_on::text, registration_until - (now() at time zone (select b.timezone from branches b where b.id = $2))::date as registration_days, barcode, keep_open_months from stock_items where id = $1`, [id, f.branch.id])).rows[0];
      const cls = cols?.material_class ?? "standard";
      const number = { registration_until: cols?.registration_until ?? null, registration_checked_on: cols?.registration_checked_on ?? null, registration_days: cols?.registration_days ?? null, barcode: cols?.barcode ?? null, keep_open_months: cols?.keep_open_months ?? null }; // 0388
      // DEC-145 (4): Terima Stok › Penerimaan names its supplier (active suppliers; suppliers_read admits the receivers).
      const suppliers = f.stock.can_receive
        ? (await db.query<{ id: string; name: string }>(`select id, name from suppliers where active order by name, id`)).rows
        : [];
      // PR-18 special list (HYG-AUDIT-22): whether the item's catalog item is a narcotic/psychotropic on the list
      // (pharmacy_special_items_read: the pharmacy config readers; other roles read no row and see nothing).
      const special = (await db.query<{ reason: string; added_at: string }>(
        `select reason, added_at::text from pharmacy_special_items where catalog_item_id = $1 and retired_at is null`, [item.catalog_item_id])).rows[0] ?? null;
      // HYG-AUDIT-45/46: the branch's depot names, for Buka Vial (which depot) and each open vial's Buang Sisa Vial (pharmacist only).
      const depots = f.stock.can_open_vial ? ((await listDepots(db, f.branch.id)) as DepotRow[]).map((x) => ({ id: x.id, name: x.name, active: x.active })) : [];
      // Buang Sisa Vial waiting for approval (stock_disposals_read: the stock readers of the branch), and the pharmacist's witnesses.
      const waiting = (await db.query<{ vial_id: string; approval_id: string | null }>(
        `select vial_id, approval_id from stock_disposals where branch_id = $1 and vial_id is not null and state = 'pending_approval'`, [f.branch.id])).rows;
      const pendingVials = new Map(waiting.map((r) => [r.vial_id, r.approval_id]));
      const asked = waiting.filter((r) => item.batches.some((b) => b.vials.some((v) => v.id === r.vial_id))).map((r) => r.approval_id).filter((x) => x !== null);
      const own = await ownAsked(db, asked);
      // Whose decision it can be, as Persetujuan decides (approvals/inbox.ts; 0196 for the manager).
      const decides = f.stock.role === "owner" ? asked : f.stock.role !== "manager" || asked.length === 0 ? []
        : (await db.query<{ id: string }>(`select id from unnest($1::uuid[]) id where approval_manager_decides_disposal(id)`, [asked])).rows.map((r) => r.id);
      const witnesses = f.stock.role === "pharmacist" ? (await disposalView(db, null)).witnesses : [];
      const refill = await refillDays(db, id);
      const releases = await releasePapers(db, id, f.branch.id);
      const profile = await itemProfile(db, item); // P17
      const ordered = (await onOrder(db, f.branch.id)).filter((o) => o.item_id === id);
      const injected = (await cosmeticInjected(db)).includes(id); // C11 (0344)
      const reach: Record<string, RecallReach> = f.stock.can_hold ? await recallReach(db, id) : {}; // 0558: a recall touches every branch
      const photo = (await itemPhotos(db, [id]))[id] ?? null;
      return { photo, reach, number, injected, ordered, profile, refill, releases, item, card, cls, suppliers, special, depots, pendingVials, own, decides, witnesses, recalls: await recalls(db, f.stock.role, item.batches.filter((b) => b.state === "recalled").map((b) => b.id), lacak) };
    });
  } catch (e) {
    if (notFound(e)) return { kind: "not-found" as const };
    throw e;
  }
}

export const loadNewItem = () => frame(undefined, async (db, f) => ({ options: f.stock.can_edit_items ? ((await itemOptions(db)) as ItemOption[]) : [], listed: (await listItems(db, f.branch.id)).length > 0 }));

export const PRINT_LIMIT = 1000; // lines of one printed card
export const CARD_LIMIT = 200; // one more is read, so the page knows whether it shows everything
// Kartu Stok's period (N08): both dates or either one; anything unusable is "no filter", never an error page.
const calendar = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s && s >= "2000-01-01" && s < "3000-01-01" ? s : null);
export function cardDates(dari?: string, sampai?: string) {
  const [from, to] = [calendar(dari), calendar(sampai)];
  return from && to && from > to ? { from: null, to: null } : { from, to };
}
export async function loadCard(itemId: string | undefined, cabang?: string, dari?: string, sampai?: string) {
  return frame(cabang, async (db, f) => {
    const byItem = new Map<string, ItemRow>();
    for (const { branch: _, ...i } of await perBranch(f, async (b) => (await listItems(db, b.id)) as ItemRow[])) {
      const had = byItem.get(i.id);
      byItem.set(i.id, had ? { ...had, quantity: had.quantity + i.quantity, fit_quantity: had.fit_quantity + i.fit_quantity } : i);
    }
    const items = [...byItem.values()];
    // Without a choice, the first item holding stock (audit V5: the first item of the master list often has no movement).
    const pick = items.find((i) => i.id === itemId) ?? items.find((i) => i.quantity > 0) ?? items[0] ?? null;
    const period = cardDates(dari, sampai);
    const cards = pick ? await perBranch(f, async (b) => [await cardPeriod(db, pick.id, b.id, period.from, period.to, CARD_LIMIT + 1)]) : [];
    const card = {
      opening: cards.some((c) => c.opening !== null) ? cards.reduce((n, c) => n + Number(c.opening ?? 0), 0) : null,
      closing: cards.reduce((n, c) => n + Number(c.closing), 0),
      rows: cards.flatMap((c) => c.rows.map((m) => ({ ...m, branch_name: c.branch.name }))),
    };
    if (f.all) card.rows = card.rows.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, CARD_LIMIT + 1);
    // 0388: the pharmacist may take goods out of the item on screen
    return { items, codes: (await itemCodes(db)).barcode, out: pick ? await outOptions(db, pick.id) : null, pick, period, ...card };
  });
}

/** The watched batches and open vials of the branch, or of every branch by their date; `days`: the warning limit of each branch. */
export async function watchOf(db: Db, f: Pick<Frame, "all" | "stock" | "branch">) {
  const per = await perBranch(f, async (b) => [(await batchWatch(db, b.id)) as Watch]);
  return {
    days: [...new Set(per.map((w) => w.near_expiry_days))].sort((a, b) => a - b),
    batches: per.flatMap((w) => w.batches.map((b) => ({ ...b, branch: w.branch }))).sort((a, b) => a.expiry.localeCompare(b.expiry)),
    vials: per.flatMap((w) => w.vials.map((v) => ({ ...v, branch: w.branch }))).sort((a, b) => a.use_by.localeCompare(b.use_by)),
  };
}
export const loadWatch = (cabang?: string, lacak?: string) => frame(cabang, async (db, f) => {
  const watch = await watchOf(db, f);
  const photos = await itemPhotos(db, [...new Set([...watch.batches, ...watch.vials].map((x) => x.item_id))]);
  return { watch, photos, recalls: await recalls(db, f.stock.role, watch.batches.filter((b) => b.state === "recalled").map((b) => b.id), lacak) };
});

export const loadCounts = (cabang?: string) =>
  frame(cabang, async (db, f) => {
    const counts = await perBranch(f, async (b) => (await listCounts(db, b.id)) as CountRow[]);
    if (f.all) counts.sort((a, b) => b.started_at.localeCompare(a.started_at));
    return {
      counts, own: await ownAsked(db, counts.filter((c) => c.state === "pending_approval").map((c) => c.approval_id)),
      items: f.stock.can_count ? ((await listItems(db, f.branch.id)) as ItemRow[]) : [], codes: (await itemCodes(db)).barcode,
      // STOCK-11, STOCK-12 (0217): what is due to be counted, and costly items nobody marked (the pharmacist sets the mark).
      due: f.stock.can_count ? (await countDue(db, f.branch.id)).items : [],
      costly: f.stock.role === "pharmacist" ? await unmarkedCostly(db) : null,
      // E2-09: the depots a count can be limited to (only the counters need them).
      depots: f.stock.can_count ? ((await listDepots(db, f.branch.id)) as DepotRow[]).filter((d) => d.active).map((d) => ({ id: d.id, name: d.name })) : [],
    };
  });

const orNotFound = async <T>(p: Promise<T>) => {
  try {
    return await p;
  } catch (e) {
    if (notFound(e)) return { kind: "not-found" as const };
    throw e;
  }
};
export async function loadCount(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return orNotFound(frame(undefined, async (db, f) => {
    const count = (await getCount(db, id)) as CountDetail;
    const mine = f.stock.can_count && f.stock.active_branch_id === count.branch_id && count.can_count;
    return {
      count, own: await ownAsked(db, count.state === "pending_approval" ? [count.approval_id] : []),
      // stock_count_start leaves a recalled batch out: the counter finds it on the shelf and no line for it, so the page names it.
      recalled: mine ? (await batchWatch(db, count.branch_id)).batches.filter((b) => b.state === "recalled" && count.lines.some((l) => l.item_id === b.item_id)).map((b) => `${b.name} batch ${b.batch_no}`) : [],
      codes: mine ? (await itemCodes(db)).barcode : {},
      // For Barang Temuan: the items and depots of the branch, while the count is open to this counter.
      items: mine ? ((await listItems(db, count.branch_id)) as ItemRow[]).filter((i) => i.active).map((i) => ({ id: i.id, name: i.name })) : [],
      depots: mine ? ((await listDepots(db, count.branch_id)) as DepotRow[]).filter((d) => d.active).map((d) => ({ id: d.id, name: d.name })) : [],
    };
  }));
}

// The printable reports (STOCK-12, STOCK-18; 0217). The database refuses the report of a count still hidden from its counter.
const me = async (db: Db) => (await db.query<{ display_name: string }>(`select display_name from staff where id = app_staff_id()`)).rows[0]?.display_name ?? "staf";
export async function loadCountReport(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return orNotFound(frame(undefined, async (db) => ({ report: await countReport(db, id), by: await me(db) }))).catch((e: unknown) => {
    if (e instanceof CommandError && e.code === "ERR_VERSION_CONFLICT") return { kind: "waiting" as const };
    throw e;
  });
}
export async function loadDisposalReport(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return orNotFound(frame(undefined, async (db) => ({ report: await disposalReport(db, id), by: await me(db) })));
}

// Kartu Stok on paper (P17, STOCK-22): the card of the period with the number on the paper behind each line; written to the audit log like the CSV.
export async function loadCardPrint(id: string, cabang: string, dari: string, sampai: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return orNotFound(frame(cabang || undefined, async (db, f) => {
    if (!CARD_EXPORTERS.has(f.stock.role)) return { refused: true as const };
    const item = (await getItem(db, id, f.branch.id)) as ItemDetail;
    const { from, to } = cardDates(dari, sampai);
    const card = await cardPeriod(db, id, f.branch.id, from, to, PRINT_LIMIT + 1);
    const more = card.rows.length > PRINT_LIMIT;
    const documents = more ? {} : await cardDocuments(db, id, f.branch.id, from, to);
    if (!more) await record(db, { action: "export", objectKind: "report", objectId: id, reasonCode: "stock_card_exported" });
    const clinic = (await db.query<{ legal_name: string }>(`select legal_name from tenants where id = app_tenant_id()`)).rows[0]?.legal_name ?? "";
    return { refused: false as const, item, profile: await itemProfile(db, item), card, more, documents, from, to, clinic, by: await me(db) };
  }));
}

// Total stok awal per cabang (STOCK-30): the owner and the accountant confirm it.
export const loadOpening = () => frame(undefined, async (db, f) => ({ totals: f.stock.role === "owner" || f.stock.role === "finance" ? await openingTotals(db) : [],
  costly: f.stock.role === "owner" ? await unmarkedCostly(db) : null })); // STOCK-12: the owner sees which costly items nobody marked

// Penarikan Batch (N08): the facility head and the pharmacist find a batch and trace it; nothing on this page changes a batch.
export const RECALL_ROLES = ["facility_head", "pharmacist"];
/** P14: one recalled batch for the paper that goes back with it. `batchNo` finds it, the id decides. */
export async function loadRecallReturn(id: string, batchNo: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !RECALL_ROLES.includes(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" as const };
  return withTenantContext(await appPool(), c, async (db) => {
    const list = await recallList(db, batchNo.trim().slice(0, 80));
    const row = list.rows.find((r) => r.id === id && r.here && r.state === "recalled");
    if (!row) return { kind: "not-found" as const };
    const clinic = (await db.query<{ legal_name: string }>(`select legal_name from tenants where id = app_tenant_id()`)).rows[0]?.legal_name ?? "";
    return { kind: "ok" as const, row, branch_name: list.branch_name, clinic, by: await me(db) };
  });
}
export async function loadRecalls(query = "", lacak?: string) {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !RECALL_ROLES.includes(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" as const };
  const text = query.trim().slice(0, 80);
  return withTenantContext(await appPool(), c, async (db) => {
    const list = await recallList(db, text);
    // the item page is where the pharmacist holds or recalls a batch
    const items = c.actingRole === "pharmacist" && list.rows.length > 0
      ? (await db.query<{ id: string; item_id: string }>(`select id, item_id from stock_batches where id = any($1::uuid[])`, [list.rows.map((r) => r.id)])).rows : [];
    return { kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, query: text, itemOf: Object.fromEntries(items.map((x) => [x.id, x.item_id])) as Record<string, string>, ...list, recalls: await recalls(db, c.actingRole, list.rows.filter((r) => r.here).map((r) => r.id), lacak) };
  });
}
