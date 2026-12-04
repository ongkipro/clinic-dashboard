// Stok data (UX-11, PR-17; T-060). The database decides what each role reads (DEC-070): owner, admin pusat,
// finance, purchasing and auditor name a branch (tenant-wide); manager and pharmacist read their active branch.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import {
  batchWatch, disposalView, getCount, getItem, itemOptions, listCounts, listItems, stockCard, stockContext, type CardRow, type CountDetail, type CountRow,
  type ItemDetail, type ItemOption, type ItemRow, type StockContext, type Watch,
} from "../../../modules/inventory/stock";
import { type DepotRow, listDepots } from "../../../modules/inventory/depots/depots";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { recallTrace, type RecallTrace } from "../../../modules/pharmacy/pharmacy";
import { READERS } from "./labels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Base = { kind: "redirect"; to: string } | { kind: "forbidden" } | { kind: "no-branch" };
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
export type Frame = { ctx: RenderedContext; stock: StockContext; branch: { id: string; name: string } };
export type Recalls = Record<string, RecallTrace>;

const notFound = (e: unknown) => e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN");

// PR-18 recall trace (T-065 item 7; audit E2-03): who received a recalled batch. Pharmacist only (07 Prescribe / dispense;
// the manager is "–" for dispensing), and only on request (`?lacak=<batch>`): the reader audits every read as a clinical read,
// so a page load never traces on its own (review F-1). A refused trace hides that batch's list, never the page (review F-2).
async function recalls(db: Db, role: string, batchIds: string[], want?: string): Promise<Recalls> {
  const out: Recalls = {};
  if (role !== "pharmacist" || !want || !batchIds.includes(want)) return out;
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

// The frame of every Stok page: the reader's context and the branch looked at (a branch role: its active branch;
// a tenant-wide role: ?cabang= or the first branch).
async function frame<T>(cabang: string | undefined, fn: (db: Db, f: Frame) => Promise<T>): Promise<Base | ({ kind: "ok" } & Frame & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden" };
  if ((c.actingRole === "manager" || c.actingRole === "pharmacist") && !c.activeBranchId) return { kind: "no-branch" };
  return withTenantContext(await appPool(), c, async (db) => {
    const stock = await stockContext(db);
    const pick = stock.branches.find((b) => b.id === cabang) ?? stock.branches.find((b) => b.id === stock.active_branch_id) ?? stock.branches[0];
    if (!pick) return { kind: "no-branch" as const };
    const f: Frame = { ctx: renderedContext(c), stock, branch: pick };
    return { kind: "ok" as const, ...f, ...(await fn(db, f)) };
  });
}

export const homeRole = async () => {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  return { kind: "ok" as const, role: rc.kind === "ok" ? rc.active.context.actingRole : null };
};

export const loadItems = (cabang?: string) => frame(cabang, async (db, f) => ({ items: (await listItems(db, f.branch.id)) as ItemRow[] }));

export async function loadItem(id: string, cabang?: string, lacak?: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  try {
    return await frame(cabang, async (db, f) => {
      const item = (await getItem(db, id, f.branch.id)) as ItemDetail;
      const card = (await stockCard(db, id, f.branch.id, 20)) as CardRow[];
      // PR-16 item class (audit E2-08): stock_item_get does not return it; the column is readable under the stock_items
      // policy (0077 grant, RLS stock_item_readable), so it is read directly instead of changing the reader.
      const cls = (await db.query<{ material_class: string }>(`select material_class from stock_items where id = $1`, [id])).rows[0]?.material_class ?? "standard";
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
      const pendingVials = (await db.query<{ vial_id: string }>(
        `select vial_id from stock_disposals where branch_id = $1 and vial_id is not null and state = 'pending_approval'`, [f.branch.id])).rows.map((r) => r.vial_id);
      const witnesses = f.stock.role === "pharmacist" ? (await disposalView(db, null)).witnesses : [];
      return { item, card, cls, suppliers, special, depots, pendingVials, witnesses, recalls: await recalls(db, f.stock.role, item.batches.filter((b) => b.state === "recalled").map((b) => b.id), lacak) };
    });
  } catch (e) {
    if (notFound(e)) return { kind: "not-found" as const };
    throw e;
  }
}

export const loadNewItem = () => frame(undefined, async (db, f) => ({ options: f.stock.can_edit_items ? ((await itemOptions(db)) as ItemOption[]) : [] }));

export async function loadCard(itemId: string | undefined, cabang?: string) {
  return frame(cabang, async (db, f) => {
    const items = (await listItems(db, f.branch.id)) as ItemRow[];
    // Without a choice, the first item holding stock (audit V5: the first item of the master list often has no movement).
    const pick = items.find((i) => i.id === itemId) ?? items.find((i) => i.quantity > 0) ?? items[0] ?? null;
    return { items, pick, rows: pick ? ((await stockCard(db, pick.id, f.branch.id, 200)) as CardRow[]) : [] };
  });
}

export const loadWatch = (cabang?: string, lacak?: string) => frame(cabang, async (db, f) => {
  const watch = (await batchWatch(db, f.branch.id)) as Watch;
  return { watch, recalls: await recalls(db, f.stock.role, watch.batches.filter((b) => b.state === "recalled").map((b) => b.id), lacak) };
});

export const loadCounts = (cabang?: string) =>
  frame(cabang, async (db, f) => ({
    counts: (await listCounts(db, f.branch.id)) as CountRow[], items: (await listItems(db, f.branch.id)) as ItemRow[],
    // E2-09: the depots a count can be limited to (only the counters need them).
    depots: f.stock.can_count ? ((await listDepots(db, f.branch.id)) as DepotRow[]).filter((d) => d.active).map((d) => ({ id: d.id, name: d.name })) : [],
  }));

export async function loadCount(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  try {
    return await frame(undefined, async (db) => {
      const count = (await getCount(db, id)) as CountDetail;
      // E2-09: the depot of each line (stock_count_get returns none). Both columns are granted to the app role under the
      // stock_readable policies (0078:150, depots_read), so the line ids map to depot names without changing the reader.
      const depots = Object.fromEntries((await db.query<{ id: string; name: string }>(
        `select l.id, d.name from stock_count_lines l join depots d on d.tenant_id = l.tenant_id and d.id = l.depot_id where l.count_id = $1`, [id])).rows
        .map((r) => [r.id, r.name]));
      return { count, depots: depots as Record<string, string> };
    });
  } catch (e) {
    if (notFound(e)) return { kind: "not-found" as const };
    throw e;
  }
}
