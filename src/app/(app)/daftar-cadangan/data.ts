// Daftar Cadangan data (DR-3, 0448): the branch where the person works now, today or tomorrow in that branch's own day.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { type DayList, dayList } from "../../../modules/visits/day-list";
import { localDate } from "../jadwal/labels";
import { READERS } from "./labels";

export type CadanganData = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" }
  | { kind: "ok"; clinic: string; printedBy: string; tomorrow: boolean; list: DayList };

export async function loadCadangan(q: { hari?: string }): Promise<CadanganData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const c = rc.active.context;
  if (!READERS.includes(c.actingRole)) return { kind: "forbidden", role: c.actingRole };
  const branch = rc.active.branches.find((b) => b.id === c.activeBranchId);
  if (!branch) return { kind: "no-branch" };
  const tomorrow = q.hari === "besok";
  // No zone of the clinic changes its clock in summer, so a day is always 24 hours.
  const day = localDate(new Date(Date.now() + (tomorrow ? 86_400_000 : 0)), branch.timezone);
  const list = await withTenantContext(await appPool(), c, (db) => dayList(db, branch.id, day));
  return { kind: "ok", clinic: rc.active.clinic.name, printedBy: rc.active.staffName, tomorrow, list };
}
