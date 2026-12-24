// Pemeriksaan Akses data (ACCESS-01, RULES-BUILD P24): the monthly sample of record openings for the facility head at the active branch, and
// the head of the printed access policy. The database picks the rows and decides role, branch and month (migration 0214).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { type AccessSample, accessSample, isMonth } from "../../../../modules/audit/access-check";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";

type Base = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" };
export type Head = { clinic: string; branch: string; address: string | null; tz: string; by: string };

async function context() {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || c.actingRole !== "facility_head") return { kind: "forbidden" as const, role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" as const };
  return { kind: "ok" as const, c };
}
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
const headOf = async (db: Db, branchId: string, staffId: string) => (await db.query<Head>(
  `select t.legal_name as clinic, b.name as branch, b.address, b.timezone as tz, coalesce((select s.display_name from staff s where s.id = $2), 'Staf') as by
     from branches b join tenants t on t.id = b.tenant_id where b.id = $1`, [branchId, staffId])).rows[0];

export const shift = (month: string, by: number): string => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};
// The last twelve finished months at the branch; anything else asked for shows the newest of them.
export function months(tz: string, asked: string | undefined, now = new Date()): { month: string; older: string | null; newer: string | null } {
  const last = shift(now.toLocaleDateString("en-CA", { timeZone: tz }).slice(0, 7), -1);
  const first = shift(last, -11);
  const month = asked && isMonth(asked) && asked >= first && asked <= last ? asked : last;
  return { month, older: month > first ? shift(month, -1) : null, newer: month < last ? shift(month, 1) : null };
}

export async function loadAccessCheck(asked: string | undefined): Promise<Base | ({ kind: "ok"; ctx: RenderedContext; head: Head; sample: AccessSample } & ReturnType<typeof months>)> {
  const x = await context();
  if (x.kind !== "ok") return x;
  try {
    return await withTenantContext(await appPool(), x.c, async (db) => {
      const head = await headOf(db, x.c.activeBranchId!, x.c.staffId);
      const m = months(head.tz, asked);
      return { kind: "ok" as const, ctx: renderedContext(x.c), head, sample: await accessSample(db, m.month), ...m };
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: x.c.actingRole };
    throw e;
  }
}

export async function loadPolicyHead(): Promise<Base | { kind: "ok"; head: Head }> {
  const x = await context();
  if (x.kind !== "ok") return x;
  return withTenantContext(await appPool(), x.c, async (db) => ({ kind: "ok" as const, head: await headOf(db, x.c.activeBranchId!, x.c.staffId) }));
}
