// Pemakaian Bahan data (GF-4). The database decides who reads (stock readers; the pharmacist without values) and which branch.
import "server-only";
import { type Db, withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { purchasingContext } from "../../../../../modules/purchasing/payables/payables";
import { filters, periodLabel, type Query } from "../../_components/load";

type Branch = { id: string; name: string };
export type Frame = { role: string; branch: Branch; branches: Branch[] | undefined; from: string; to: string; label: string; /** the period and the branch in an address */ keep: Record<string, string> };
type NotOk = { kind: "choose"; branches: Branch[] } | { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "not-found" };
/** The readers of stock who have Laporan, and the manager, who keeps the recipes (nav row laporan-pemakaian). */
export const USAGE_READERS = ["owner", "finance", "purchasing", "auditor", "manager", "pharmacist"];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** One branch at a time: a recipe is judged where it is used. A clinic-wide role starts with its active branch; under "Semua Cabang" the page asks. */
export async function frame<T>(q: Query, fn: (db: Db, f: Frame) => Promise<T>): Promise<NotOk | ({ kind: "ok"; data: T } & Frame)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !USAGE_READERS.includes(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  const p = filters(q);
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const own = c.actingRole === "pharmacist" || c.actingRole === "manager";
      const branches = own ? [] : (await purchasingContext(db)).branches;
      if (!own && !p.branch && !c.activeBranchId && branches.length > 1) return { kind: "choose" as const, branches };
      const branch = own ? { id: c.activeBranchId!, name: "" } : branches.find((b) => b.id === p.branch) ?? (p.branch ? null : branches.find((b) => b.id === c.activeBranchId) ?? branches[0]);
      if (!branch || (own && p.branch && p.branch !== branch.id)) return { kind: "not-found" as const };
      const keep: Record<string, string> = { ...(p.preset === "bulan-ini" ? {} : { dari: p.from, sampai: p.to }), ...(own ? {} : { cabang: branch.id }) };
      const f: Frame = { role: c.actingRole, branch, branches: own ? undefined : branches, from: p.from, to: p.to, label: periodLabel(p), keep };
      return { kind: "ok" as const, ...f, data: await fn(db, f) };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}
export const address = (path: string, p: Record<string, string | null | undefined>) => {
  const s = new URLSearchParams(Object.entries(p).filter((e): e is [string, string] => !!e[1]));
  return s.size ? `${path}?${s}` : path;
};
export const query = (sp: Record<string, string | string[] | undefined>): Query => Object.fromEntries(["periode", "dari", "sampai", "cabang"].flatMap((k) => (typeof sp[k] === "string" ? [[k, sp[k]]] : [])));
