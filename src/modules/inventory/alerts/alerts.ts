// Stock alerts and stock over the branches (PR-89, RES3B-04; PLAN rank 26; migration 0199). The thresholds are the existing settings: the
// minimum of an item at a branch (SET-26, stock_levels.min_qty), the expiry warning days (SET-27) and the use-by of an opened vial.
import type pg from "pg";
import { CommandError, type ErrorCode } from "../../../lib/command";
import { oneClinics, type Queryable, TenantJobError } from "../../../lib/each-tenant";

const CODE = /^(ERR_[A-Z_]+):/;
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND"]);
async function read<T>(db: pg.ClientBase, sql: string, args: unknown[]): Promise<T> {
  try {
    return (await db.query(sql, args)).rows[0].r as T;
  } catch (e) {
    const m = CODE.exec((e as { message?: string }).message ?? "");
    throw m && KNOWN.has(m[1]) ? new CommandError(m[1] as ErrorCode) : e;
  }
}

export type StockAlertKind = "low" | "near_expiry" | "vial_lapsed";
export type StockAlert = {
  kind: StockAlertKind; branch_id: string; item_id: string; name: string; unit: string; quantity: number; min_qty: number | null;
  batch_id: string | null; batch_no: string | null; expiry: string | null; days_left: number | null;
  vial_id: string | null; use_by: string | null; depot: string | null;
  alerted_at: string | null; // null: it came up after the last scan
};
export type StockAlertList = { role: string; branch_id: string | null; branches: { id: string; name: string; near_expiry_days: number }[]; alerts: StockAlert[] };
/** What holds now. branchId null: every branch for a clinic-wide role, the active branch for the manager and the pharmacist. */
export const stockAlerts = (db: pg.ClientBase, branchId: string | null) => read<StockAlertList>(db, `select stock_alert_list($1) as r`, [branchId]);

/** What a purchase order that is not finished still has to bring. A draft is named too, although nobody has ordered it yet. */
export type OnOrder = { item_id: string; branch_id: string; po_id: string; number: string; state: "draft" | "sent" | "partially_received"; open: number };
export const onOrder = async (db: pg.ClientBase, branchId: string | null) =>
  (await db.query<OnOrder>(`select l.item_id, l.branch_id, p.id as po_id, p.number, p.state, (l.ordered_qty - l.received_qty)::float8 as open
      from purchase_order_lines l join purchase_orders p on p.tenant_id = l.tenant_id and p.id = l.po_id
     where l.active and l.received_qty < l.ordered_qty and p.state in ('draft', 'sent', 'partially_received') and ($1::uuid is null or l.branch_id = $1)
     order by p.created_at, l.id`, [branchId])).rows;

/** What another branch has sent and nobody has received yet. */
export type OnItsWay = { item_id: string; transfer_id: string; from: string; quantity: number };
export const onItsWay = async (db: pg.ClientBase, branchId: string) =>
  (await db.query<OnItsWay>(`select l.item_id, t.id as transfer_id, b.name as "from", sum(l.quantity)::float8 as quantity
      from depot_transfers t join depot_transfer_lines l on l.tenant_id = t.tenant_id and l.transfer_id = t.id join branches b on b.tenant_id = t.tenant_id and b.id = t.from_branch_id
     where t.state = 'sent' and t.to_branch_id = $1 group by l.item_id, t.id, b.name, t.created_at order by t.created_at`, [branchId])).rows;

export type StockFigures = {
  value: number; unpriced_items: number; low: number; near_batches: number; near_value: number; near_unpriced: number;
  expired_batches: number; expired_value: number; expired_unpriced: number; vials: number;
};
export type StockOverview = { role: string; as_of: string; total: StockFigures; branches: (StockFigures & { id: string; name: string; near_expiry_days: number })[] };
export const stockOverview = (db: pg.ClientBase) => read<StockOverview>(db, `select stock_branch_overview() as r`, []);

/** The daily scan (unbound worker connection): three scans, each one statement and so one transaction, per clinic. A clinic that fails is logged by id and code and
 *  the others go on; the runner then sees `tenant_failed`. Returns the number of alerts raised, with the transfer differences told to the owner (0247) and the registration numbers about to end (0388). */
export async function runStockAlertScan(db: Queryable, at?: string): Promise<number> {
  const { rows } = await db.query<{ id: string }>(`select t.id from stock_alert_tenants() as t(id)`);
  let raised = 0;
  const failed: { tenantId: string; code: string }[] = [];
  for (const { id } of rows) {
    for (const scan of ["stock_alert_scan_tenant", "stock_registration_scan_tenant", "transfer_difference_scan_tenant"]) try { // each on its own: one that fails every day never silences the others
      raised += (await db.query<{ n: number }>(`select ${scan}($1, $2) as n`, [id, at ?? null])).rows[0].n;
    } catch (e) {
      const code = (e as { code?: unknown } | null)?.code;
      if (!oneClinics(code)) throw e;
      if (!failed.some((x) => x.tenantId === id)) failed.push({ tenantId: id, code });
      console.error("worker: scan failed for one clinic", { job: "inventory.stock_alerts", scan, tenant: id, code });
    }
  }
  if (failed.length) throw new TenantJobError("inventory.stock_alerts", failed);
  return raised;
}
