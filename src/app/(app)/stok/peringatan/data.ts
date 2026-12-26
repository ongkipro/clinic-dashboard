// Peringatan Stok and Nilai Stok data (PR-89, RES3B-04; migration 0199). The database decides what each role reads: a branch role the active
// branch, a clinic-wide role every branch.
import "server-only";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { onOrder, type OnOrder, stockAlerts, type StockAlertList, stockOverview, type StockOverview } from "../../../../modules/inventory/alerts/alerts";
import { type Tester, testers } from "../../../../modules/inventory/samples";
import { type RegistrationDate, registrationDates } from "../../../../modules/inventory/registration";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { READERS } from "../labels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// DEC-073 (6): who reads stock value (stock_cost_list): every stock reader except the pharmacist.
export const VALUE_READERS = new Set([...READERS].filter((r) => r !== "pharmacist"));
type Base = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "not-found" };

async function read<T>(roles: ReadonlySet<string>, fn: (db: Db) => Promise<T>): Promise<Base | { kind: "ok"; data: T }> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !roles.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if ((c.actingRole === "manager" || c.actingRole === "pharmacist") && !c.activeBranchId) return { kind: "no-branch" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const, data: await fn(db) }));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden" }; // no id in the address to keep secret
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" };
    throw e;
  }
}

export type AlertsData = StockAlertList & { chosen: string | null; onOrder: OnOrder[]; registrations: RegistrationDate[]; /** testers to replace within a week */ testers: Tester[] };
/** `cabang` narrows a clinic-wide role to one branch; the chips always name every branch it may read. */
export const loadAlerts = (cabang: string | undefined) => read(READERS, async (db): Promise<AlertsData> => {
  const all = await stockAlerts(db, null);
  const chosen = cabang && UUID.test(cabang) && all.branches.some((b) => b.id === cabang) ? cabang : null;
  return { ...all, chosen, onOrder: await onOrder(db, chosen), registrations: await registrationDates(db, chosen), testers: (await testers(db, chosen)).filter((t) => t.days_left <= 7), alerts: chosen ? all.alerts.filter((a) => a.branch_id === chosen) : all.alerts };
});
export const loadOverview = () => read<StockOverview>(VALUE_READERS, stockOverview);
