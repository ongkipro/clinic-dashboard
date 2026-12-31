// Tutup Kasir data (UX-15; T-085). The database decides what each role reads: an FO/cashier its own shifts at the active branch, a
// manager its branch, owner/finance/auditor any branch (the auditor masked); the count reasons only through cash_shift_get.
import "server-only";
import { branchZones } from "../../active-zone";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { type FloatOption, floats, floatWaiting, shiftCash, undivided } from "../../../../modules/accounting/cash/cash";
import { getShift, listShifts, myShift, unbilledVisits, type ShiftDetail, type ShiftList, type ShiftState } from "../../../../modules/cashier/shifts/shifts";
import { dayRecap, shiftHandover } from "../../../../modules/cashier/shifts/recap";
import { dayMachines, shiftMachines } from "../../../../modules/cashier/machines/machines";
import type { ActingContext } from "../../../../modules/org/identity";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { helpingAt } from "../drawer";
import { floatName, nameParts } from "./labels";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const READERS = new Set(["owner", "manager", "fo_cashier", "finance", "auditor"]);
export type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "not-found" };

async function frame<T>(fn: (db: Db, role: string, c: ActingContext) => Promise<T>): Promise<NotOk | ({ kind: "ok"; ctx: RenderedContext; role: string } & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if ((c.actingRole === "manager" || c.actingRole === "fo_cashier") && !c.activeBranchId) return { kind: "no-branch" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, ...(await fn(db, c.actingRole, c)) }));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden" };
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_INVALID_INPUT")) return { kind: "not-found" };
    throw e;
  }
}
/** The floats that wait, named for Buka Kasir. */
export type Drawers = { branch_id: string; id: string; own: boolean; left: number; who: string; label: string }[];
const STATES = ["open", "pending_approval", "recount", "closed"] as const;
export const loadShifts = (o: { branch?: string; state?: string }) =>
  frame(async (db, role, c) => {
    const branch = role === "manager" || role === "fo_cashier" ? null : o.branch && UUID.test(o.branch) ? o.branch : null;
    const state = (STATES as readonly string[]).includes(o.state ?? "") ? (o.state as ShiftState) : null;
    const l: ShiftList = await listShifts(db, { branchId: branch, state });
    const zone = await branchZones(db);
    const zones = Object.fromEntries(l.branches.map((b) => [b.id, zone(b.id)]));
    const tz = zone(l.branch_id ?? (l.branches.length === 1 ? l.branches[0].id : null));
    const rawUndivided = await undivided(db, branch);
    const uIds = rawUndivided.map((u) => u.id);
    const uBranches = uIds.length > 0
      ? new Map((await db.query<{ id: string; branch_id: string }>(`select id, branch_id from cash_shifts where id = any($1::uuid[])`, [uIds])).rows.map((r) => [r.id, r.branch_id]))
      : new Map<string, string>();
    const undividedRows = rawUndivided.map((u) => ({ ...u, tz: zone(uBranches.get(u.id) ?? null) }));
    const mine = role === "auditor" ? null : await myShift(db, branch);
    const left: FloatOption[] = role === "auditor" ? [] : await floats(db, null); // of every branch: the filter is for the list, Buka Kasir names its own branch
    const drawers: Drawers = left.map((x) => ({ branch_id: x.branch_id, id: x.handover_id ?? `last:${x.undivided}`, own: x.own, left: x.left, who: nameParts(x.from_cashier)[0], label: floatName(x, zone(x.branch_id)) }));
    return { l, tz, zones, mine, drawers, helping: role === "auditor" ? null : await helpingAt(db, c, c.activeBranchId ?? branch), waiting: role === "auditor" ? [] : await floatWaiting(db, null), undivided: undividedRows, branch, state,
      handover: role === "manager" || role === "fo_cashier" || branch ? await shiftHandover(db, branch) : null };
  });
export async function loadShift(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(async (db, role) => {
    const d = (await getShift(db, id)) as ShiftDetail;
    return { d, tz: (await branchZones(db))(d.shift.branch.id), unbilled: await unbilledVisits(db, id), cash: await shiftCash(db, id), machines: await shiftMachines(db, id), handover: await shiftHandover(db, role === "manager" || role === "fo_cashier" ? null : d.shift.branch.id) };
  });
}
// Rekap Harian (MF-3): one branch, or every branch one after the other for who reads them all.
export const loadRecap = (o: { branch?: string; day?: string }) =>
  frame(async (db, role) => {
    const bound = role === "manager" || role === "fo_cashier";
    const day = o.day && /^\d{4}-\d{2}-\d{2}$/.test(o.day) && !Number.isNaN(Date.parse(o.day)) ? o.day : null;
    const branches = (await db.query<{ id: string; name: string }>(`select id, name from branches order by name, id`)).rows;
    const branch = !bound && o.branch && branches.some((b) => b.id === o.branch) ? o.branch : null;
    const recaps = [];
    for (const id of bound ? [null] : branch ? [branch] : branches.map((b) => b.id)) {
      const r = await dayRecap(db, id, day);
      recaps.push({ ...r, machines: await dayMachines(db, r.branch.id, r.day) });
    }
    return { recaps, branch, branches: bound ? null : branches };
  });
