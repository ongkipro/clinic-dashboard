// Cabang data (UX-2, PR-2, T-036): one request in the active context. Owner and Admin Pusat see and
// change every branch; the manager sees the branches of their branch set and changes Jam, Libur and
// Ruang & Alat there (SET-2, 19:69). Other roles have no Cabang page (UX-2 visibility).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { commercialCatalog } from "../../../../modules/catalog/catalog";
import {
  type Branch, branchDevices, branchRooms, closures, type Closure, type Closing, closingOf, branchHistory, type Device, getBranch, type Interval, listBranches, offeredServices, type Room, weeklyHours,
} from "../../../../modules/org/branches/branches";
import { copyPreview, type CopySource } from "../../../../modules/org/branches/copy";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { listStaff, type StaffRow } from "../../../../modules/org/staff/staff";

export const FULL = ["owner", "admin_pusat"];
export const READERS = ["owner", "admin_pusat", "manager"];

type Base = { role: string; full: boolean; ctx: RenderedContext };
export type Forbidden = { kind: "forbidden"; role?: string }; // role: the acting role, when there is one
export type ListData = { kind: "redirect"; to: string } | Forbidden | ({ kind: "ok"; branches: Branch[] } & Base);
export type DetailData =
  | { kind: "redirect"; to: string }
  | Forbidden
  | { kind: "not-found" }
  | ({
      kind: "ok"; branch: Branch; hours: Interval[]; closures: Closure[]; rooms: Room[]; devices: Device[]; services: string[];
      catalog: { itemId: string; name: string; code: string }[]; staff: { id: string; name: string; unfit?: boolean }[]; today: string;
      history: Awaited<ReturnType<typeof branchHistory>> | null; // null: this role does not read the audit log
      closing: Closing | null; // Tutup Cabang: owner and Admin Pusat
      copy: CopySource[]; // Salin dari cabang (PF-7): the branches that have something this one lacks, while its hours, rooms or services are empty
    } & Base);

// Every save is audited with what became different (branch_changed, 0588). The Owner reads it, as the audit log; other roles get no Riwayat tab.
const HISTORY_READERS = ["owner"];

// Who may be Penanggung Jawab Klinik here: active staff with that role at this branch (branch_update_profile decides again). The stored person
// stays in the list when they no longer fit, marked, so opening and saving the form does not drop them silently.
function responsibleChoices(all: StaffRow[], branchId: string, stored: string | null) {
  const fits = (s: StaffRow) => s.active && s.roles.some((r) => r.role === "facility_head" && r.branchIds.includes(branchId));
  return all.filter((s) => fits(s) || s.staffId === stored).map((s) => ({ id: s.staffId, name: s.name, ...(fits(s) ? {} : { unfit: true }) }));
}

async function context() {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" as const };
  if (!READERS.includes(rc.active.context.actingRole)) return { kind: "forbidden" as const, role: rc.active.context.actingRole as string };
  const c = rc.active.context;
  return { kind: "ok" as const, c, allowed: rc.active.branches.map((b) => b.id), base: { role: c.actingRole, full: FULL.includes(c.actingRole), ctx: renderedContext(c) } };
}

export async function loadBranches(): Promise<ListData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  const all = await withTenantContext(await appPool(), x.c, listBranches);
  // The manager sees the branches of their own branch set (plan r1 P2-2).
  const branches = x.base.full ? all : all.filter((b) => x.allowed.includes(b.id));
  return { kind: "ok", branches, ...x.base };
}

// A branch outside the role's set is not found (plan r1 P2-2).
export async function loadBranch(id: string): Promise<DetailData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  if (!x.base.full && !x.allowed.includes(id)) return { kind: "not-found" };
  return withTenantContext(await appPool(), x.c, async (db) => {
    const branch = await getBranch(db, id);
    if (!branch) return { kind: "not-found" as const };
    const today = (await db.query(`select to_char(clock_timestamp() at time zone $1, 'YYYY-MM-DD') as d`, [branch.timezone])).rows[0].d as string;
    const [cl, rooms, devices] = [await closures(db, id, today), await branchRooms(db, id), await branchDevices(db, id)];
    const [hours, services] = [await weeklyHours(db, id), await offeredServices(db, id)];
    const bare = x.base.full && !branch.closedAt && (hours.length === 0 || rooms.length === 0 || services.length === 0);
    return {
      kind: "ok" as const, branch, today, hours, services, closures: cl, rooms, devices,
      copy: bare ? (await copyPreview(db, id)).filter((s) => Object.values(s.parts).some((p) => p.adds > 0)) : [],
      catalog: x.base.full ? (await commercialCatalog(db)).filter((r) => r.kind === "service").map((r) => ({ itemId: r.itemId, name: r.name, code: r.code })) : [],
      staff: x.base.full ? responsibleChoices(await listStaff(db), id, branch.responsibleStaffId) : [],
      history: HISTORY_READERS.includes(x.c.actingRole) ? await branchHistory(db, id) : null,
      closing: x.base.full ? await closingOf(db, id) : null,
      ...x.base,
    };
  });
}

// /pengaturan/cabang/jam and /ruang: the active branch, else the first allowed one (plan r1 P2-2).
export async function defaultBranch(): Promise<{ kind: "redirect"; to: string } | Forbidden | { kind: "ok"; id: string | null }> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  if (!READERS.includes(rc.active.context.actingRole)) return { kind: "forbidden", role: rc.active.context.actingRole };
  return { kind: "ok", id: rc.active.context.activeBranchId ?? rc.active.branches[0]?.id ?? null };
}
